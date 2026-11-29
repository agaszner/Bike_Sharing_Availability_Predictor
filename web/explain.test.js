import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {stationRisk} from './predict.js';
import {contributions, reasons, explainStation} from './explain.js';

const names = ['bikes', 'base', 'temp'];
const target = (intercept) => ({mean: [5, 0, 0], std: [1, 1, 1], coef: [-2, 1, 0.05], intercept, threshold: 0.1});
const x = [4, 0.5, 0.1];

test('contributions are coef * standardised value per feature', () => {
  const c = contributions(target(-5), x);
  [2, 0.5, 0.005].forEach((v, i) => assert.ok(Math.abs(c[i] - v) < 1e-12));
});

test('at or above threshold / 2: largest positive groups, "raises risk" wording, small ones dropped', () => {
  // z = -5 + 2.505, p ≈ 0.076 ≥ 0.05
  assert.deepEqual(reasons(target(-5), 'empty', names, x), [
    {feature: 'stock', text: 'Only 4 bikes left for how busy it is'},
    {feature: 'base', text: 'Often runs empty at this hour'},
  ]);
});

test('below threshold / 2: most negative groups with "keeps it safe" wording', () => {
  // z = -6 + 2.505, p ≈ 0.029 < 0.05: every contribution raises risk, so nothing is said to keep it safe
  assert.deepEqual(reasons(target(-6), 'empty', names, x), []);
  assert.deepEqual(reasons(target(-6), 'empty', names, [6, -0.5, -0.1]), [
    {feature: 'stock', text: 'Plenty of bikes for how busy it is'},
    {feature: 'base', text: 'Rarely runs empty at this hour'},
  ]);
  assert.deepEqual(reasons(target(-6), 'full', ['slots', 'base', 'temp'], [6, -0.5, -0.1]), [
    {feature: 'dock_stock', text: 'Plenty of free docks for how busy it is'},
    {feature: 'base', text: 'Rarely fills up at this hour'},
  ]);
});

test('a target without a tuned threshold uses the 0.5 fallback', () => {
  const {threshold, ...t} = target(0); // z = 2.505, p ≈ 0.92 ≥ 0.25: raises risk
  assert.equal(threshold, 0.1);
  assert.deepEqual(reasons(t, 'empty', names, x), [
    {feature: 'stock', text: 'Only 4 bikes left for how busy it is'},
    {feature: 'base', text: 'Often runs empty at this hour'},
  ]);
});

test('correlated features are summed per group, n limits the list', () => {
  const t = {mean: [0, 0, 0, 0], std: [1, 1, 1, 1], coef: [1, 1, -0.5, 1], intercept: 0, threshold: 0.1};
  // bikes + stock = 2 - 0.5 = 1.5 in one group; hour_sin alone 1
  assert.deepEqual(reasons(t, 'empty', ['bikes', 'hour_sin', 'stock', 'cap'], [2, 1, 1, 5], 1),
    [{feature: 'stock', text: 'Only 2 bikes left for how busy it is'}]);
  // cap has no phrase and is skipped even though it is the largest
  assert.deepEqual(reasons(t, 'empty', ['bikes', 'hour_sin', 'stock', 'cap'], [2, 1, 1, 5]), [
    {feature: 'stock', text: 'Only 2 bikes left for how busy it is'},
    {feature: 'hour_sin', text: 'Time of day'},
  ]);
});

test('explainStation: a nearly empty station says it has few bikes', () => {
  const model = JSON.parse(fs.readFileSync(new URL('./model.json', import.meta.url), 'utf8'));
  const h = (v) => Array(24).fill(v);
  const profile = {cap: 20, dock: true, turnover: h(0.5), empty: h(0.05), full: h(0.01), drift: h(0)};
  const input = {bikes: 1, slots: 19, profile, defaults: profile, history: [], weather: null,
    now: new Date('2026-11-16T07:00:00Z'), threshold: 0.5};
  const risk = stationRisk(input, model);
  assert.equal(risk.state, 'empty');
  assert.deepEqual(explainStation(input, model, risk)[0], {feature: 'stock', text: 'Only 1 bike left for how busy it is'});
  assert.deepEqual(explainStation(input, model, {state: 'unknown', pEmpty: null, pFull: null}), []);
  assert.deepEqual(explainStation(null, model, risk), []);
});
