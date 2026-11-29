// Rebalance planner: one van run that moves bikes from stations with spare bikes to stations with a "may run empty"
// alert, chosen greedily by distance. Pure: no DOM, no fetch.
import {RISK_THRESHOLD, UNKNOWN} from './app-logic.js';
import {distanceM, isDocked} from './trip-logic.js';

const NEED_FILL = 0.4; // fill a receiver up to 40 % of its capacity
const SPARE_FILL = 0.6; // a donor keeps 60 %
const DONOR_FILL = 0.7; // a donor without an alert must be fuller than this
const MIN_SPARE = 3; // fewer spare bikes are not worth a stop

const byId = (a, b) => (a.station.id < b.station.id ? -1 : a.station.id > b.station.id ? 1 : 0);

// stops: [{station, action: 'pick' | 'drop', n}] in driving order; km: straight-line length; reason: why the plan is
// empty ('no-alerts' or 'no-donors'), else null.
export function planRun(stations, risks, netProfiles, model, {capacity, maxStops = 12}) {
  const th = (t) => model?.targets?.[t]?.threshold ?? RISK_THRESHOLD;
  const cap = (s) => netProfiles?.[s.id]?.cap ?? Math.max(1, s.bikes + (s.slots ?? 0));
  const riskOf = (s) => risks.get(s.id)?.risk ?? UNKNOWN;
  const receivers = stations.filter((s) => riskOf(s).state === 'empty')
    .map((s) => ({station: s, left: Math.max(1, Math.round(cap(s) * NEED_FILL) - s.bikes)}));
  const donors = stations.filter((s) => {
    const r = riskOf(s);
    return r.state === 'full'
      || (r.state === 'ok' && r.pEmpty != null && r.pEmpty < th('empty') / 2 && s.bikes / cap(s) > DONOR_FILL);
  }).map((s) => ({station: s, left: s.bikes - Math.round(cap(s) * SPARE_FILL)})).filter((d) => d.left >= MIN_SPARE);
  if (!receivers.length) return {stops: [], km: 0, reason: 'no-alerts'};
  if (!donors.length) return {stops: [], km: 0, reason: 'no-donors'};

  const stops = [];
  let load = 0;
  const need = () => receivers.reduce((n, r) => n + r.left, 0);
  const nearest = (from, list) => list.filter((x) => x.left > 0).map((x) => ({x, d: distanceM(from, x.station)}))
    .sort((a, b) => a.d - b.d || byId(a.x, b.x))[0];
  const pick = (d) => {
    const n = Math.min(d.left, capacity - load, need() - load);
    if (n <= 0) return false;
    d.left -= n;
    load += n;
    stops.push({station: d.station, action: 'pick', n});
    return true;
  };

  const first = [...donors].sort((a, b) => b.left - a.left || byId(a, b))[0];
  pick(first);
  let pos = first.station;
  while (stops.length < maxStops && need() > 0) {
    const r = nearest(pos, receivers);
    const d = load < capacity ? nearest(pos, donors) : null;
    // top up when empty, or when the next receiver needs more than the van holds and a donor is nearer
    if (d && (load === 0 || (load < r.x.left && d.d < r.d))) {
      if (stops.length >= maxStops - 1 || !pick(d.x)) break;
      pos = d.x.station;
      continue;
    }
    if (load === 0) break; // no donor with spare bikes left
    const n = Math.min(r.x.left, load);
    r.x.left -= n;
    load -= n;
    stops.push({station: r.x.station, action: 'drop', n});
    pos = r.x.station;
  }
  // a run cut short by maxStops may still carry bikes: pick that many fewer, latest pick first
  for (let i = stops.length - 1; load > 0 && i >= 0; i--) {
    if (stops[i].action !== 'pick') continue;
    const cut = Math.min(load, stops[i].n);
    stops[i].n -= cut;
    load -= cut;
  }
  const kept = stops.filter((s) => s.n > 0);
  const km = kept.slice(1).reduce((sum, s, i) => sum + distanceM(kept[i].station, s.station), 0) / 1000;
  return {stops: kept, km, reason: null};
}

// station id -> net bikes the plan adds (negative where it picks up)
function planDelta(stops) {
  const delta = new Map();
  for (const s of stops) delta.set(s.station.id, (delta.get(s.station.id) ?? 0) + (s.action === 'pick' ? -s.n : s.n));
  return delta;
}

// The stations with the plan's bikes moved; free docks move the other way at docked stations. Input untouched.
export function applyPlan(stations, stops, netProfiles) {
  const delta = planDelta(stops);
  return stations.map((s) => {
    const d = delta.get(s.id);
    if (!d) return s;
    return {...s, bikes: s.bikes + d, slots: isDocked(s, netProfiles) && s.slots != null ? s.slots - d : s.slots};
  });
}

// latest/<network>.json with every snapshot of a moved station shifted by the same amount, so the model re-run on
// the moved counts sees the same 10/30-minute changes as were observed (not a jump from the van). Input untouched.
export function shiftHistory(latest, stops, netProfiles) {
  if (!latest) return latest;
  const stations = {...latest.stations};
  for (const [id, d] of planDelta(stops)) {
    if (!stations[id]) continue;
    const docked = isDocked({id, virtual: false, slots: 0}, netProfiles);
    stations[id] = stations[id].map((v) => v && [v[0] + d, docked && v[1] != null ? v[1] - d : v[1]]);
  }
  return {...latest, stations};
}
