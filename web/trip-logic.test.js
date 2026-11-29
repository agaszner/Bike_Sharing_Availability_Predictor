import test from 'node:test';
import assert from 'node:assert/strict';
import {distanceM, walkMinutes, estimateRide, riskLabel, pickups, dropoffs, fullValidated, MAX_WALK_M, planDrops,
  chipText, NO_FORECAST, pickFacts, dropFacts, rideText, basisNote, USUAL_NOTE, CITY_NOTE, shortName, dropSubtitle, DROP_SUBTITLE, isDocked} from './trip-logic.js';

const P = {lat: 47.5, lon: 19.05};
const M_PER_DEG_LAT = 6371000 * Math.PI / 180;
const at = (id, m, extra = {}) =>
  ({id, name: id, lat: P.lat + m / M_PER_DEG_LAT, lon: P.lon, bikes: 5, slots: 5, virtual: false, ...extra});
const risks = (entries) => new Map(Object.entries(entries).map(([id, r]) => [id, {risk: {state: 'ok', ...r}, history: []}]));
const hours = (v) => Array(24).fill(v);
const prof = (extra = {}) => ({cap: 10, dock: true, empty: hours(0), full: hours(0), drift: hours(0), turnover: hours(0), ...extra});
const NOW = new Date('2026-11-28T10:00:00Z'); // 11:00 in Budapest

test('distanceM Deák tér to Oktogon is about 1.1 km', () => {
  const d = distanceM({lat: 47.4979, lon: 19.0540}, {lat: 47.5056, lon: 19.0631});
  assert.ok(d >= 1080 && d <= 1120, String(d));
});

test('walkMinutes and estimateRide apply the detour factor', () => {
  assert.equal(walkMinutes(1000), 1.3 / 5 * 60);
  const r = estimateRide(P, at('x', 1000));
  assert.equal(r.estimate, true);
  assert.ok(Math.abs(r.km - 1.3) < 1e-6);
  assert.ok(Math.abs(r.minutes - 1.3 / 15 * 60) < 1e-6);
});

test('riskLabel bands', () => {
  assert.equal(riskLabel(0.03, 0.08), 'low');
  assert.equal(riskLabel(0.05, 0.08), 'watch');
  assert.equal(riskLabel(0.08, 0.08), 'high');
  assert.equal(riskLabel(null, 0.08), null);
});

test('pickups: a high-risk station 100 m away loses to a low-risk one 250 m away', () => {
  const st = [at('near', 100), at('far', 250)];
  const res = pickups(P, st, risks({near: {pEmpty: 0.5}, far: {pEmpty: 0.01}}), 0.08);
  assert.deepEqual(res.map((r) => [r.station.id, r.label]), [['far', 'low'], ['near', 'high']]);
  assert.ok(Math.abs(res[1].walkMin - walkMinutes(100)) < 1e-6);
});

test('pickups skip empty and out-of-range stations; nothing in range returns []', () => {
  const st = [at('empty', 50, {bikes: 0}), at('away', 900), at('ok', 200)];
  assert.deepEqual(pickups(P, st, risks({}), 0.08).map((r) => r.station.id), ['ok']);
  assert.ok(900 * 1.3 > MAX_WALK_M);
  assert.deepEqual(pickups(P, [at('away', 900)], risks({}), 0.08), []);
});

test('pickups: unknown risk scores as watch, ties break on walk then name, n limits', () => {
  const st = [at('b', 100), at('a', 100), at('unk', 50), at('c', 150)];
  const r = risks({a: {pEmpty: 0.01}, b: {pEmpty: 0.01}, c: {pEmpty: 0.01}});
  const res = pickups(P, st, r, 0.08);
  assert.deepEqual(res.map((x) => x.station.id), ['a', 'b', 'c']); // unk: 0.8 min + 3 > c: 2.3 min
  assert.equal(pickups(P, st, r, 0.08, 4)[3].label, null);
});

test('dropoffs skip docked stations with no free slots', () => {
  const st = [at('full', 50, {slots: 0}), at('ok', 100)];
  const res = dropoffs(P, st, risks({ok: {pFull: 0.01}}), {_default: prof(), full: prof(), ok: prof()}, 0.08, true, 10, NOW);
  assert.deepEqual(res.map((r) => [r.station.id, r.label, r.basis]), [['ok', 'low', 'model']]);
});

test('dropoffs are all unjudged when the full target is not validated', () => {
  const st = [at('a', 50), at('b', 100)];
  const res = dropoffs(P, st, risks({a: {pFull: 0.9}, b: {pFull: 0.01}}), {a: prof(), b: prof()}, 0.08, false, 10, NOW);
  assert.deepEqual(res.map((r) => [r.label, r.basis]), [['unjudged', 'none'], ['unjudged', 'none']]);
});

test('dropoffs: dockless stations are unjudged and need no slots', () => {
  const st = [at('virt', 50, {slots: null, virtual: true}), at('pvirt', 100, {slots: 0})];
  const res = dropoffs(P, st, risks({}), {virt: prof({dock: false}), pvirt: prof({dock: false})}, 0.08, true, 10, NOW);
  assert.deepEqual(res.map((r) => [r.station.id, r.label, r.basis]), [['virt', 'unjudged', 'none'], ['pvirt', 'unjudged', 'none']]);
});

test('dropoffs: a profile-less physical station is docked, as in the panel (no profiles at all: ?demo=1)', () => {
  const st = [at('full', 50, {slots: 0}), at('free', 100, {slots: 3}), at('virt', 150, {slots: null, virtual: true})];
  for (const profiles of [{}, null]) {
    for (const s of st) assert.equal(isDocked(s, profiles), s.id !== 'virt');
    const res = dropoffs(P, st, risks({}), profiles, 0.08, true, 10, NOW);
    // no risk for 'free': no forecast, sorted as watch; 'full' has no free dock and is left out
    assert.deepEqual(res.map((r) => [r.station.id, r.label, r.basis]), [['virt', 'unjudged', 'none'], ['free', null, 'model']]);
    // beyond the horizon there is no usual rate to read: no forecast, no crash
    assert.deepEqual(dropoffs(P, st, risks({}), profiles, 0.08, true, 40, NOW).map((r) => [r.station.id, r.label]),
      [['virt', 'unjudged'], ['free', null]]);
  }
});

test('stations empty or full now get a factual chip with no penalty', () => {
  const off = {state: 'off', pEmpty: null, pFull: null};
  // pick-up: full now beats a nearer one with no forecast
  const picks = pickups(P, [at('unk', 50), at('fullnow', 200, {slots: 0})], risks({fullnow: off}), 0.08);
  assert.deepEqual(picks.map((r) => [r.station.id, r.label]), [['fullnow', 'full-now'], ['unk', null]]);
  // drop-off: empty now, judged by the model basis only
  const st = [at('unk', 50), at('emptynow', 200, {bikes: 0})];
  const profiles = {unk: prof(), emptynow: prof()};
  const drops = dropoffs(P, st, risks({emptynow: off}), profiles, 0.08, true, 10, NOW);
  assert.deepEqual(drops.map((r) => [r.station.id, r.label, r.basis]), [['emptynow', 'empty-now', 'model'], ['unk', null, 'model']]);
  assert.deepEqual(dropoffs(P, st, risks({emptynow: off}), profiles, 0.08, true, 40, NOW).map((r) => r.label), ['low', 'low']);
  assert.deepEqual(['full-now', 'empty-now'].map(chipText), ['full now', 'empty now']);
});

test('dropSubtitle follows the basis of the best drop-off', () => {
  assert.equal(dropSubtitle([{basis: 'model'}, {basis: 'none'}]), DROP_SUBTITLE.model);
  assert.equal(dropSubtitle([{basis: 'usual'}]), 'Usual chance of filling up at your arrival hour');
  assert.equal(dropSubtitle([{basis: 'none'}, {basis: 'model'}]), 'Free docks now; the model does not judge free docks here');
  assert.equal(dropSubtitle([]), null);
  for (const s of Object.values(DROP_SUBTITLE)) assert.ok(!/%|\bwill\b/.test(s));
});

test('dropoffs beyond the model horizon use the usual hourly full rate', () => {
  const full = hours(0); full[11] = 0.5; // 11:40 local
  const res = dropoffs(P, [at('a', 50)], risks({a: {pFull: 0.01}}), {a: prof({full})}, 0.08, true, 40, NOW);
  assert.deepEqual(res.map((r) => [r.label, r.basis]), [['high', 'usual']]);
});

test('fullValidated needs a finite full PR-AUC', () => {
  assert.equal(fullValidated({metrics: {'mol-bubi': {full: {pr_auc: null}}}}, 'mol-bubi'), false);
  assert.equal(fullValidated({metrics: {'mol-bubi': {full: {pr_auc: 0.2}}}}, 'mol-bubi'), true);
  assert.equal(fullValidated({metrics: {}}, 'mol-bubi'), false);
  assert.equal(fullValidated(null, 'mol-bubi'), false);
});

test('planDrops pins the route end from the estimate and relabels with the routed ride', () => {
  // near: 100 m but high when judged by the model; far: 300 m, low by model, high by the usual rate at 11:00
  const full = hours(0); full[11] = 0.5;
  const st = [at('near', 100), at('far', 300)];
  const r = risks({near: {pFull: 0.5}, far: {pFull: 0.01}});
  const profiles = {near: prof({full}), far: prof({full})};
  const pick = {station: at('p', -2000), walkMin: 5};
  const calls = [];
  const quick = planDrops(P, pick, st, r, profiles, 0.08, true, NOW, (s) => { calls.push(s.id); return {minutes: 10, km: 2.5}; });
  assert.deepEqual(calls, ['far']);
  assert.equal(quick.minutesAhead, 15);
  assert.deepEqual(quick.drops.map((d) => [d.station.id, d.label, d.basis]), [['far', 'low', 'model'], ['near', 'high', 'model']]);
  // the route comes back much slower: arrival beyond 30 min, both judged by the usual rate, end still first
  const slow = planDrops(P, pick, st, r, profiles, 0.08, true, NOW, () => ({minutes: 40, km: 9}));
  assert.equal(slow.end.id, 'far');
  assert.deepEqual(slow.drops.map((d) => [d.station.id, d.basis]), [['far', 'usual'], ['near', 'usual']]);
  assert.equal(basisNote(slow.drops, true), USUAL_NOTE);
  assert.deepEqual(planDrops(P, pick, [at('x', 2000)], r, profiles, 0.08, true, NOW, () => assert.fail()).drops, []);
});

test('trip copy: chips, facts, ride line, notes, short names', () => {
  assert.deepEqual(['low', 'watch', 'high', null, 'unjudged'].map(chipText), ['low', 'watch', 'high', NO_FORECAST, NO_FORECAST]);
  const c = (extra) => ({station: at('s', 0, extra), walkMin: 3.4});
  assert.equal(pickFacts(c({bikes: 1})), '3 min walk · 1 bike');
  assert.equal(pickFacts({...c({bikes: 12}), walkMin: 0.2}), '1 min walk · 12 bikes');
  assert.equal(dropFacts(c({slots: 7}), true), '3 min walk · 7 free docks');
  assert.equal(dropFacts(c({slots: null}), true), '3 min walk');
  assert.equal(dropFacts(c({slots: null}), false), '3 min walk · this station has no docks');
  assert.equal(rideText({minutes: 11.6, km: 3.04}), 'Ride 12 min · 3.0 km');
  assert.equal(basisNote([], false), null);
  assert.equal(basisNote([{basis: 'none'}], false), CITY_NOTE);
  assert.equal(basisNote([{basis: 'model'}], true), null);
  assert.equal(shortName('Oktogon, Terézváros, Budapest, Hungary'), 'Oktogon');
  for (const s of [USUAL_NOTE, CITY_NOTE]) assert.ok(!/%|\bwill\b/.test(s));
});

test('planDrops without a pick-up: from the point A itself, walk 0, straight ride', () => {
  const st = [at('d1', 100), at('d2', 300)];
  const a = {lat: P.lat - 2000 / M_PER_DEG_LAT, lon: P.lon}; // a point, not a station
  const res = planDrops(P, {station: a, walkMin: 0}, st, risks({d1: {pFull: 0.01}, d2: {pFull: 0.01}}),
    {d1: prof(), d2: prof()}, 0.08, true, NOW, (s) => estimateRide(a, s));
  assert.equal(res.minutesAhead, Math.round(estimateRide(a, at('d1', 100)).minutes));
  assert.deepEqual(res.drops.map((d) => [d.station.id, d.label, d.basis]), [['d1', 'low', 'model'], ['d2', 'low', 'model']]);
});
