import test from 'node:test';
import assert from 'node:assert/strict';
import {distanceM, walkMinutes, estimateRide, riskLabel, pickups, dropoffs, fullValidated, MAX_WALK_M} from './trip-logic.js';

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

test('dropoffs: dockless or profile-less stations are unjudged and need no slots', () => {
  const st = [at('virt', 50, {slots: null, virtual: true}), at('noprof', 100, {slots: 0})];
  const res = dropoffs(P, st, risks({}), {virt: prof({dock: false})}, 0.08, true, 10, NOW);
  assert.deepEqual(res.map((r) => [r.station.id, r.label, r.basis]), [['virt', 'unjudged', 'none'], ['noprof', 'unjudged', 'none']]);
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
