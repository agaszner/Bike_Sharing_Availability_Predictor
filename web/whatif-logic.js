// What-if sandbox: the same in-browser model re-run at another hour or under other weather. Pure: no DOM, no fetch.
import {computeRiskMap, cityCounts} from './app-logic.js';

const HOUR = 3600000;
const fmt = new Intl.DateTimeFormat('en-GB',
  {timeZone: 'Europe/Budapest', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});

// Bikes stay at today's counts. At offset 0 the recent snapshots still give the 10/30-minute changes, so "Now"
// with the live weather is the live map; later hours have no history, so those changes are 0.
export function scenario(stations, netProfiles, latest, model, {offsetH, weather}, now, threshold) {
  return computeRiskMap(stations, netProfiles, offsetH === 0 ? latest : null, weather, model,
    new Date(now.getTime() + offsetH * HOUR), threshold);
}

export function alertDelta(stations, liveRisks, scenarioRisks) {
  const a = cityCounts(stations, liveRisks), b = cityCounts(stations, scenarioRisks);
  return {before: a.empty + a.full, after: b.empty + b.full, empty: b.empty - a.empty, full: b.full - a.full};
}

export const offsetLabel = (offsetH, now) => (offsetH === 0 ? 'Now'
  : `+${offsetH} h · ${fmt.format(new Date(now.getTime() + offsetH * HOUR)).replace(',', '')}`);
