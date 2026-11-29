// Replays the model over the snapshots kept in latest/<network>.json and labels what happened next, with the rule
// of model/features.py add_labels. Pure: no DOM, no fetch.
import {riskInput, UNKNOWN, RISK_THRESHOLD} from './app-logic.js';
import {stationRisk} from './predict.js';

const MIN = 60000;
const HORIZON = 30 * MIN;  // features.HORIZON
const LAG_WINDOW = 45 * MIN;

// Python reads snapshot times from HHMM file names, so they carry no seconds.
export function snapshotTimes(latest) {
  return (latest?.ts ?? []).map((s) => Math.floor(Date.parse(s) / MIN) * MIN);
}

// Snapshot i is labelled from the snapshots j with times[i] < times[j] <= times[i] + 30 min that have a value:
// fewer than 2 → null; empty: any bikes 0; full: null if any slots unknown, else any slots 0.
export function labelsFor(times, series) {
  const empty = [], full = [];
  times.forEach((t, i) => {
    let n = 0, e = 0, f = 0, unknownSlots = false;
    times.forEach((tj, j) => {
      const v = series?.[j];
      if (!v || tj <= t || tj > t + HORIZON) return;
      n++;
      if (v[0] === 0) e = 1;
      if (v[1] == null) unknownSlots = true;
      else if (v[1] === 0) f = 1;
    });
    const none = !series?.[i] || n < 2;
    empty.push(none ? null : e);
    full.push(none || unknownSlots ? null : f);
  });
  return {empty, full};
}

// Frame k: each given station's risk at snapshot k, from that snapshot's counts and its earlier snapshots.
export function replay(latest, stations, netProfiles, model, weather, threshold) {
  const times = snapshotTimes(latest);
  const frames = times.map((t, k) => {
    const frame = new Map();
    for (const s of stations) {
      const series = latest.stations?.[s.id];
      const v = series?.[k];
      if (!v) continue;
      const history = [];
      times.forEach((tj, j) => {
        if (series[j] && tj < t && t - tj <= LAG_WINDOW) history.push({t: tj, bikes: series[j][0]});
      });
      const [bikes, slots] = v;
      const input = riskInput({...s, bikes, slots}, netProfiles, history, weather, new Date(t), threshold);
      let risk = UNKNOWN;
      try {
        if (input) risk = stationRisk(input, model);
      } catch { /* malformed model or profile */ }
      frame.set(s.id, {risk, bikes, slots});
    }
    return frame;
  });
  return {times, frames};
}

// Per target over the station-snapshots with a label and a probability: alerts (p >= threshold), hits (alerts that
// happened), events (label 1), caught (events alerted on). null for an untrained target or no such rows.
// Only snapshots at least 30 minutes older than the newest are scored: a younger one has a shorter look-ahead.
export function trackRecord({times, frames}, latest, model) {
  const labels = new Map();
  const labelOf = (id) => {
    if (!labels.has(id)) labels.set(id, labelsFor(times, latest.stations?.[id]));
    return labels.get(id);
  };
  const out = {};
  for (const [target, key] of [['empty', 'pEmpty'], ['full', 'pFull']]) {
    const m = model?.targets?.[target];
    out[target] = null;
    if (!m) continue;
    const threshold = m.threshold ?? RISK_THRESHOLD;
    const c = {alerts: 0, hits: 0, events: 0, caught: 0};
    let rows = 0;
    frames.forEach((frame, k) => times[k] + HORIZON <= times.at(-1) && frame.forEach(({risk}, id) => {
      const y = labelOf(id)[target][k], p = risk[key];
      if (y == null || p == null) return;
      rows++;
      const alert = p >= threshold;
      c.alerts += alert;
      c.events += y;
      if (alert && y === 1) { c.hits++; c.caught++; }
    }));
    if (rows) out[target] = c;
  }
  return out;
}
