// Page shell and Live map view: fetching, Leaflet markers, station panel, hash routing. Logic lives in app-logic.js.
import {NETWORKS, parseHash, weatherFrom, stationsFrom, markerState, stateWords, topRisk, statusText, dockInfo,
  subtitle, sparkPaths, stationOptions, DEMO_NOTE, computeRiskMap, UNKNOWN, LATEST_URL,
  RISK_THRESHOLD, riskInput, trackText, cityCounts, verdict} from './app-logic.js';
import {riskLabel, fullValidated} from './trip-logic.js';
import {replay, trackRecord} from './backtest.js';
import {explainStation} from './explain.js';
import {mountFlows} from './flows.js';
import {mountModel, mountTrack} from './model-view.js';
import {mountIntro} from './intro.js';
import {mountReplay} from './replay.js';
import {mountWhatIf} from './whatif.js';
import {mountRebalance} from './rebalance.js';
import {mountTrip} from './trip.js';
import {addBasemap} from './basemap.js';

export {NETWORKS};

const REFRESH_MS = 60000;
const COLORS = {ok: '#3FCB8B', empty: '#FF8A4C', full: '#4DABF7', off: '#7D8796'}; // match the CSS --ok/--empty/--full/--off
const OUTLINE = '#0D1117'; // the basemap background: a dark rim keeps dots apart where they crowd
const RADIUS = {ok: 4.5, empty: 7, full: 7, off: 4}; // calm map, loud alerts: only alerts are big
const zoomScale = (z) => Math.min(1.35, Math.max(0.7, 1 + (z - 13) * 0.15));
const DEMO = new URLSearchParams(location.search).get('demo') === '1';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

const initial = parseHash(location.hash);
export const state = {
  network: initial.network, view: initial.view,
  stations: [], risks: new Map(), risksAt: null, model: null, profiles: null, weather: null, flows: null,
  latest: null, updated: null, failed: false, selected: null, loaded: false, demo: DEMO,
  replay: null, track: null, // model replayed over latest/<network>.json, and how it scored
};

const listeners = [];
export function onViewChange(fn) {
  listeners.push(fn);
  fn(state);
}
const notify = () => listeners.forEach((fn) => fn(state));

const $ = (sel) => document.querySelector(sel);
const city = () => NETWORKS.find((n) => n.id === state.network);

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
const orNull = (p) => p.catch(() => null);

// ---- Map ----
const map = L.map('map', {preferCanvas: true, zoomAnimation: !REDUCED, fadeAnimation: !REDUCED,
  markerZoomAnimation: !REDUCED}).setView([city().lat, city().lon], 13);
addBasemap(map, 'Live data <a href="https://citybik.es">CityBikes</a> · Weather <a href="https://open-meteo.com">Open-Meteo</a>');
const renderer = L.canvas({padding: 0.5});
const layer = L.layerGroup().addTo(map);
map.createPane('pulses').style.zIndex = 390; // under the canvas markers (overlay pane, 400)
const pulses = L.layerGroup().addTo(map); // alert rings, rebuilt with the markers
const markers = new Map(); // station id -> circleMarker, current network only
const halo = L.circleMarker([0, 0], {renderer, radius: 13, weight: 2.5, fill: false, interactive: false});
let replayFrame = null; // the time machine's frame the markers show, null for live

// What the map shows for a station: its entry in the replay frame (null if it had no data then), else live.
const shown = (s) => (replayFrame ? replayFrame.get(s.id) ?? null
  : {risk: state.risks.get(s.id)?.risk ?? UNKNOWN, bikes: s.bikes});
const shownState = (s) => {
  const f = shown(s);
  return f ? markerState(f.risk, f.bikes) : 'off';
};

function tooltipNode(s) {
  const el = document.createElement('div');
  el.className = 'tip';
  const name = document.createElement('strong');
  name.textContent = s.name;
  const info = document.createElement('span');
  const f = shown(s);
  info.textContent = f ? `${f.bikes} bikes · ${stateWords(f.risk, f.bikes)}` : 'No data then';
  el.append(name, info);
  return el;
}

function renderMarkers() {
  const seen = new Set();
  for (const s of state.stations) {
    seen.add(s.id);
    let m = markers.get(s.id);
    if (!m) {
      m = L.circleMarker([s.lat, s.lon], {renderer, radius: RADIUS.ok, weight: 1.5, fillOpacity: 1})
        .bindTooltip((l) => tooltipNode(l.station), {direction: 'top', offset: [0, -6]})
        .on('click', () => {
          if (trip.isPicking()) return; // the click bubbles to the map, which sets the trip point
          select(s.id);
          if (sheetCover()) panToStation(s);
        })
        .addTo(layer);
      markers.set(s.id, m);
    } else {
      m.setLatLng([s.lat, s.lon]);
    }
    m.station = s;
  }
  for (const [id, m] of markers) {
    if (!seen.has(id)) { layer.removeLayer(m); markers.delete(id); }
  }
  paint(replayFrame); // a live refresh keeps the replay's colours while it is open
}

// Colours every marker and rebuilds the alert rings from a replay frame, or from live risks for null.
function paint(frame) {
  replayFrame = frame;
  pulses.clearLayers();
  const phase = `animation-delay: -${Date.now() % 2000}ms`; // rebuilt rings keep pulsing in step, not restarting
  const k = zoomScale(map.getZoom());
  for (const m of markers.values()) {
    const s = m.station, st = shownState(s), faded = !shown(s); // faded: no data at that snapshot, a hollow grey ring
    const alert = st === 'empty' || st === 'full';
    // empty or full now (and no data) is a hollow ring: a fact, not a forecast
    const hollow = faded || st === 'off';
    m.setStyle({radius: RADIUS[st] * k, color: hollow ? COLORS.off : alert ? '#fff' : OUTLINE,
      weight: hollow ? 2 : alert ? 2 : 1.5, opacity: 1, fillColor: COLORS[st], fillOpacity: hollow ? 0 : 1});
    if (alert) m.bringToFront();
    if (alert) {
      L.marker([s.lat, s.lon], {pane: 'pulses', interactive: false, keyboard: false,
        icon: L.divIcon({className: 'pulse-icon', html: `<span class="pulse ${st}" style="${phase}"></span>`,
          iconSize: [0, 0]})})
        .addTo(pulses);
    }
  }
  renderHalo();
}

function renderHalo() {
  const s = state.stations.find((x) => x.id === state.selected);
  if (!s) { halo.remove(); return; }
  halo.setLatLng([s.lat, s.lon]).setStyle({color: '#fff', radius: RADIUS[shownState(s)] * zoomScale(map.getZoom()) + 6});
  if (!map.hasLayer(halo)) halo.addTo(map);
}

// ---- Panel ----
// One probability row: the tier word (as the trip planner's labels), the percentage, a bar with the alert threshold tick.
// validated false: the model has no test result for this target here, so no tier is claimed.
const TRACK_MAX = 0.5; // the bar spans 0-50 %: thresholds and nearly all probabilities sit far below 50 %
function setRow(row, p, threshold, validated = true) {
  row.hidden = p == null;
  if (p == null) return;
  const share = (v) => `${Math.min(100, v / TRACK_MAX * 100)}%`;
  const tier = validated ? riskLabel(p, threshold) : 'unvalidated';
  row.querySelector('.pct').textContent = `${Math.round(p * 100)} %`;
  const t = row.querySelector('.tier');
  t.textContent = tier === 'unvalidated' ? 'not validated here' : tier;
  t.className = `tier ${tier}`;
  row.querySelector('.fill').style.width = share(p);
  row.querySelector('.fill').dataset.tier = tier;
  row.querySelector('.thr').style.left = share(threshold);
}

function renderStation(s) {
  const {risk, history} = state.risks.get(s.id);
  const netProfiles = state.profiles?.[state.network];
  const flows = state.flows?.[state.network];
  const zoneId = flows?.station_zone?.[s.id];
  const zone = flows?.zones?.find((z) => z.id === zoneId)?.name;
  const {docks, free} = dockInfo(s, netProfiles?.[s.id]);
  $('#st-name').textContent = s.name;
  $('#st-sub').textContent = subtitle(city().name, zone, docks);
  $('#st-bikes').textContent = s.bikes ?? '—';
  $('#st-free').textContent = free ?? '—';
  const v = verdict(risk, s.bikes);
  $('#st-verdict').textContent = v.text;
  $('#st-verdict').className = `verdict ${v.kind}`;
  // bikes against free docks; a dockless station has no capacity to fill, so no bar
  const fb = $('.fillbar');
  fb.hidden = free == null || s.bikes + free === 0;
  if (!fb.hidden) {
    fb.querySelector('.fb-bikes').style.flexGrow = s.bikes;
    fb.querySelector('.fb-free').style.flexGrow = free;
  }

  const message = risk.state === 'unknown' ? 'The model has not scored this station yet.'
    : risk.state === 'off' ? 'Not scored: the model forecasts stations that still have bikes and free docks.' : '';
  $('#st-message').textContent = message;
  $('#st-message').hidden = !message;
  const th = (t) => state.model?.targets?.[t]?.threshold ?? RISK_THRESHOLD;
  setRow($('#row-empty'), message ? null : risk.pEmpty, th('empty'));
  setRow($('#row-full'), message ? null : risk.pFull, th('full'), fullValidated(state.model, state.network));
  $('#thr-note').hidden = Boolean(message);
  const why = explainStation(riskInput(s, netProfiles, history, state.weather, state.risksAt, RISK_THRESHOLD),
    state.model, risk);
  $('#st-why').hidden = why.length === 0;
  $('#st-why ul').replaceChildren(...why.map(({text}) => Object.assign(document.createElement('li'), {textContent: text})));

  const now = Date.now();
  const paths = sparkPaths([...history, {t: now, bikes: s.bikes}], now, 320, 64);
  const svg = $('#spark');
  svg.hidden = !paths;
  $('.spark-axis').hidden = !paths;
  $('#spark-empty').hidden = Boolean(paths);
  $('#spark-range').textContent = '';
  if (paths) {
    const color = COLORS[markerState(risk, s.bikes)];
    svg.querySelector('.line').setAttribute('d', paths.line);
    svg.querySelector('.line').setAttribute('stroke', color);
    svg.querySelector('.area').setAttribute('d', paths.area);
    svg.querySelector('.area').setAttribute('fill', color);
    const counts = [...history.map((h) => h.bikes), s.bikes];
    $('#spark-range').textContent = `${Math.min(...counts)}–${Math.max(...counts)} bikes`;
    svg.setAttribute('aria-label',
      `Bikes over the last 3 hours, between ${Math.min(...counts)} and ${Math.max(...counts)}; now ${s.bikes}`);
  }
}

// City overview (nothing selected): counts per map colour, the highest-risk stations, the track record line.
function renderOverview() {
  $('#ov-title').textContent = `${city().name} right now`;
  const c = cityCounts(state.stations, state.risks);
  const scored = c.predicted > 0; // without a model every station would count as "no alert"
  const stat = (cls, n, label) => {
    const li = document.createElement('li');
    li.className = `stat ${cls}`;
    const num = Object.assign(document.createElement('span'), {className: 'num', textContent: n});
    li.append(num, Object.assign(document.createElement('span'), {className: 'label', textContent: label}));
    return li;
  };
  $('#ov-stats').hidden = !state.stations.length;
  $('#ov-stats').replaceChildren(stat('all', c.total.toLocaleString('en-GB'), 'stations online'),
    stat('off', c.off, 'empty or full now'),
    stat('empty', scored ? c.empty : '—', 'may run empty'),
    // no station got a "fills up" probability (no docks, e.g. Budapest): say so rather than show 0
    state.stations.some((s) => state.risks.get(s.id)?.risk.pFull != null)
      ? stat('full', c.full, 'may fill up') : stat('full none', '—', 'fill-up not forecast here'));
  renderRiskList();
}

function renderRiskList() {
  const top = topRisk(state.stations.map((s) => ({station: s, risk: state.risks.get(s.id).risk})), 5);
  $('#risk').hidden = top.length === 0;
  const list = $('#risk-list');
  const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  const th = (t) => state.model?.targets?.[t]?.threshold ?? RISK_THRESHOLD;
  list.replaceChildren(...top.map(({station, kind, p}) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.id = station.id;
    const dot = Object.assign(document.createElement('span'), {className: `swatch ${kind}`});
    dot.setAttribute('aria-hidden', 'true');
    const name = Object.assign(document.createElement('span'), {className: 'name', textContent: station.name});
    const what = Object.assign(document.createElement('span'), {className: 'what',
      textContent: kind === 'empty' ? 'may run empty' : 'may fill up'});
    const pill = document.createElement('span');
    pill.className = `pill ${kind} ${riskLabel(p, th(kind))}`;
    pill.textContent = `${Math.round(p * 100)} %`;
    const who = Object.assign(document.createElement('span'), {className: 'who'});
    who.append(name, what);
    btn.append(dot, who, pill);
    btn.addEventListener('click', () => {
      select(station.id);
      panToStation(station);
    });
    li.append(btn);
    return li;
  }));
  const strip = $('#track-strip');
  strip.hidden = !state.track || !state.model?.targets?.empty;
  if (!strip.hidden) {
    strip.href = `#${state.network}/model`;
    strip.replaceChildren(Object.assign(document.createElement('strong'), {textContent: 'Did it come true? '}),
      `Last 3 h: ${trackText(state.track.empty, 'empty')}`);
  }
  // the rebuild (on select and on refresh) would otherwise drop keyboard focus to <body>
  if (focusedId) [...list.querySelectorAll('button')].find((b) => b.dataset.id === focusedId)?.focus();
}

// Keyboard and screen-reader path to every station. Options are rebuilt only when the station list changes.
const picker = $('#station-select');
let pickerKey = null;
function renderPicker() {
  const opts = stationOptions(state.stations);
  const key = opts.map((o) => `${o.value}\t${o.label}`).join('\n');
  if (key !== pickerKey) {
    pickerKey = key;
    picker.replaceChildren(new Option('Choose a station…', ''), ...opts.map((o) => new Option(o.label, o.value)));
  }
  const value = state.stations.some((s) => s.id === state.selected) ? state.selected : '';
  if (picker.value !== value) picker.value = value;
}
picker.addEventListener('change', () => {
  const s = state.stations.find((x) => x.id === picker.value);
  select(s ? s.id : null);
  if (s) panToStation(s);
});

// Phone bottom sheet: the toggle row shows the station's name or the hint; CSS hides it on desktop
const sheet = $('#sheet-toggle');
function setSheet(open) {
  sheet.setAttribute('aria-expanded', open);
  sheet.parentElement.classList.toggle('open', open);
}
sheet.addEventListener('click', () => setSheet(sheet.getAttribute('aria-expanded') !== 'true'));
// px of map the open sheet hides beyond its collapsed row; 0 on desktop, where the toggle is not rendered
const sheetCover = () => (sheet.offsetParent && sheet.getAttribute('aria-expanded') === 'true'
  ? sheet.parentElement.offsetHeight - sheet.offsetHeight : 0);
// px of map the floating desktop panel covers on the right; 0 when it is a phone bottom sheet
const panelCover = () => {
  const p = $('#view-map .panel');
  return getComputedStyle(p).position === 'absolute' ? p.offsetWidth + 12 : 0;
};
// centre the station in the part of the map left visible
function panToStation(s) {
  const at = map.project([s.lat, s.lon]).add([panelCover() / 2, sheetCover() / 2]);
  map.panTo(map.unproject(at), {animate: !REDUCED});
}

// Station / Trip tabs; arrow keys move between them (roving tabindex)
const tabs = [...document.querySelectorAll('.panel [role="tab"]')];
const tripTab = () => $('#tab-trip').getAttribute('aria-selected') === 'true';
const rebalanceTab = () => $('#tab-rebalance').getAttribute('aria-selected') === 'true';
function showTab(name) {
  for (const t of tabs) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', on);
    t.tabIndex = on ? 0 : -1;
    $(`#${t.getAttribute('aria-controls')}`).hidden = !on;
  }
  rebalance?.show(name === 'rebalance');
  renderTitle();
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => showTab(t.dataset.tab));
  t.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    showTab(next.dataset.tab);
    next.focus();
  });
});

let trip = null; // set before any render; null only while mountTrip runs its first render
trip = mountTrip($('#pane-trip'), {
  map, getState: () => state,
  onSelect: (id) => {
    showTab('station');
    select(id);
    const s = state.stations.find((x) => x.id === id);
    if (s) panToStation(s);
  },
  onChange: () => renderTitle(),
  onPicking: (active) => setSheet(!active), // phones: get the sheet out of the way while picking
});

$('#st-close').addEventListener('click', () => {
  select(null);
  picker.focus();
});
map.on('zoomend', () => paint(replayFrame)); // dot sizes follow the zoom

// mounted after trip: the van run draws in the 'trip' map pane that mountTrip creates
const rebalance = mountRebalance($('#pane-rebalance'), {map, getState: () => state,
  onSelect: (id) => {
    select(id);
    const s = state.stations.find((x) => x.id === id);
    if (s) panToStation(s);
  }});

// replay and What-if share the markers, so opening one closes the other; phones: the open sheet would cover the bar
const replayBar = mountReplay($('#view-map .map-wrap'), {getState: () => state, paint,
  onOpen: () => { whatIf.close(); setSheet(false); }});
const whatIf = mountWhatIf($('#view-map .map-wrap'), {getState: () => state, paint,
  onOpen: () => { replayBar.close(); setSheet(false); }});

function renderTitle() {
  const s = state.stations.find((x) => x.id === state.selected);
  $('#sheet-title').textContent = tripTab() ? trip?.summary() ?? '' : rebalanceTab() ? rebalance?.summary() ?? ''
    : s ? s.name : $('#hint').textContent;
}

function renderPanel() {
  const s = state.stations.find((x) => x.id === state.selected);
  renderTitle();
  $('#overview').hidden = Boolean(s);
  $('#station').hidden = !s;
  if (s) renderStation(s);
  renderOverview();
  renderPicker();
}

let shownUpdate = null;
function renderStatus() {
  $('#status-text').textContent = statusText(state);
  const dot = $('#live-dot');
  dot.classList.toggle('off', state.failed || !state.updated);
  if (state.updated && state.updated !== shownUpdate) {
    shownUpdate = state.updated;
    if (!REDUCED) {
      dot.classList.remove('flash');
      void dot.offsetWidth; // restart the animation
      dot.classList.add('flash');
    }
  }
  $('#demo-badge').hidden = !DEMO;
  $('#demo-note').textContent = DEMO_NOTE;
  $('#demo-note').hidden = !DEMO;
}

function select(id) {
  state.selected = id;
  if (id) setSheet(true);
  renderHalo();
  renderPanel();
}

// ---- Data ----
// Once per live load (and when the model arrives), after the map has painted: Task 11's time machine reads
// state.replay. A malformed history file degrades to "Not enough recent snapshots yet", never a frozen map.
function updateTrack() {
  if (!state.loaded) return;
  try {
    state.replay = replay(state.latest, state.stations, state.profiles?.[state.network], state.model, state.weather,
      RISK_THRESHOLD);
    state.track = trackRecord(state.replay, state.latest, state.model);
  } catch {
    state.replay = {times: [], frames: []};
    state.track = {empty: null, full: null};
  }
  renderRiskList(); // the track strip
  mountTrack($('#view-model'), state);
  replayBar.refresh();
}

function render() {
  state.risksAt = new Date(); // renderStation explains the risk for this same moment
  state.risks = computeRiskMap(state.stations, state.profiles?.[state.network], state.latest, state.weather,
    state.model, state.risksAt, RISK_THRESHOLD);
  renderMarkers();
  renderHalo();
  renderPanel();
  renderStatus();
  trip.refresh();
  whatIf.refresh();
  rebalance.refresh();
}

async function loadStatic() {
  let model, profiles;
  if (DEMO) {
    const fx = await orNull(getJSON('./predict.fixture.json'));
    // ponytail: the fixture has one synthetic network; reuse it for all four (station ids never match)
    model = fx?.model ?? null;
    profiles = fx ? Object.fromEntries(NETWORKS.map((n) => [n.id, fx.profiles.n1])) : null;
  } else {
    [model, profiles] = await Promise.all([orNull(getJSON('./model.json')), orNull(getJSON('./profiles.json'))]);
  }
  Object.assign(state, {model, profiles, flows: await orNull(getJSON('./flows.json')), loaded: true});
}

let seq = 0;
async function loadLive() {
  const my = ++seq;
  const net = city();
  const [stations, weather, latest] = await Promise.all([
    getJSON(`https://api.citybik.es/v2/networks/${net.id}`).then(stationsFrom).catch(() => null),
    orNull(getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${net.lat}&longitude=${net.lon}`
      + '&current=temperature_2m,precipitation,wind_speed_10m').then(weatherFrom)),
    orNull(getJSON(`${LATEST_URL}${net.id}.json`)),
  ]);
  if (my !== seq) return; // a newer load (city switch or refresh) owns the state
  if (!stations) {
    state.failed = true;
    renderStatus();
    mountTrack($('#view-model'), state); // "Live data unavailable" instead of "Loading live data…"
    return;
  }
  Object.assign(state, {stations, weather, latest, updated: new Date(), failed: false});
  render();
  updateTrack();
}

// ---- Routing ----
function switchNetwork(network) {
  ++seq; // drop any in-flight response for the previous city
  replayBar.close();
  whatIf.close();
  Object.assign(state, {network, stations: [], risks: new Map(), latest: null, weather: null, updated: null,
    failed: false, selected: null, replay: null, track: null});
  trip.reset();
  rebalance.reset();
  replayBar.refresh(); // hides the button until the new city's frames arrive
  layer.clearLayers();
  pulses.clearLayers();
  markers.clear();
  map.setView([city().lat, city().lon], 13, {animate: false});
  render();
  loadLive();
}

function route() {
  const {network, view} = parseHash(location.hash);
  const canonical = `#${network}/${view}`;
  if (location.hash !== canonical) history.replaceState(null, '', canonical);
  const changed = network !== state.network || view !== state.view;
  if (network !== state.network) switchNetwork(network);
  state.view = view;
  document.querySelectorAll('[data-network]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.network === network));
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === view));
  $('#city-select').value = network;
  $('#view-select').value = view;
  for (const v of ['map', 'flows', 'model']) $(`#view-${v}`).hidden = v !== view;
  if (view === 'map') map.invalidateSize();
  if (changed) notify();
}

document.querySelectorAll('[data-network]').forEach((b) =>
  b.addEventListener('click', () => { location.hash = `${b.dataset.network}/${state.view}`; }));
document.querySelectorAll('[data-view]').forEach((b) =>
  b.addEventListener('click', () => { location.hash = `${state.network}/${b.dataset.view}`; }));
$('#city-select').addEventListener('change', (e) => { location.hash = `${e.target.value}/${state.view}`; });
$('#view-select').addEventListener('change', (e) => { location.hash = `${state.network}/${e.target.value}`; });
addEventListener('hashchange', route);

route();
// after route() so the visible view's container is already unhidden when it mounts
onViewChange((s) => mountFlows($('#view-flows'), s));
onViewChange((s) => mountModel($('#view-model'), s));
renderStatus();
loadLive();
setInterval(loadLive, REFRESH_MS);
const staticReady = loadStatic();
staticReady.then(() => {
  if (state.stations.length) {
    render();
    updateTrack();
  }
  notify(); // views that registered before model/profiles/flows arrived
});
// shown at once; its alert counter waits for the model and profiles the map is loading anyway
mountIntro($('#intro'), {
  model: staticReady.then(() => state.model), profiles: staticReady.then(() => state.profiles), demo: DEMO,
  onPick: (network = state.network) => {
    location.hash = `${network}/map`;
    route(); // now, not on hashchange, so the map is visible before the intro focuses it
  },
});
