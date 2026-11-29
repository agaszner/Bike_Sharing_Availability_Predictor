// Page shell and Live map view: fetching, Leaflet markers, station panel, hash routing. Logic lives in app-logic.js.
import {NETWORKS, parseHash, weatherFrom, stationsFrom, markerState, stateWords, topRisk, statusText, dockInfo,
  subtitle, sparkPaths, stationOptions, DEMO_NOTE, computeRiskMap, UNKNOWN, LATEST_URL,
  RISK_THRESHOLD, riskInput, trackText} from './app-logic.js';
import {replay, trackRecord} from './backtest.js';
import {explainStation} from './explain.js';
import {mountFlows} from './flows.js';
import {mountModel, mountTrack} from './model-view.js';
import {mountIntro} from './intro.js';
import {mountReplay} from './replay.js';
import {mountTrip} from './trip.js';

export {NETWORKS};

const REFRESH_MS = 60000;
const COLORS = {ok: '#51CF66', empty: '#FF8A4C', full: '#B197FC', off: '#8E959C'}; // match the CSS --ok/--empty/--full/--off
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
// CARTO dark_all now serves "API key required" tiles; OSM darkened in CSS (.leaflet-tile-pane) instead
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · '
    + 'Live data <a href="https://citybik.es">CityBikes</a> · Weather <a href="https://open-meteo.com">Open-Meteo</a>',
}).addTo(map);
const renderer = L.canvas({padding: 0.5});
const layer = L.layerGroup().addTo(map);
map.createPane('pulses').style.zIndex = 390; // under the canvas markers (overlay pane, 400)
const pulses = L.layerGroup().addTo(map); // alert rings, rebuilt with the markers
const markers = new Map(); // station id -> circleMarker, current network only
const halo = L.circleMarker([0, 0], {renderer, radius: 12, weight: 2, fill: false, interactive: false});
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
      m = L.circleMarker([s.lat, s.lon], {renderer, radius: 6, weight: 4, opacity: 0.35, fillOpacity: 1})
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
  for (const m of markers.values()) {
    const s = m.station, st = shownState(s), faded = !shown(s); // faded: no data at that snapshot, a hollow grey ring
    m.setStyle({color: COLORS[st], fillColor: COLORS[st], opacity: faded ? 0.8 : 0.35, fillOpacity: faded ? 0 : 1});
    if (st === 'empty' || st === 'full') {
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
  halo.setLatLng([s.lat, s.lon]).setStyle({color: COLORS[shownState(s)]});
  if (!map.hasLayer(halo)) halo.addTo(map);
}

// ---- Panel ----
function setRow(row, p) {
  row.hidden = p == null;
  if (p == null) return;
  const pct = `${Math.round(p * 100)}%`;
  row.querySelector('.pct').textContent = pct;
  row.querySelector('.fill').style.width = pct;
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

  const message = risk.state === 'unknown' ? 'Prediction not available yet'
    : risk.state === 'off' ? (s.bikes === 0 ? 'Already empty' : 'Already full') : '';
  $('#st-message').textContent = message;
  $('#st-message').hidden = !message;
  setRow($('#row-empty'), message ? null : risk.pEmpty);
  setRow($('#row-full'), message ? null : risk.pFull);
  const why = explainStation(riskInput(s, netProfiles, history, state.weather, state.risksAt, RISK_THRESHOLD),
    state.model, risk);
  $('#st-why').hidden = why.length === 0;
  $('#st-why ul').replaceChildren(...why.map(({text}) => Object.assign(document.createElement('li'), {textContent: text})));

  const now = Date.now();
  const paths = sparkPaths([...history, {t: now, bikes: s.bikes}], now, 320, 60);
  const svg = $('#spark');
  svg.hidden = !paths;
  $('#spark-empty').hidden = Boolean(paths);
  if (paths) {
    const color = COLORS[markerState(risk, s.bikes)];
    svg.querySelector('.line').setAttribute('d', paths.line);
    svg.querySelector('.line').setAttribute('stroke', color);
    svg.querySelector('.area').setAttribute('d', paths.area);
    svg.querySelector('.area').setAttribute('fill', color);
    const counts = [...history.map((h) => h.bikes), s.bikes];
    svg.setAttribute('aria-label',
      `Bikes over the last 3 hours, between ${Math.min(...counts)} and ${Math.max(...counts)}; now ${s.bikes}`);
  }
}

function renderRiskList() {
  const top = topRisk(state.stations.map((s) => ({station: s, risk: state.risks.get(s.id).risk})));
  $('#risk').hidden = top.length === 0;
  $('#risk-title').textContent = `Most at risk in ${city().name}`;
  const list = $('#risk-list');
  const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  list.replaceChildren(...top.map(({station, kind, p}) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.id = station.id;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = station.name;
    const pill = document.createElement('span');
    pill.className = `pill ${kind}`;
    pill.textContent = `${kind} ${Math.round(p * 100)}%`;
    btn.append(name, pill);
    btn.addEventListener('click', () => {
      select(station.id);
      panToStation(station);
    });
    li.append(btn);
    return li;
  }));
  const strip = $('#track-strip');
  strip.hidden = !state.track || !state.model?.targets?.empty;
  if (!strip.hidden) strip.textContent = `Last 3 h: ${trackText(state.track.empty, 'empty')}`;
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
// centre the station in the part of the map left visible
function panToStation(s) {
  const at = map.project([s.lat, s.lon]).add([0, sheetCover() / 2]);
  map.panTo(map.unproject(at), {animate: !REDUCED});
}

// Station / Trip tabs; arrow keys move between them (roving tabindex)
const tabs = [...document.querySelectorAll('.panel [role="tab"]')];
const tripTab = () => $('#tab-trip').getAttribute('aria-selected') === 'true';
function showTab(name) {
  for (const t of tabs) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', on);
    t.tabIndex = on ? 0 : -1;
    $(`#${t.getAttribute('aria-controls')}`).hidden = !on;
  }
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

const replayBar = mountReplay($('#view-map .map-wrap'), {getState: () => state, paint,
  onOpen: () => setSheet(false)}); // phones: the open sheet would cover the bar

function renderTitle() {
  const s = state.stations.find((x) => x.id === state.selected);
  $('#sheet-title').textContent = tripTab() ? trip?.summary() ?? '' : s ? s.name : $('#hint').textContent;
}

function renderPanel() {
  const s = state.stations.find((x) => x.id === state.selected);
  renderTitle();
  $('#hint').hidden = Boolean(s);
  $('#station').hidden = !s;
  if (s) renderStation(s);
  renderRiskList();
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
  Object.assign(state, {network, stations: [], risks: new Map(), latest: null, weather: null, updated: null,
    failed: false, selected: null, replay: null, track: null});
  trip.reset();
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
