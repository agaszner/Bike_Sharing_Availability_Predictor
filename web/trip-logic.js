// Pure trip-planning helpers: nearby pickup and drop-off stations ranked by walk time plus a risk penalty. No DOM.
import {localParts} from './predict.js';

export const WALK_KMH = 5;
export const BIKE_KMH = 15;
export const DETOUR = 1.3; // street distance over straight-line distance
export const MAX_WALK_M = 800;
export const HORIZON_MIN = 30; // how far ahead the model predicts
// 'full-now' / 'empty-now': the station is full or empty right now, a fact rather than a prediction
export const PENALTY = {low: 0, watch: 3, high: 8, unjudged: 0, 'full-now': 0, 'empty-now': 0}; // minutes

const rad = (d) => d * Math.PI / 180;
export function distanceM(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

export const walkMinutes = (m) => m * DETOUR / 1000 / WALK_KMH * 60;

export function estimateRide(a, b) {
  const km = distanceM(a, b) * DETOUR / 1000;
  return {minutes: km / BIKE_KMH * 60, km, estimate: true};
}

export function riskLabel(p, threshold) {
  if (p == null) return null;
  return p < threshold / 2 ? 'low' : p < threshold ? 'watch' : 'high';
}

// Stations within walking range that pass keep(), best first; an unknown (null) label scores as 'watch'.
function rank(point, stations, keep, label, n) {
  return stations
    .map((station) => ({station, m: distanceM(point, station)}))
    .filter(({station, m}) => m * DETOUR <= MAX_WALK_M && keep(station))
    .map(({station, m}) => ({station, walkMin: walkMinutes(m), ...label(station)}))
    .map((r) => ({r, score: r.walkMin + PENALTY[r.label ?? 'watch']}))
    .sort((a, b) => a.score - b.score || a.r.walkMin - b.r.walkMin || a.r.station.name.localeCompare(b.r.station.name))
    .slice(0, n)
    .map(({r}) => r);
}

// As dockInfo in app-logic.js: the profile's dock flag, else a physical station reporting slots.
export const isDocked = (s, profiles) => (profiles?.[s.id] ? Boolean(profiles[s.id].dock) : !s.virtual && s.slots != null);

// stationRisk gives no probability for a station that is empty or full now ('off'): say that fact instead.
const modelLabel = (r, key, threshold, nowLabel) => (r?.risk.state === 'off' ? nowLabel : riskLabel(r?.risk[key], threshold));

export function pickups(point, stations, risks, thresholdEmpty, n = 3) {
  // a pick-up has bikes, so 'off' means its docks are full
  return rank(point, stations, (s) => s.bikes >= 1,
    (s) => ({label: modelLabel(risks.get(s.id), 'pEmpty', thresholdEmpty, 'full-now')}), n);
}

export function dropoffs(point, stations, risks, profiles, thresholdFull, fullValidated, minutesAhead, now, n = 3) {
  const docked = (s) => isDocked(s, profiles);
  return rank(point, stations, (s) => !docked(s) || s.slots >= 1, (s) => {
    if (!fullValidated || !docked(s)) return {label: 'unjudged', basis: 'none'};
    if (minutesAhead <= HORIZON_MIN) {
      // a drop-off has free docks, so 'off' means it has no bikes
      return {label: modelLabel(risks.get(s.id), 'pFull', thresholdFull, 'empty-now'), basis: 'model'};
    }
    const h = Math.floor(localParts(new Date(now.getTime() + minutesAhead * 60000)).hour);
    return {label: riskLabel(profiles?.[s.id]?.full?.[h], thresholdFull), basis: 'usual'}; // no profile: no forecast
  }, n);
}

export const fullValidated = (model, networkId) => Number.isFinite(model?.metrics?.[networkId]?.full?.pr_auc);

// Drop-offs near b for a ride from the chosen pick-up. The route end is the best station by the straight-line
// estimate, so it stays put when the routed ride arrives (no re-route ping-pong); the labels and basis then use
// the ride rideTo(end) returns (the route once known), and the route end is listed first.
export function planDrops(b, pick, stations, risks, profiles, thresholdFull, validated, now, rideTo) {
  const ahead = (ride) => Math.round(pick.walkMin + ride.minutes);
  const args = [b, stations, risks, profiles, thresholdFull, validated];
  const end = dropoffs(...args, ahead(estimateRide(pick.station, b)), now, 1)[0];
  if (!end) return {drops: [], end: null, ride: null, minutesAhead: null};
  const ride = rideTo(end.station);
  const minutesAhead = ahead(ride);
  const all = dropoffs(...args, minutesAhead, now, Infinity);
  const top = all.find((d) => d.station.id === end.station.id); // same candidate set, only labels differ
  return {drops: [top, ...all.filter((d) => d !== top)].slice(0, 3), end: end.station, ride, minutesAhead};
}

// ---- Trip panel copy (no percentages) ----
export const NO_FORECAST = 'no forecast';
const CHIP = {low: 'low', watch: 'watch', high: 'high', 'full-now': 'full now', 'empty-now': 'empty now'};
export const chipText = (label) => CHIP[label] ?? NO_FORECAST;
const walkText = (min) => `${Math.max(1, Math.round(min))} min walk`;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const pickFacts = (c) => `${walkText(c.walkMin)} · ${count(c.station.bikes, 'bike', 'bikes')}`;
export function dropFacts(c, docked) {
  if (!docked) return `${walkText(c.walkMin)} · this station has no docks`;
  return c.station.slots == null ? walkText(c.walkMin) : `${walkText(c.walkMin)} · ${count(c.station.slots, 'free dock', 'free docks')}`;
}
export const rideText = (ride) => `Ride ${Math.max(1, Math.round(ride.minutes))} min · ${ride.km.toFixed(1)} km`;
export const USUAL_NOTE = "Arrival is beyond the 30-minute prediction window; this is the station's usual rate at that hour";
export const CITY_NOTE = 'The model has no validated free-dock data for this city';
export function basisNote(drops, validated) {
  if (!drops.length) return null;
  if (!validated) return CITY_NOTE;
  return drops.some((d) => d.basis === 'usual') ? USUAL_NOTE : null;
}
// The drop-off subtitle follows the basis of the best (first) row.
export const DROP_SUBTITLE = {
  model: 'Chance of filling up in the next 30 minutes',
  usual: 'Usual chance of filling up at your arrival hour',
  none: 'Free docks now; the model does not judge free docks here',
};
export const dropSubtitle = (drops) => DROP_SUBTITLE[drops[0]?.basis] ?? null;
export const shortName = (displayName) => displayName.split(',')[0].trim();
