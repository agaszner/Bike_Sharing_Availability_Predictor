// Intro overlay: once per browser session, over the blurred live map, with live counters across the four cities.
import {el} from './dom.js';
import {NETWORKS, LATEST_URL, RISK_THRESHOLD, DEMO_NOTE, stationsFrom, computeRiskMap, countAlerts, baselineRatios,
  ratioText} from './app-logic.js';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const COUNT_MS = 1200;
const KEY = 'intro-seen';

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

function seen() {
  try { return sessionStorage.getItem(KEY) != null; } catch { return false; }
}

function countUp(node, to) {
  const show = (v) => { node.textContent = Math.round(v).toLocaleString('en-GB'); };
  if (REDUCED) { show(to); return; }
  const start = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - start) / COUNT_MS);
    show(to * (1 - (1 - k) ** 3)); // ease-out
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function counter(label, cls) {
  const num = el('span', {class: 'num'}, '—');
  return [num, el('div', {class: `counter ${cls}`}, num, el('span', {class: 'label'}, label))];
}

// onPick(networkId or undefined) runs on every close; model and profiles may be values or promises;
// demo hides the model's ratio and flags the counts as synthetic.
export function mountIntro(root, {model, profiles, onPick, demo = false}) {
  if (seen()) return;
  const behind = [document.querySelector('.top'), document.querySelector('main')];
  const [online, onlineBox] = counter('stations online in the four cities', 'online');
  const [alerts, alertsBox] = counter('alerts right now: stations that may run empty or fill up in the next 30 min', 'alerts');
  const ratio = el('p', {class: 'ratio'}, '—');
  const primary = el('button', {type: 'button', class: 'go'}, 'Show me the map');
  const cities = NETWORKS.map((n) => {
    const b = el('button', {type: 'button'}, n.name);
    b.addEventListener('click', () => close(n.id));
    return b;
  });
  primary.addEventListener('click', () => close());

  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close(network) {
    try { sessionStorage.setItem(KEY, '1'); } catch { /* private mode: shows again next load */ }
    document.removeEventListener('keydown', onKey);
    for (const n of behind) { n.inert = false; n.classList.remove('blurred'); }
    root.hidden = true;
    onPick(network); // undefined: stay in the current city, still switch to the map view
    document.getElementById('map').focus(); // Leaflet makes the container focusable
  }

  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'intro-title');
  root.replaceChildren(el('div', {class: 'intro-card glass'},
    el('div', {class: 'brand'}, document.querySelector('.top .logo').cloneNode(true),
      el('h2', {id: 'intro-title'}, 'Bike Availability Predictor')),
    el('p', {class: 'lede'},
      'A live map of four Central European bike-share systems that flags the stations that may run out of bikes '
        + 'or free docks in the next 30 minutes, before you walk there.'),
    el('div', {class: 'counters'}, onlineBox, alertsBox),
    demo ? el('p', {class: 'demo-note', role: 'note'}, DEMO_NOTE) : ratio,
    el('p', {class: 'pick muted'}, 'Open a city'),
    el('div', {class: 'intro-cities'}, ...cities),
    primary));
  for (const n of behind) { n.inert = true; n.classList.add('blurred'); }
  root.hidden = false;
  document.addEventListener('keydown', onKey);
  primary.focus();

  // A network whose CityBikes call fails is left out of both counts; a missing latest/ file only loses lag history.
  const nets = Promise.all(NETWORKS.map((n) => Promise.all([
    getJSON(`https://api.citybik.es/v2/networks/${n.id}`).then(stationsFrom),
    getJSON(`${LATEST_URL}${n.id}.json`).catch(() => null),
  ]).then(([stations, latest]) => ({id: n.id, stations, latest}), () => null)))
    .then((rs) => rs.filter(Boolean));
  nets.then((ok) => { if (ok.length) countUp(online, ok.reduce((sum, r) => sum + r.stations.length, 0)); });
  if (!demo) {
    Promise.resolve(model).then((m) => {
      const text = ratioText(baselineRatios(m));
      ratio.textContent = text;
      ratio.hidden = !text;
    });
  }
  Promise.all([nets, model, profiles]).then(([ok, m, p]) => {
    // without a model or a network's profiles every station is "unknown", so 0 would be a made-up number
    const known = m && p ? ok.filter((r) => p[r.id]) : [];
    if (!known.length) return;
    const now = new Date(); // weather null: the model's mean weather
    const maps = known.map((r) => computeRiskMap(r.stations, p[r.id], r.latest, null, m, now, RISK_THRESHOLD));
    // a model file that fits no station (e.g. another feature count) gives no probability at all: keep the dash
    if (!maps.some((map) => [...map.values()].some(({risk}) => risk.pEmpty != null || risk.pFull != null))) return;
    countUp(alerts, known.reduce((sum, r, i) => sum + countAlerts(maps[i], r.stations), 0));
  });
}
