import test from 'node:test';
import assert from 'node:assert/strict';
import {clockText, keepFrame, hourText, signed, zoneRadius, arrowWidth, heatColor, arrowPath, hasFlowData, polyPoints, fmtMetric, fmtCount,
  isTrained, targetMetrics, testWindowText, testWindowDays, placeLabels, heatOrder, movers, neighbourNote} from './view-logic.js';

test('hourText pads to HH:00', () => {
  assert.equal(hourText(8), '08:00');
  assert.equal(hourText(23), '23:00');
});

test('signed uses one decimal, + for positive, true minus for negative, 0 when it rounds to zero', () => {
  assert.equal(signed(4.21), '+4.2');
  assert.equal(signed(-3.96), '−4.0');
  assert.equal(signed(0), '0');
  assert.equal(signed(-0.04), '0');
  assert.equal(signed(0.04), '0');
  // halves round away from zero on both sides, so +x and -x always show the same digits
  assert.equal(signed(0.25), '+0.3');
  assert.equal(signed(-0.25), '−0.3');
  assert.equal(signed(-0.05), '−0.1');
});

test('zoneRadius grows with |value| by area between a minimum and a maximum', () => {
  assert.equal(zoneRadius(0, 10), 10);
  assert.equal(zoneRadius(0, 0), 10);
  assert.equal(zoneRadius(10, 10), 28);
  assert.equal(zoneRadius(-10, 10), 28);
  assert.equal(zoneRadius(2.5, 10), 19); // 10 + 18 * sqrt(0.25)
  assert.equal(zoneRadius(50, 10), 28);
});

test('arrowWidth scales linearly with amount', () => {
  assert.equal(arrowWidth(0, 10), 1.5);
  assert.equal(arrowWidth(10, 10), 6);
  assert.equal(arrowWidth(5, 10), 3.75);
  assert.equal(arrowWidth(5, 0), 1.5);
});

test('heatColor is a diverging scale: dark at 0, blue when arriving, orange when leaving', () => {
  assert.equal(heatColor(0, 5), '#1b2028');
  assert.equal(heatColor(3, 0), '#1b2028');
  assert.equal(heatColor(5, 5), '#4dabf7');
  assert.equal(heatColor(-5, 5), '#ff8a4c');
  assert.equal(heatColor(-9, 5), '#ff8a4c');
  assert.equal(heatColor(2.5, 5), '#346690'); // halfway from #1B2028 to #4DABF7
  assert.equal(heatColor(-2.5, 5), heatColor(-2.5, -5)); // symmetric, sign of max ignored
});

test('arrowPath is a quadratic curve trimmed to the circle edges', () => {
  // horizontal, 100 px apart, radii 10 and 20, bend 0.2 of the trimmed length
  assert.equal(arrowPath({x: 0, y: 0}, {x: 100, y: 0}, 10, 20), 'M10 0 Q45 14 80 0');
  // overlapping circles: nothing to draw
  assert.equal(arrowPath({x: 0, y: 0}, {x: 20, y: 0}, 10, 15), null);
  // vertical works too (perpendicular of (0,1) is (-1,0))
  assert.equal(arrowPath({x: 0, y: 0}, {x: 0, y: 50}, 5, 5), 'M0 5 Q-8 25 0 45');
});

test('hasFlowData is false for missing, all-zero and arrow-less data', () => {
  const zero = {zones: [{id: 0}], net: {weekday: [Array(24).fill(0)], weekend: [Array(24).fill(0)]},
    arrows: {weekday: Array(24).fill([]), weekend: Array(24).fill([])}};
  assert.equal(hasFlowData(undefined), false);
  assert.equal(hasFlowData({}), false);
  assert.equal(hasFlowData(zero), false);
  const net = structuredClone(zero);
  net.net.weekend[0][5] = -0.3;
  assert.equal(hasFlowData(net), true);
  const arrows = structuredClone(zero);
  arrows.arrows.weekday[8] = [[0, 1, 2.1]];
  assert.equal(hasFlowData(arrows), true);
});

test('polyPoints maps 0..1 data into a plot box with y up', () => {
  const box = {x: 40, y: 10, w: 200, h: 100};
  assert.equal(polyPoints([[0, 0], [1, 1], [0.5, 0.25]], box), '40,110 240,10 140,85');
  assert.equal(polyPoints([], box), '');
});

test('fmtMetric gives fixed decimals or a dash', () => {
  assert.equal(fmtMetric(0.887698), '0.89');
  assert.equal(fmtMetric(0.0271193, 3), '0.027');
  assert.equal(fmtMetric(null), '—');
  assert.equal(fmtMetric(undefined, 3), '—');
  assert.equal(fmtMetric(NaN), '—');
});

test('fmtCount groups thousands or gives a dash', () => {
  assert.equal(fmtCount(412000), '412,000');
  assert.equal(fmtCount(87), '87');
  assert.equal(fmtCount(undefined), '—');
});

test('isTrained needs at least one trained target', () => {
  assert.equal(isTrained(null), false);
  assert.equal(isTrained({}), false);
  assert.equal(isTrained({targets: {empty: null, full: null}}), false);
  assert.equal(isTrained({targets: {empty: null, full: {coef: []}}}), true);
});

test('testWindowText formats a Budapest date range', () => {
  const norm = (s) => s.replace(/\s/g, ' ');
  assert.equal(norm(testWindowText({from: '2026-11-28T10:00:00Z', to: '2026-12-02T20:00:00Z'})), '28 Nov – 2 Dec 2026');
  assert.equal(norm(testWindowText({from: '2026-11-20T10:00:00Z', to: '2026-11-20T12:00:00Z'})), '20 Nov 2026');
  // 23:30Z is already the next day in Budapest
  assert.equal(norm(testWindowText({from: '2026-11-20T10:00:00Z', to: '2026-11-20T23:30:00Z'})), '20 – 21 Nov 2026');
  assert.equal(testWindowText(null), null);
  assert.equal(testWindowText({from: 'x', to: 'y'}), null);
});

test('testWindowDays rounds the duration, at least one day', () => {
  assert.equal(testWindowDays({from: '2026-11-20T00:00:00Z', to: '2026-11-20T23:50:00Z'}), 1);
  assert.equal(testWindowDays({from: '2026-11-28T00:00:00Z', to: '2026-12-02T23:50:00Z'}), 5);
  assert.equal(testWindowDays({from: '2026-11-12T14:37:00Z', to: '2026-11-12T14:37:00Z'}), 1);
  assert.equal(testWindowDays(undefined), null);
});

test('targetMetrics returns metrics only for a trained target', () => {
  const metrics = {all: {empty: {pr_auc: 0.8}, full: {pr_auc: 0.7}}, 'mol-bubi': {empty: {pr_auc: 0.6}}};
  const model = {targets: {empty: {coef: []}, full: null}, metrics};
  assert.deepEqual(targetMetrics(model, 'all', 'empty'), {pr_auc: 0.8});
  assert.equal(targetMetrics(model, 'all', 'full'), null);
  assert.deepEqual(targetMetrics(model, 'mol-bubi', 'empty'), {pr_auc: 0.6});
  assert.equal(targetMetrics(model, 'wienmobil-rad', 'empty'), null);
  assert.equal(targetMetrics(null, 'all', 'empty'), null);
});

test('clockText is Budapest wall-clock HH:MM', () => {
  assert.equal(clockText(Date.parse('2026-11-29T13:20:00Z')), '14:20'); // winter, UTC+1
  assert.equal(clockText(Date.parse('2026-07-01T13:20:00Z')), '15:20'); // summer, UTC+2
  assert.equal(clockText(Date.parse('2026-11-28T23:05:00Z')), '00:05'); // midnight is 00, not 24
});

test('keepFrame keeps the shown time across a refresh, else clamps the index', () => {
  assert.equal(keepFrame([10, 20, 30], 1, [20, 30, 40]), 0); // same snapshot, shifted
  assert.equal(keepFrame([10, 20, 30], 0, [20, 30, 40]), 0); // oldest dropped: clamp
  assert.equal(keepFrame([10, 20, 30, 40], 3, [10, 20]), 1); // fewer frames: clamp to the last
  assert.equal(keepFrame([10, 20], 1, [10, 20, 30]), 1);
});

test('placeLabels keeps labels in priority order and drops those that collide', () => {
  const items = [
    {x: 100, y: 100, r: 20, w: 60}, // first: always kept
    {x: 110, y: 104, r: 10, w: 60}, // its label box overlaps the first label
    {x: 300, y: 100, r: 10, w: 40}, // far away: kept
    {x: 300, y: 70, r: 10, w: 40}, // its label would cover the circle of the zone just below it
  ];
  assert.deepEqual(placeLabels(items), [true, false, true, false]);
  assert.deepEqual(placeLabels([]), []);
});

test('heatOrder sorts zones from most bikes lost to most gained over the morning peak', () => {
  const row = (v) => Array.from({length: 24}, (_, h) => (h >= 7 && h <= 9 ? v : 99));
  assert.deepEqual(heatOrder([row(1), row(-2), row(0), row(-2)]), [1, 3, 2, 0]); // ties keep their order
});

test('movers lists the biggest losers and gainers of one hour', () => {
  const zones = ['a', 'b', 'c', 'd', 'e'].map((name) => ({name}));
  assert.deepEqual(movers(zones, [-1, 3, -4, 0, 2], 2), {
    leaving: [{name: 'c', v: -4}, {name: 'a', v: -1}],
    arriving: [{name: 'b', v: 3}, {name: 'e', v: 2}],
  });
});

test('neighbourNote compares the deployed model with the neighbour ablation, honestly signed', () => {
  const model = {targets: {empty: {}, full: {}}, metrics: {all: {
    empty: {pr_auc: 0.112579, pr_auc_nb: 0.112714}, full: {pr_auc: 0.16848, pr_auc_nb: 0.16815}}}};
  assert.equal(neighbourNote(model), 'With them the test PR-AUC is 0.113 for runs empty (+0.0001) and 0.168 for '
    + 'fills up (−0.0003). No measurable gain, so the map does not use them.');
  assert.equal(neighbourNote({targets: {empty: {}}, metrics: {all: {empty: {pr_auc: 0.1}}}}), null);
});
