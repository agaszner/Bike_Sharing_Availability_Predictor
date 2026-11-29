// Pure helpers for app.js: parsing fetched data, building stationRisk input, and display text. No DOM, no fetch.
import {stationRisk} from './predict.js';

const MIN = 60000;
const LAG_WINDOW_MIN = 45;
const SPARK_WINDOW_MIN = 180;

export const NETWORKS = [
  {id: 'mol-bubi', name: 'Budapest', lat: 47.4979, lon: 19.0402},
  {id: 'wienmobil-rad', name: 'Wien', lat: 48.2082, lon: 16.3738},
  {id: 'bicikelj', name: 'Ljubljana', lat: 46.0569, lon: 14.5058},
  {id: 'slovnaft-bajk', name: 'Bratislava', lat: 48.1486, lon: 17.1077},
];
export const VIEWS = ['map', 'flows', 'model'];
export const RISK_THRESHOLD = 0.5; // fallback when the model carries no tuned threshold
export const LATEST_URL = 'https://raw.githubusercontent.com/agaszner/Bike_Sharing_Availability_Predictor/data/latest/';
export const DEMO_NOTE = 'Synthetic demo data — these numbers are not real results.';

export function parseHash(hash) {
  const [network, view] = hash.replace(/^#/, '').split('/');
  return {
    network: NETWORKS.some((n) => n.id === network) ? network : NETWORKS[0].id,
    view: VIEWS.includes(view) ? view : 'map',
  };
}

export function weatherFrom(json) {
  const c = json?.current;
  if (!c || ![c.temperature_2m, c.precipitation, c.wind_speed_10m].every(Number.isFinite)) return null;
  return {temp: c.temperature_2m, precip: c.precipitation, wind: c.wind_speed_10m};
}

// Stations without a numeric bike count are dropped: they would turn into NaN features.
export function stationsFrom(json) {
  return json.network.stations.filter((s) => Number.isFinite(s.free_bikes)).map((s) => ({id: s.id, name: s.name, lat: s.latitude, lon: s.longitude,
    bikes: s.free_bikes, slots: s.empty_slots ?? null, virtual: Boolean(s.extra?.virtual)}));
}

const collator = new Intl.Collator(undefined, {numeric: true});
export function stationOptions(stations) {
  return stations.map((s) => ({value: s.id, label: s.name})).sort((a, b) => collator.compare(a.label, b.label));
}

// all: every known snapshot (sparkline); recent: only the last 45 minutes (lag features).
export function historyFromLatest(latest, id, nowMs) {
  const series = latest?.stations?.[id];
  if (!series) return {all: [], recent: []};
  const all = [];
  series.forEach((v, i) => { if (v) all.push({t: Date.parse(latest.ts[i]), bikes: v[0]}); });
  return {all, recent: all.filter((h) => nowMs - h.t <= LAG_WINDOW_MIN * MIN)};
}

// null when the network has no profiles at all (stationRisk would throw on undefined defaults).
export function riskInput(station, netProfiles, history, weather, now, threshold) {
  if (!netProfiles) return null;
  return {bikes: station.bikes, slots: station.slots, profile: netProfiles[station.id], defaults: netProfiles._default,
    history, weather, now, threshold};
}

export const UNKNOWN = {state: 'unknown', pEmpty: null, pFull: null};

// Map of station id -> {risk, history}; history is every known snapshot (sparkline).
export function computeRiskMap(stations, netProfiles, latest, weather, model, now, threshold) {
  return new Map(stations.map((s) => {
    const {all, recent} = historyFromLatest(latest, s.id, now.getTime());
    const input = riskInput(s, netProfiles, recent, weather, now, threshold);
    let risk = UNKNOWN;
    try {
      if (input) risk = stationRisk(input, model);
    } catch { /* malformed model or profile: degrade to live counts */ }
    return [s.id, {risk, history: all}];
  }));
}

export function countAlerts(riskMap, stations) {
  return stations.filter((s) => {
    const st = markerState(riskMap.get(s.id)?.risk ?? UNKNOWN, s.bikes);
    return st === 'empty' || st === 'full';
  }).length;
}

// How many times better than the base-rate baseline each target's PR-AUC is, 1 decimal.
export function baselineRatios(model) {
  const ratio = (t) => {
    const m = model?.metrics?.all?.[t];
    if (!model?.targets?.[t] || !Number.isFinite(m?.pr_auc) || !m?.pr_auc_baseline) return null;
    return Math.round(m.pr_auc / m.pr_auc_baseline * 10) / 10;
  };
  return {empty: ratio('empty'), full: ratio('full')};
}

// Intro copy: both targets side by side, so neither figure stands for the whole model alone.
export function ratioText({empty, full}) {
  if (empty == null) return full == null ? null : `${full}× better than the baseline at spotting stations that fill up`;
  const text = `${empty}× better than the baseline at spotting stations that run empty`;
  return full == null ? text : `${text} · ${full}× for filling up`;
}

export function markerState(risk, bikes) {
  if (risk.state !== 'unknown') return risk.state;
  return bikes > 0 ? 'ok' : 'off';
}

const WORDS = {ok: 'Available', empty: 'May run empty within 30 min', full: 'May fill up within 30 min'};
export function stateWords(risk, bikes) {
  const s = markerState(risk, bikes);
  return s === 'off' ? (bikes > 0 ? 'Full now' : 'Empty now') : WORDS[s];
}

export function topRisk(entries, n = 4) {
  return entries
    .filter(({risk}) => risk.pEmpty != null || risk.pFull != null)
    .map(({station, risk}) => {
      const full = (risk.pFull ?? -1) > (risk.pEmpty ?? -1);
      return {station, kind: full ? 'full' : 'empty', p: full ? risk.pFull : risk.pEmpty};
    })
    .sort((a, b) => b.p - a.p)
    .slice(0, n);
}

const timeFmt = new Intl.DateTimeFormat('en-GB',
  {timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});

export function statusText({updated, weather, failed}) {
  if (failed) return 'Live data unavailable — retrying';
  if (!updated) return 'Loading live data…';
  let s = `Updated ${timeFmt.format(updated)}`;
  if (weather) s += ` · ${Math.round(weather.temp) || 0} °C · ${weather.precip > 0 ? 'rain' : 'dry'}`;
  return s;
}

export function dockInfo(station, profile) {
  const dock = profile ? profile.dock : !station.virtual && station.slots != null;
  if (!dock) return {docks: null, free: null};
  return {docks: profile?.cap ?? station.bikes + station.slots, free: station.slots};
}

export function subtitle(city, zone, docks) {
  return [city, zone && `${zone} zone`, docks != null && `${docks} docks`].filter(Boolean).join(' · ');
}

// Line and filled-area SVG paths for bikes over the last 3 hours; x is time, y scales to the max seen.
export function sparkPaths(points, nowMs, w, h) {
  const from = nowMs - SPARK_WINDOW_MIN * MIN;
  const pts = points.filter((p) => p.t >= from);
  if (pts.length < 2) return null;
  const max = Math.max(1, ...pts.map((p) => p.bikes));
  const r = (v) => +v.toFixed(1);
  const xy = pts.map((p) => `${r((p.t - from) / (SPARK_WINDOW_MIN * MIN) * w)},${r(h - p.bikes / max * h)}`);
  const line = 'M' + xy.join(' L');
  const x0 = xy[0].split(',')[0], x1 = xy[xy.length - 1].split(',')[0];
  return {line, area: `${line} L${x1},${h} L${x0},${h} Z`};
}

// Track record copy (backtest.js trackRecord). The unit is one station at one snapshot, so it says "times", not
// "stations". hits always equals caught there.
const EVENT = {empty: ['run empty', 'ran empty'], full: ['fill up', 'filled up']};
export function trackText(rec, target) {
  if (!rec) return 'Not enough recent snapshots yet';
  const [will, did] = EVENT[target];
  const {alerts, hits, events, caught} = rec;
  const none = `no station ${did} in the last 3 hours`;
  if (!alerts && !events) return `No alerts and ${none}`;
  const a = alerts ? `${hits} of ${alerts} alerts came true` : 'No alerts in the last 3 hours';
  const e = events ? `${caught} of ${events} times a station was about to ${will}, an alert was showing` : none;
  return `${a} · ${e}`;
}

// Station counts per map colour for the city overview; predicted: stations the model gave a verdict for.
export function cityCounts(stations, risks) {
  const c = {total: stations.length, predicted: 0, ok: 0, empty: 0, full: 0, off: 0};
  for (const s of stations) {
    const risk = risks.get(s.id)?.risk ?? UNKNOWN;
    if (risk.state !== 'unknown') c.predicted++;
    c[markerState(risk, s.bikes)]++;
  }
  return c;
}

// Panel headline. Thresholds sit far below 50 % and most real empties get no alert, so "ok" says "no alert",
// never "fine" or "safe".
export function verdict(risk, bikes) {
  if (risk.state === 'unknown') return {kind: 'unknown', text: 'No prediction yet · live counts only'};
  if (risk.state === 'off') return {kind: 'off', text: bikes === 0 ? 'Empty now' : 'Full now'};
  return {kind: risk.state, text: {ok: 'No alert for the next 30 min', empty: 'Alert · may run empty within 30 min',
    full: 'Alert · may fill up within 30 min'}[risk.state]};
}
