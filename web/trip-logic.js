// Pure trip-planning helpers: nearby pickup and drop-off stations ranked by walk time plus a risk penalty. No DOM.
import {localParts} from './predict.js';

export const WALK_KMH = 5;
export const BIKE_KMH = 15;
export const DETOUR = 1.3; // street distance over straight-line distance
export const MAX_WALK_M = 800;
export const HORIZON_MIN = 30; // how far ahead the model predicts
export const PENALTY = {low: 0, watch: 3, high: 8, unjudged: 0}; // minutes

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

export function pickups(point, stations, risks, thresholdEmpty, n = 3) {
  return rank(point, stations, (s) => s.bikes >= 1,
    (s) => ({label: riskLabel(risks.get(s.id)?.risk.pEmpty, thresholdEmpty)}), n);
}

// A station without a profile counts as dockless (unjudged), as elsewhere in the app.
export function dropoffs(point, stations, risks, profiles, thresholdFull, fullValidated, minutesAhead, now, n = 3) {
  const docked = (s) => Boolean(profiles?.[s.id]?.dock);
  return rank(point, stations, (s) => !docked(s) || s.slots >= 1, (s) => {
    if (!fullValidated || !docked(s)) return {label: 'unjudged', basis: 'none'};
    if (minutesAhead <= HORIZON_MIN) return {label: riskLabel(risks.get(s.id)?.risk.pFull, thresholdFull), basis: 'model'};
    const h = Math.floor(localParts(new Date(now.getTime() + minutesAhead * 60000)).hour);
    return {label: riskLabel(profiles[s.id].full[h], thresholdFull), basis: 'usual'};
  }, n);
}

export const fullValidated = (model, networkId) => Number.isFinite(model?.metrics?.[networkId]?.full?.pr_auc);
