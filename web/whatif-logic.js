// What-if sandbox: the same in-browser model re-run at another hour or under other weather. Pure: no DOM, no fetch.
import {computeRiskMap, cityCounts, riskInput, UNKNOWN} from './app-logic.js';
import {stationRisk, localParts} from './predict.js';

const HOUR = 3600000, MIN = 60000;
const fmt = new Intl.DateTimeFormat('en-GB',
  {timeZone: 'Europe/Budapest', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});

// Two made-up snapshots 10 and 30 minutes before `at` whose bike counts give the station's usual change at that
// hour (profile drift, bikes per minute; the network default for an unknown station).
export function usualHistory(station, netProfiles, at) {
  const drift = (netProfiles[station.id] ?? netProfiles._default).drift[Math.floor(localParts(at).hour)];
  return [30, 10].map((m) => ({t: at.getTime() - m * MIN, bikes: station.bikes - drift * m}));
}

// Bikes stay at today's counts. At offset 0 the recent snapshots give the 10/30-minute changes, so "Now" with the
// live weather is the live map; a later hour has no snapshots yet, so it uses each station's usual change then.
export function scenario(stations, netProfiles, latest, model, {offsetH, weather}, now, threshold) {
  if (offsetH === 0) return computeRiskMap(stations, netProfiles, latest, weather, model, now, threshold);
  const at = new Date(now.getTime() + offsetH * HOUR);
  return new Map(stations.map((s) => {
    let risk = UNKNOWN;
    try {
      const input = netProfiles && riskInput(s, netProfiles, usualHistory(s, netProfiles, at), weather, at, threshold);
      if (input) risk = stationRisk(input, model);
    } catch { /* malformed model or profile: no prediction */ }
    return [s.id, {risk, history: []}];
  }));
}

export function alertDelta(stations, liveRisks, scenarioRisks) {
  const a = cityCounts(stations, liveRisks), b = cityCounts(stations, scenarioRisks);
  return {before: a.empty + a.full, after: b.empty + b.full, empty: b.empty - a.empty, full: b.full - a.full};
}

export const offsetLabel = (offsetH, now) => (offsetH === 0 ? 'Now'
  : `+${offsetH} h · ${fmt.format(new Date(now.getTime() + offsetH * HOUR)).replace(',', '')}`);
