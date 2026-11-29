import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {snapshotTimes, labelsFor, replay, trackRecord} from './backtest.js';

const synth = JSON.parse(fs.readFileSync(new URL('./predict.fixture.json', import.meta.url), 'utf8'));
const {latest} = synth.labels;
const MIN = 60000;

test('labelsFor matches Python add_labels for every station', () => {
  const times = snapshotTimes(latest);
  for (const [id, series] of Object.entries(latest.stations)) {
    const got = labelsFor(times, series);
    assert.deepEqual(got.empty, synth.labels.empty_30[id], `${id} empty`);
    assert.deepEqual(got.full, synth.labels.full_30[id], `${id} full`);
  }
});

test('labelsFor treats a series shorter than times as missing at the tail', () => {
  const times = [0, 10, 20, 30].map((m) => m * MIN);
  assert.deepEqual(labelsFor(times, [[1, 1], [0, 2], [3, 0]]), {empty: [1, null, null, null], full: [1, null, null, null]});
});

test('snapshotTimes floors to the minute', () =>
  assert.equal(snapshotTimes({ts: ['2026-11-28T12:00:51Z']})[0], Date.parse('2026-11-28T12:00:00Z')));

test('replay scores the snapshot counts and leaves out stations it was not given', () => {
  const stations = Object.keys(latest.stations).filter((id) => id !== 'n1-s2')
    .map((id) => ({id, name: id, lat: 47.5, lon: 19, bikes: 99, slots: 99, virtual: false}));
  const {times, frames} = replay(latest, stations, synth.profiles.n1, synth.model, {temp: 5, precip: 0, wind: 1}, 0.5);
  assert.equal(times.length, latest.ts.length);
  assert.equal(frames.length, latest.ts.length);
  frames.forEach((f, k) => {
    assert.ok(!f.has('n1-s2'));
    for (const s of stations) {
      const v = latest.stations[s.id][k];
      if (!v) { assert.ok(!f.has(s.id)); continue; }
      const e = f.get(s.id);
      assert.deepEqual([e.bikes, e.slots], v);
      assert.ok(e.risk.state);
    }
  });
  assert.ok(!frames[5].has('n1-s0') && frames[4].has('n1-s0'));
});

test('trackRecord counts alerts, hits, events and caught per target', () => {
  const times = [0, 10, 20, 30].map((m) => m * MIN);
  const lat = {ts: times.map((t) => new Date(t).toISOString()), stations: {
    a: [[3, 5], [0, 8], [2, 6], [4, 4]],   // empty labels 1, 0, -, -; full 0, 0, -, -
    b: [[5, 1], [6, 0], [5, 1], [4, 2]],   // empty 0, 0, -, -; full 1, 0, -, -
  }};
  const r = (pEmpty, pFull) => ({risk: {state: 'ok', pEmpty, pFull}});
  const off = r(null, null);
  const frames = [
    new Map([['a', r(0.7, 0.1)], ['b', r(0.6, 0.4)]]),
    new Map([['a', off], ['b', off]]),
    new Map([['a', r(0.9, 0.9)], ['b', r(0.9, 0.9)]]),   // no labels: ignored
    new Map([['a', r(0.9, 0.9)]]),
  ];
  const rep = {times, frames};
  const model = {targets: {empty: {threshold: 0.5}, full: {threshold: 0.3}}};
  assert.deepEqual(trackRecord(rep, lat, model), {
    empty: {alerts: 2, hits: 1, events: 1, caught: 1},
    full: {alerts: 1, hits: 1, events: 1, caught: 1},
  });
  // no tuned threshold → RISK_THRESHOLD (0.5); untrained target → null
  assert.deepEqual(trackRecord(rep, lat, {targets: {full: {}}}),
    {empty: null, full: {alerts: 0, hits: 0, events: 1, caught: 0}});
  // no labelled row → null
  assert.deepEqual(trackRecord({times, frames: [frames[1], frames[1], frames[2], frames[3]]}, lat, model),
    {empty: null, full: null});
});

test('trackRecord scores only snapshots at least 30 minutes older than the newest', () => {
  const times = [0, 10, 20, 30, 40].map((m) => m * MIN);
  const lat = {ts: times.map((t) => new Date(t).toISOString()), stations: {
    a: [[3, 5], [3, 5], [3, 5], [0, 8], [2, 6]],   // empty labels 1, 1, 1 (20 min old: 20 min look-ahead), -, -
  }};
  const alert = new Map([['a', {risk: {state: 'empty', pEmpty: 0.9, pFull: null}}]]);
  const rep = {times, frames: times.map(() => alert)};
  assert.deepEqual(trackRecord(rep, lat, {targets: {empty: {threshold: 0.5}}}).empty,
    {alerts: 2, hits: 2, events: 2, caught: 2}); // frame 2 (alerted, labelled 1) is too young to score
});
