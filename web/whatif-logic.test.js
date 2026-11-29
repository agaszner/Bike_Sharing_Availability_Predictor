import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {computeRiskMap} from './app-logic.js';
import {scenario, alertDelta, offsetLabel} from './whatif-logic.js';

const synth = JSON.parse(fs.readFileSync(new URL('./predict.fixture.json', import.meta.url), 'utf8'));
const latest = synth.labels.latest;
const last = latest.ts.length - 1;
const stations = Object.entries(latest.stations).filter(([, s]) => s[last])
  .map(([id, s]) => ({id, name: id, lat: 0, lon: 0, bikes: s[last][0], slots: s[last][1]}));
const now = new Date(Date.parse(latest.ts[last]) + 60000);
const weather = {temp: 3, precip: 2, wind: 10};
const risks = (m) => Object.fromEntries([...m].map(([id, v]) => [id, v.risk]));

test('scenario at offset 0 equals the live risk map for the same weather', () => {
  const live = computeRiskMap(stations, synth.profiles.n1, latest, weather, synth.model, now, 0.5);
  const s = scenario(stations, synth.profiles.n1, latest, synth.model, {offsetH: 0, weather}, now, 0.5);
  assert.deepEqual(risks(s), risks(live));
});

test('scenario at another offset moves the clock and drops the recent history', () => {
  const later = new Date(now.getTime() + 5 * 3600000);
  const expected = computeRiskMap(stations, synth.profiles.n1, null, weather, synth.model, later, 0.5);
  const s = scenario(stations, synth.profiles.n1, latest, synth.model, {offsetH: 5, weather}, now, 0.5);
  assert.deepEqual(risks(s), risks(expected));
  const live = computeRiskMap(stations, synth.profiles.n1, latest, weather, synth.model, now, 0.5);
  assert.notDeepEqual(risks(s), risks(live));
});

test('alertDelta counts alerts before and after and the change per kind', () => {
  const st = ['a', 'b', 'c', 'd'].map((id) => ({id, bikes: 3}));
  const map = (states) => new Map(st.map((s, i) => [s.id, {risk: {state: states[i]}}]));
  assert.deepEqual(alertDelta(st, map(['ok', 'empty', 'full', 'ok']), map(['empty', 'empty', 'ok', 'empty'])),
    {before: 2, after: 3, empty: 2, full: -1});
});

test('offsetLabel says Now, else the offset and the Budapest weekday and time, across DST', () => {
  assert.equal(offsetLabel(0, new Date('2026-11-29T14:00:00Z')), 'Now');
  assert.equal(offsetLabel(3, new Date('2026-11-29T14:00:00Z')), '+3 h · Sun 18:00');
  assert.equal(offsetLabel(2, new Date('2026-03-29T00:30:00Z')), '+2 h · Sun 04:30'); // clocks go forward at 02:00
});
