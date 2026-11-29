import test from 'node:test';
import assert from 'node:assert/strict';
import {planRun, applyPlan, shiftHistory} from './rebalance-logic.js';

const M_PER_DEG = 6371000 * Math.PI / 180;
const at = (m) => ({lat: 47.5 + m / M_PER_DEG, lon: 19});
const model = {targets: {empty: {threshold: 0.1}, full: {threshold: 0.1}}};
const risk = (state, pEmpty = 0.01, pFull = 0.01) => ({state, pEmpty, pFull});

// D2 (4 spare) - R1 (needs 3) ... 900 m ... D1 (3 spare, may fill up) - R2 (needs 3), on a north-south line
function city({dock = true} = {}) {
  const st = [
    {id: 'D2', name: 'D2', ...at(0), bikes: 10, slots: dock ? 0 : null},
    {id: 'R1', name: 'R1', ...at(100), bikes: 1, slots: dock ? 9 : null},
    {id: 'D1', name: 'D1', ...at(1000), bikes: 9, slots: dock ? 1 : null},
    {id: 'R2', name: 'R2', ...at(1100), bikes: 1, slots: dock ? 9 : null},
    {id: 'X', name: 'X', ...at(500), bikes: 5, slots: dock ? 5 : null}, // no alert, half full: left alone
  ];
  const risks = new Map([['D2', {risk: risk('ok', 0.001)}], ['R1', {risk: risk('empty', 0.3)}],
    ['D1', {risk: risk('full', 0.01, 0.4)}], ['R2', {risk: risk('empty', 0.2)}], ['X', {risk: risk('ok')}]]);
  const profiles = {_default: {}, ...Object.fromEntries(st.map((s) => [s.id, {cap: 10, dock}]))};
  return {st, risks, profiles};
}
const moves = (plan) => plan.stops.map((s) => [s.station.id, s.action, s.n]);
const totals = (plan) => plan.stops.reduce((t, s) => ({...t, [s.action]: t[s.action] + s.n}), {pick: 0, drop: 0});

test('planRun starts at the biggest surplus and tops up at a donor nearer than the next receiver', () => {
  const {st, risks, profiles} = city();
  const plan = planRun(st, risks, profiles, model, {capacity: 20});
  assert.deepEqual(moves(plan), [['D2', 'pick', 4], ['R1', 'drop', 3], ['D1', 'pick', 2], ['R2', 'drop', 3]]);
  assert.equal(plan.reason, null);
  assert.ok(Math.abs(plan.km - 1.1) < 0.01); // 0.1 + 0.9 + 0.1 km
});

test('the van never carries more than its capacity or less than nothing, and drops all it picks', () => {
  const {st, risks, profiles} = city();
  for (const capacity of [1, 2, 3, 20]) {
    const plan = planRun(st, risks, profiles, model, {capacity});
    let load = 0;
    for (const s of plan.stops) {
      load += s.action === 'pick' ? s.n : -s.n;
      assert.ok(load >= 0 && load <= capacity && s.n > 0, `capacity ${capacity}`);
    }
    assert.equal(totals(plan).pick, totals(plan).drop);
  }
});

test('planRun stops at maxStops and still drops everything it picked', () => {
  const {st, risks, profiles} = city();
  const plan = planRun(st, risks, profiles, model, {capacity: 1, maxStops: 3});
  assert.ok(plan.stops.length <= 3);
  assert.equal(totals(plan).pick, totals(plan).drop);
  assert.equal(plan.stops.at(-1).action, 'drop');
});

test('planRun explains an empty plan', () => {
  const {st, profiles} = city();
  const calm = new Map(st.map((s) => [s.id, {risk: risk('ok')}]));
  assert.deepEqual(planRun(st, calm, profiles, model, {capacity: 20}), {stops: [], km: 0, reason: 'no-alerts'});
  const noSpare = new Map(st.map((s) => [s.id, {risk: s.id[0] === 'R' ? risk('empty', 0.3) : risk('ok', 0.05)}]));
  assert.equal(planRun(st, noSpare, profiles, model, {capacity: 20}).reason, 'no-donors');
});

test('dockless stations (Budapest) plan from fill alone and keep unknown slots', () => {
  const {st, risks, profiles} = city({dock: false});
  risks.set('D1', {risk: risk('ok', 0.001, null)}); // no "fills up" without docks; still 90 % full
  const plan = planRun(st, risks, profiles, model, {capacity: 20});
  assert.deepEqual(moves(plan), [['D2', 'pick', 4], ['R1', 'drop', 3], ['D1', 'pick', 2], ['R2', 'drop', 3]]);
  const moved = applyPlan(st, plan.stops, profiles);
  assert.equal(moved.find((s) => s.id === 'R1').slots, null);
});

test('applyPlan moves bikes and free docks and conserves the city total', () => {
  const {st, risks, profiles} = city();
  const moved = applyPlan(st, planRun(st, risks, profiles, model, {capacity: 20}).stops, profiles);
  const sum = (xs) => xs.reduce((n, s) => n + s.bikes, 0);
  assert.equal(sum(moved), sum(st));
  assert.deepEqual(moved.find((s) => s.id === 'R2'), {...st[3], bikes: 4, slots: 6});
  assert.equal(st[3].bikes, 1); // input untouched
});

test('shiftHistory moves the recent snapshots with the plan, so the observed 10/30-minute changes stay the same', () => {
  const {st, risks, profiles} = city();
  const stops = planRun(st, risks, profiles, model, {capacity: 20}).stops;
  const latest = {ts: ['t0', 't1'], stations: {R2: [[2, 8], null], D2: [[10, 0], [10, 0]], X: [[5, 5], [5, 5]]}};
  const out = shiftHistory(latest, stops, profiles);
  assert.deepEqual(out.stations.R2, [[5, 5], null]); // +3 bikes, -3 free docks; a missing snapshot stays missing
  assert.deepEqual(out.stations.D2, [[6, 4], [6, 4]]);
  assert.equal(out.stations.X, latest.stations.X);
  assert.deepEqual(latest.stations.R2, [[2, 8], null]); // input untouched
  assert.equal(shiftHistory(null, stops, profiles), null);
});

test('a station with fewer than 3 spare bikes is not worth a stop', () => {
  const {st, risks, profiles} = city();
  st[2] = {...st[2], bikes: 8, slots: 2}; // D1 may still fill up, but only 2 above 60 %
  const plan = planRun(st, risks, profiles, model, {capacity: 20});
  assert.deepEqual(moves(plan), [['D2', 'pick', 4], ['R1', 'drop', 3], ['R2', 'drop', 1]]);
});
