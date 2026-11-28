import test, {mock} from 'node:test';
import assert from 'node:assert/strict';
import {parsePlaces, parseOsrm, searchPlace, bikeRoute} from './geo.js';

const OSRM = {code: 'Ok', routes: [{duration: 600, distance: 2500, geometry: {coordinates: [[19.05, 47.49], [19.06, 47.5]]}}]};
const A = {lat: 47.5056, lon: 19.0631};
const B = {lat: 47.4840, lon: 19.0510};

// Swap globalThis.fetch for one test, restoring it afterwards.
async function withFetch(stub, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = (url, opts) => { calls.push({url: String(url), opts}); return stub(url, opts); };
  try { return await fn(calls); } finally { globalThis.fetch = real; }
}
const ok = (body) => async () => ({ok: true, json: async () => body});

test('parsePlaces maps Nominatim results to numeric lat/lon', () => {
  assert.deepEqual(parsePlaces([{display_name: 'Oktogon, Budapest', lat: '47.5056', lon: '19.0631'}]),
    [{name: 'Oktogon, Budapest', lat: 47.5056, lon: 19.0631}]);
});

test('parsePlaces returns [] for anything not an array', () => {
  assert.deepEqual(parsePlaces({error: 'x'}), []);
  assert.deepEqual(parsePlaces(null), []);
});

test('parseOsrm swaps coordinates and rounds minutes and km', () => {
  const r = parseOsrm(OSRM);
  assert.equal(r.minutes, 10);
  assert.equal(r.km, 2.5);
  assert.deepEqual(r.coords[0], [47.49, 19.05]);
  assert.equal(r.estimate, false);
  const odd = parseOsrm({code: 'Ok', routes: [{duration: 1029.8, distance: 3370.2, geometry: {coordinates: []}}]});
  assert.equal(odd.minutes, 17);
  assert.equal(odd.km, 3.4);
});

test('parseOsrm returns null without a route', () => {
  assert.equal(parseOsrm({code: 'NoRoute'}), null);
  assert.equal(parseOsrm({code: 'Ok', routes: []}), null);
  assert.equal(parseOsrm(null), null);
});

test('searchPlace queries Nominatim inside the city box', async () => {
  await withFetch(ok([{display_name: 'Oktogon, Budapest', lat: '47.5056', lon: '19.0631'}]), async (calls) => {
    const places = await searchPlace('Oktogon', {lat: 47.5, lon: 19.05});
    assert.deepEqual(places, [{name: 'Oktogon, Budapest', lat: 47.5056, lon: 19.0631}]);
    const u = new URL(calls[0].url);
    assert.equal(u.origin + u.pathname, 'https://nominatim.openstreetmap.org/search');
    const q = u.searchParams;
    assert.equal(q.get('format'), 'jsonv2');
    assert.equal(q.get('limit'), '5');
    assert.equal(q.get('q'), 'Oktogon');
    assert.equal(q.get('bounded'), '1');
    assert.equal(q.get('accept-language'), 'en');
    assert.deepEqual(q.get('viewbox').split(',').map(Number), [18.9, 47.65, 19.2, 47.35]);
    assert.equal(calls[0].opts.headers, undefined);
  });
});

test('searchPlace with a blank query sends no request', async () => {
  await withFetch(ok([]), async (calls) => {
    assert.deepEqual(await searchPlace('   ', A), []);
    assert.deepEqual(await searchPlace('', A), []);
    assert.equal(calls.length, 0);
  });
});

test('searchPlace returns [] on HTTP error or network failure', async () => {
  await withFetch(async () => ({ok: false, status: 500, json: async () => []}), async () => {
    assert.deepEqual(await searchPlace('x', A), []);
  });
  await withFetch(async () => { throw new TypeError('network'); }, async () => {
    assert.deepEqual(await searchPlace('x', A), []);
  });
});

test('bikeRoute asks OSRM for the full bike geometry', async () => {
  await withFetch(ok(OSRM), async (calls) => {
    const r = await bikeRoute(A, B);
    assert.equal(r.minutes, 10);
    assert.equal(calls[0].url,
      'https://routing.openstreetmap.de/routed-bike/route/v1/driving/19.0631,47.5056;19.051,47.484?overview=full&geometries=geojson');
    assert.equal(calls[0].opts.headers, undefined);
  });
});

test('bikeRoute returns null on HTTP error, network failure or no route', async () => {
  await withFetch(async () => ({ok: false, status: 429, json: async () => OSRM}), async () => {
    assert.equal(await bikeRoute(A, B), null);
  });
  await withFetch(async () => { throw new TypeError('network'); }, async () => {
    assert.equal(await bikeRoute(A, B), null);
  });
  await withFetch(ok({code: 'NoRoute'}), async () => {
    assert.equal(await bikeRoute(A, B), null);
  });
});

test('bikeRoute gives up after 6 s', async () => {
  mock.timers.enable({apis: ['setTimeout']});
  try {
    const hang = (url, {signal}) => new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    await withFetch(hang, async () => {
      const flush = () => new Promise((r) => setImmediate(r)); // setImmediate is not mocked
      let settled = false;
      const pending = bikeRoute(A, B).then((r) => { settled = true; return r; });
      mock.timers.tick(5999);
      await flush();
      assert.equal(settled, false);
      mock.timers.tick(1);
      await flush();
      assert.equal(settled, true);
      assert.equal(await pending, null);
    });
  } finally {
    mock.timers.reset();
  }
});
