# Showcase Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the static site striking on first sight and add a trip planner, a live track record, per-station
explanations, a 3-hour replay and a phone layout, all driven by the existing in-browser model.

**Architecture:** Plain ES modules on GitHub Pages, no build step. Pure logic lives in small modules with
`node --test` tests (`app-logic.js`, `trip-logic.js`, `geo.js`, `explain.js`, `backtest.js`); DOM code
(`app.js`, `intro.js`, `trip.js`, `replay.js`, `model-view.js`) stays thin. The model is reused unchanged through
`predict.js`.

**Tech Stack:** Vanilla JS (ES2022 modules), Leaflet 1.9.4 from unpkg, CARTO `dark_all` tiles, Nominatim
search, FOSSGIS OSRM `routed-bike`, Node 24 test runner, Python 3.12 for the label fixture.

**Spec:** `docs/superpowers/specs/2026-11-28-showcase-features-design.md`

## Global Constraints

- No backend, no keyed or paid service, no build step, no framework, no new npm or pip dependency.
- No change to the model, `predict.js` maths or the training pipeline (except the fixture generator in Task 9).
- UI copy stays English. Nothing says a station "will" run empty; alerts are "may", risk labels are "low",
  "watch", "high". No percentages in the trip view.
- Every animation is off under `prefers-reduced-motion: reduce` (reuse the `REDUCED` pattern in `app.js`).
- Text keeps WCAG AA contrast on the dark surfaces (4.5:1 body text, 3:1 large text and UI marks).
- Every third-party call has a fallback; a failure never blanks the map.
- Existing behaviour stays: three views, hash routing, station picker and risk list keyboard access, `?demo=1`.
- Commits: author is the user only. Never add a `Co-Authored-By` line or any mention of Claude.
- Run before every commit: `node --test 'web/*.test.js'` (all pass) and, when Python changed,
  `OMP_NUM_THREADS=1 .venv/bin/python -m pytest -q -W error` (all pass).
- Local preview: `python3 -m http.server -d web 8765`, open `http://localhost:8765/`.

## Review Focus

1. **No station near A or B** (a park, the outskirts, a typo in the search): the trip panel says so plainly and
   still shows whichever part it could plan; it never shows an empty card or throws. Test in Task 5.
2. **A station in `latest/` with `null` entries or missing from the live list**: replay, labels and track record
   skip it for those snapshots instead of producing NaN or crashing. Tests in Task 9.
3. **Geolocation denied or unavailable** (desktop, http, user says no): "Use my location" shows a short message
   and the rest of the planner keeps working. Covered by the error branch in Task 7.
4. **Nominatim or OSRM down or slow**: search says "No place found", the ride falls back to the straight-line
   estimate labelled "estimate". Tests in Task 6 (`parseOsrm` / `parsePlaces` on error bodies).
5. **Switching city while the trip planner or replay is open**: both reset for the new city; no route, A/B
   marker or replay frame from the old city remains. Covered by the reset steps in Tasks 7 and 11.

---

### Task 1: Shared risk computation and headline numbers

**Files:**
- Modify: `web/app-logic.js`, `web/app.js` (`computeRisks`)
- Test: `web/app-logic.test.js`

**Interfaces:**
- Produces:
  - `computeRiskMap(stations, netProfiles, latest, weather, model, now: Date, threshold: number) →
    Map<id, {risk, history}>` — the body of today's `computeRisks()` moved here unchanged (including the
    try/catch that degrades to `UNKNOWN`); `history` is the `all` series from `historyFromLatest`.
  - `countAlerts(riskMap, stations) → number` — stations whose `markerState` is `'empty'` or `'full'`.
  - `baselineRatios(model) → {empty: number|null, full: number|null}` — `metrics.all[t].pr_auc /
    metrics.all[t].pr_auc_baseline`, rounded to 1 decimal; `null` when the target is untrained or a value is
    missing or the baseline is 0.
  - `UNKNOWN` exported from `app-logic.js` (`app.js` imports it instead of defining it).

- [ ] **Step 1: Write the failing tests** in `web/app-logic.test.js`:
  - `computeRiskMap` on `synth.model` / `synth.profiles.n1` with two stations (one with 0 bikes) returns a Map of
    size 2, the empty one with `risk.state === 'off'`; with `model = null` every risk is `UNKNOWN`.
  - `countAlerts` with risks `{a: empty, b: ok, c: full, d: off}` returns 2.
  - `baselineRatios({targets: {empty: {}, full: null}, metrics: {all: {empty: {pr_auc: 0.127, pr_auc_baseline:
    0.0212}, full: {pr_auc: 0.19, pr_auc_baseline: 0.017}}}})` deep-equals `{empty: 6, full: null}`; a baseline of
    0 gives `null`.
- [ ] **Step 2:** Run `node --test web/app-logic.test.js`; expect FAIL (`computeRiskMap` is not exported).
- [ ] **Step 3:** Implement the three functions; replace `computeRisks()` in `app.js` with
  `state.risks = computeRiskMap(state.stations, state.profiles?.[state.network], state.latest, state.weather,
  state.model, new Date(), RISK_THRESHOLD)`.
- [ ] **Step 4:** Run all JS tests; expect PASS. Load the local preview: the map still colours stations.
- [ ] **Step 5:** Commit `refactor: share the per-station risk computation`.

### Task 2: Dark theme and glowing markers

**Files:**
- Modify: `web/style.css`, `web/app.js` (tiles, marker style, alert pulse), `web/flows.js` (tiles, colours),
  `web/model-view.js` (chart colours if hard-coded)

**Interfaces:**
- Produces: CSS custom properties used by later tasks: `--bg`, `--surface` (glass panel background),
  `--surface-line`, `--ink`, `--muted`, `--accent`, `--ok`, `--empty`, `--full`, `--off`. Class `.glass` for any
  floating panel (legend, intro card, replay bar, trip card).

- [ ] **Step 1:** Switch both maps to CARTO dark tiles:
  `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png`, `subdomains: 'abcd'`, attribution
  `&copy; OpenStreetMap contributors &copy; CARTO` plus today's CityBikes and Open-Meteo credits. Remove the
  `saturate/brightness` tile filter.
- [ ] **Step 2:** Rework `:root` and all surfaces in `style.css` to a dark palette (page near `#0B0F14`, glass
  surfaces `rgba(17, 22, 29, .78)` with `backdrop-filter: blur(12px)`), brighten the four state colours for
  the dark map, and keep AA contrast for `--muted` text. Same palette for Flows and Model views.
- [ ] **Step 3:** Markers: same canvas `circleMarker`s, but `color` = the state colour at `opacity .35` and
  `weight 4` (a soft glow ring) instead of the white outline. Stations in state `empty` or `full` also get an
  `L.marker` with a `divIcon` `<span class="pulse empty|full">` (non-interactive, `keyboard: false`) whose CSS
  animation is a ring growing and fading over 2 s; under reduced motion the ring is static. Keep these pulse
  markers in their own `layerGroup`, rebuilt in `renderMarkers()`.
- [ ] **Step 4:** Header: add a small `<span class="live-dot">` before the status text; it flashes once
  (CSS class toggled in `renderStatus` when `state.updated` changes), static under reduced motion.
- [ ] **Step 5:** Run all JS tests; expect PASS. Check in the browser (Live map, Flows, Model, `?demo=1`): text is
  readable, alert stations pulse, keyboard focus ring is visible on dark.
- [ ] **Step 6:** Commit `feat: dark theme with glowing station markers`.

### Task 3: Intro overlay

**Files:**
- Create: `web/intro.js`
- Modify: `web/index.html` (overlay container `<div id="intro" class="intro" hidden>`), `web/style.css`,
  `web/app.js` (mount), `web/app-logic.js` (copy helper)
- Test: `web/app-logic.test.js`

**Interfaces:**
- Consumes: `computeRiskMap`, `countAlerts`, `baselineRatios` (Task 1); `NETWORKS`, `stationsFrom`.
- Produces: `mountIntro(root: HTMLElement, {model, profiles, onPick: (networkId) => void})` in `intro.js`;
  `ratioText({empty, full}) → string|null` in `app-logic.js`.

- [ ] **Step 1: Write the failing test**: `ratioText({empty: 6, full: 11.2})` equals
  `'6× better than the baseline at spotting stations that run empty · 11.2× for filling up'`;
  `ratioText({empty: 6, full: null})` equals `'6× better than the baseline at spotting stations that run empty'`;
  `ratioText({empty: null, full: null})` is `null`.
- [ ] **Step 2:** Run it; expect FAIL.
- [ ] **Step 3:** Implement `ratioText`, then `intro.js`:
  - shown when `sessionStorage.getItem('intro-seen')` is not set; sets it
    when closed;
  - content: title, one line ("Live bike-share map that predicts which stations may run empty or fill up in the
    next 30 minutes"), three counters (stations online in the four cities, stations with an alert now,
    `ratioText`), four city buttons, a "Show me the map" button; `role="dialog"`, `aria-modal="true"`,
    labelled by the title, focus moves to the primary button, Esc and both buttons close it and return focus
    to the map;
  - counters fetch the four CityBikes networks and four `latest/` files in parallel, compute alerts with
    `computeRiskMap` (weather `null`, so the model's mean weather is used), and count up over 1.2 s
    (`requestAnimationFrame`; instant under reduced motion). Until a number is known it shows `—`; a network that
    fails is left out of both counts.
  - the live map behind it gets `class="blurred"` while it is open.
- [ ] **Step 4:** Run all JS tests; expect PASS. Browser: first visit shows the intro, reload in the same tab does
  not, a city button opens that city.
- [ ] **Step 5:** Commit `feat: intro overlay with live counters`.

### Task 4: Phone layout

**Files:**
- Modify: `web/index.html`, `web/style.css`, `web/app.js`

**Interfaces:**
- Produces: `#sheet-toggle` button inside `.panel` (`aria-expanded`), and `#city-select` / `#view-select`
  selects in the header. Later tasks put their panel content inside `.panel` and their bars above the sheet
  using `--sheet-h` (CSS variable set to the sheet's collapsed height).

- [ ] **Step 1:** Under `@media (max-width: 760px)`: header shows `#city-select` and `#view-select` (hidden on
  desktop) instead of the button groups; `.panel` becomes a bottom sheet (fixed, full width, rounded top,
  `max-height: 60vh`, scrollable), collapsed by default to a 64 px handle row that shows the selected station's
  name or the hint; `#sheet-toggle` expands and collapses it; selecting a station expands it.
- [ ] **Step 2:** The selects change `location.hash` exactly like the buttons; `route()` keeps their values in
  sync.
- [ ] **Step 3:** Browser at 390×844 (device toolbar): map usable, sheet opens and closes, Flows and Model
  views scroll, no horizontal page scroll.
- [ ] **Step 4:** Run all JS tests; expect PASS. Commit `feat: phone layout with a bottom sheet`.

### Task 5: Trip planning logic

**Files:**
- Create: `web/trip-logic.js`
- Test: `web/trip-logic.test.js`

**Interfaces:**
- Consumes: `stationRisk` results as `{pEmpty, pFull}`; profiles (`dock`, hourly `full` rates).
- Produces (all pure):
  - constants `WALK_KMH = 5`, `BIKE_KMH = 15`, `DETOUR = 1.3`, `MAX_WALK_M = 800`, `HORIZON_MIN = 30`,
    `PENALTY = {low: 0, watch: 3, high: 8, unjudged: 0}` (minutes).
  - `distanceM(a: {lat, lon}, b: {lat, lon}) → number` (haversine, Earth radius 6371 km).
  - `walkMinutes(m) → number` = `m * DETOUR / 1000 / WALK_KMH * 60`.
  - `estimateRide(a, b) → {minutes, km, estimate: true}` (straight line × `DETOUR` at `BIKE_KMH`).
  - `riskLabel(p, threshold) → 'low'|'watch'|'high'|null` (`null` for `p == null`; `< threshold / 2` low,
    `< threshold` watch, else high).
  - `pickups(point, stations, risks, thresholdEmpty, n = 3) → [{station, walkMin, label}]` — stations with
    `bikes ≥ 1` and walking distance (`distanceM × DETOUR`) ≤ `MAX_WALK_M`, label from `risks.get(id).risk.pEmpty`
    (`null` label scores as `watch`), sorted by `walkMin + PENALTY[label]`, then by walk.
  - `dropoffs(point, stations, risks, profiles, thresholdFull, fullValidated: boolean, minutesAhead, now: Date,
    n = 3) → [{station, walkMin, label, basis: 'model'|'usual'|'none'}]` — docked stations (profile `dock`) need
    `slots ≥ 1`. If `!fullValidated` or the station has no docks: label `'unjudged'`, basis `'none'`. Else if
    `minutesAhead ≤ HORIZON_MIN`: label from `pFull`, basis `'model'`. Else: label from the profile's `full`
    rate at the local hour of `now + minutesAhead`, basis `'usual'`. Same sort as `pickups`.
  - `fullValidated(model, networkId) → boolean` — `model.metrics[networkId].full.pr_auc` is a finite number.

- [ ] **Step 1: Write the failing tests** in `web/trip-logic.test.js`:
  - `distanceM` Budapest Deák tér (47.4979, 19.0540) to Oktogon (47.5056, 19.0631) is within 1080–1120 m.
  - `riskLabel(0.03, 0.08) === 'low'`, `riskLabel(0.05, 0.08) === 'watch'`, `riskLabel(0.08, 0.08) === 'high'`,
    `riskLabel(null, 0.08) === null`.
  - `pickups`: a `high` station 100 m away loses to a `low` one 250 m away (2 min extra walk); a station with 0
    bikes and one 900 m away are never returned; no station in range returns `[]`.
  - `dropoffs`: a docked station with `slots: 0` is skipped; with `fullValidated = false` every label is
    `'unjudged'`; with `minutesAhead = 40` the basis is `'usual'` and the label comes from the profile's hourly
    `full` rate (set it to 0.5 in the test profile → `'high'`).
  - `fullValidated({metrics: {'mol-bubi': {full: {pr_auc: null}}}}, 'mol-bubi') === false`.
- [ ] **Step 2:** Run `node --test web/trip-logic.test.js`; expect FAIL.
- [ ] **Step 3:** Implement `web/trip-logic.js`.
- [ ] **Step 4:** Run all JS tests; expect PASS.
- [ ] **Step 5:** Commit `feat: trip planning logic`.

### Task 6: Place search and cycling route

**Files:**
- Create: `web/geo.js`
- Test: `web/geo.test.js`

**Interfaces:**
- Produces:
  - `parsePlaces(json) → [{name, lat, lon}]` (Nominatim `jsonv2` array; `display_name`, numeric `lat`/`lon`;
    anything not an array → `[]`).
  - `parseOsrm(json) → {coords: [[lat, lon]], minutes, km, estimate: false} | null` (`code !== 'Ok'` or no route →
    `null`; OSRM coordinates are `[lon, lat]` and must be swapped).
  - `searchPlace(query, city: {lat, lon}) → Promise<[{name, lat, lon}]>` — `https://nominatim.openstreetmap.org/
    search?format=jsonv2&limit=5&q=…&viewbox=<city ± 0.15°>&bounded=1`; errors → `[]`.
  - `bikeRoute(a, b) → Promise<route|null>` — `https://routing.openstreetmap.de/routed-bike/route/v1/driving/
    {lon},{lat};{lon},{lat}?overview=full&geometries=geojson`, 6 s timeout via `AbortController`; errors → `null`.
  - No request is sent on every keystroke: `searchPlace` is called on submit only.

- [ ] **Step 1: Write the failing tests**: `parsePlaces([{display_name: 'Oktogon, Budapest', lat: '47.5056',
  lon: '19.0631'}])` deep-equals `[{name: 'Oktogon, Budapest', lat: 47.5056, lon: 19.0631}]`;
  `parsePlaces({error: 'x'})` is `[]`; `parseOsrm({code: 'Ok', routes: [{duration: 600, distance: 2500, geometry:
  {coordinates: [[19.05, 47.49], [19.06, 47.5]]}}]})` gives `minutes 10`, `km 2.5`, `coords[0]` `[47.49, 19.05]`;
  `parseOsrm({code: 'NoRoute'})` is `null`.
- [ ] **Step 2:** Run it; expect FAIL.
- [ ] **Step 3:** Implement `web/geo.js`.
- [ ] **Step 4:** Run all JS tests; expect PASS. Commit `feat: place search and cycling route helpers`.

### Task 7: Trip planner panel and "near me"

**Files:**
- Create: `web/trip.js`
- Modify: `web/index.html` (panel tabs), `web/style.css`, `web/app.js`

**Interfaces:**
- Consumes: Task 5 and Task 6 functions; `state` and `map` from `app.js`.
- Produces: `mountTrip(root: HTMLElement, {map, getState: () => state, onSelect: (id) => void})` returning
  `{reset(): void, refresh(): void}`; `app.js` calls `reset()` on city switch and `refresh()` after each live
  render.

- [ ] **Step 1:** Panel gets a tab list "Station" / "Trip" (`role="tablist"`, arrow-key navigation); Station is
  today's content.
- [ ] **Step 2:** Trip tab: "From" and "To" each have a search form (input + submit), a pin button ("pick on
  map": the next map click sets the point; Esc cancels) and a result list for search hits; "From" has "Use my
  location" (`navigator.geolocation.getCurrentPosition`, 10 s timeout; on error show "Location not available"
  and keep the rest working); a swap button. A and B are shown as labelled markers.
- [ ] **Step 3:** With A set: show `pickups` (best + up to 2 alternatives: name, walk minutes, bikes now, risk
  label chip). That alone is "near me". With A and B set: also call `bikeRoute(pickup, best drop-off station)`
  (fallback `estimateRide`, labelled "estimate"), draw the route as a glowing polyline, show ride minutes and
  km, and `dropoffs` with `minutesAhead = pickup walkMin + ride minutes`. Copy per basis: `'usual'` → "Arrival
  is beyond the 30-minute prediction window; this is the station's usual rate at that hour"; `'none'` → "The
  model has no validated free-dock data for this city" (or "this station has no docks"). Empty candidate list →
  "No station with a bike within 800 m" / "No station with a free dock within 800 m".
- [ ] **Step 4:** Clicking a candidate selects that station (Station tab data, halo). `reset()` clears A, B,
  route and markers. `refresh()` recomputes candidates from the new live risks without new route requests
  unless the chosen stations changed.
- [ ] **Step 5:** Browser: plan Oktogon → Gellért tér in Budapest, Westbahnhof → Stephansplatz in Wien; deny
  location permission once; switch city with a route open (Review Focus 5).
- [ ] **Step 6:** Run all JS tests; expect PASS. Commit `feat: trip planner with near-me`.

### Task 8: Why this risk

**Files:**
- Create: `web/explain.js`
- Modify: `web/app.js` (`renderStation`), `web/index.html` (a `#st-why` list in the "Next 30 minutes" box),
  `web/style.css`
- Test: `web/explain.test.js`

**Interfaces:**
- Consumes: `features()` from `predict.js`, model target `{mean, std, coef, threshold}`, `model.features` names.
- Produces: `contributions(target, x) → number[]` (`coef[i] * (x[i] - mean[i]) / std[i]`);
  `reasons(target, targetName, names, x, n = 3) → [{feature, text}]` — if the probability is at or above
  `threshold / 2`, the `n` largest positive contributions with "raises risk" wording, else the `n` most
  negative with "keeps it safe" wording; contributions under 0.1 in size are dropped; features with no phrase are
  skipped. Wording is a fixed map keyed by feature name and target, with the current value filled in where it
  helps (for `empty`: `bikes`/`stock` up → "Only {bikes} bikes left for how busy it is", down → "Plenty of bikes
  for how busy it is"; `base` up → "Often runs empty at this hour"; `d30` up → "Lost bikes in the last 30
  minutes"; `drift` up → "Bikes usually leave at this hour"; weather and time features → "Weather" / "Time of
  day"; `full` mirrors these for docks).

- [ ] **Step 1: Write the failing tests**: with a hand-made target of 3 features (`names = ['bikes', 'base',
  'temp']`, `coef = [-2, 1, 0.05]`, means 0, stds 1, threshold 0.1, intercept chosen so p ≥ 0.05) and
  `x = [-1, 0.5, 0.1]`, `reasons` returns `bikes` first, then `base`, and drops `temp` (contribution 0.005);
  `contributions` equals `[2, 0.5, 0.005]`; with an intercept making p < 0.05 the texts are the "keeps it safe"
  variants.
- [ ] **Step 2:** Run it; expect FAIL.
- [ ] **Step 3:** Implement `explain.js`; in `renderStation` show "Why?" with the reasons for the target that
  sets the marker state (empty if both are low), hidden when there is no prediction.
- [ ] **Step 4:** Run all JS tests; expect PASS. Browser: an orange station lists reasons that match its
  numbers. Commit `feat: explain each station's risk`.

### Task 9: Replay and labels in the browser

**Files:**
- Create: `web/backtest.js`
- Modify: `model/make_js_fixture.py` (adds `labels`), `model/test_make_js_fixture.py`,
  `web/predict.fixture.json` (regenerated)
- Test: `web/backtest.test.js`

**Interfaces:**
- Consumes: `riskInput`, `stationRisk`, `UNKNOWN`.
- Produces:
  - `snapshotTimes(latest) → number[]` — `latest.ts` parsed and floored to the minute (Python takes the time
    from the `HHMM` file name, so it has no seconds).
  - `labelsFor(times, series) → {empty: (0|1|null)[], full: (0|1|null)[]}` — the exact `add_labels` rule:
    for snapshot i with a value, the window is the snapshots j with `times[i] < times[j] ≤ times[i] + 30 min`
    and `series[j] != null`; fewer than 2 → `null`; `empty` 1 if any `bikes === 0`; `full` `null` if any `slots`
    in the window is `null`, else 1 if any `slots === 0`. A `null` entry at i gives `null` labels.
  - `replay(latest, stations, netProfiles, model, weather, threshold) → {times, frames: Map<id, {risk, bikes,
    slots}>[]}` — frame k uses snapshot k's `[bikes, slots]` and the station's earlier snapshots within 45 min
    as history, `now = new Date(times[k])`; a station missing from `stations` or `null` at k is absent from the
    frame.
  - `trackRecord(replayResult, latest, model) → {empty: {alerts, hits, events, caught} | null, full: … | null}`
    — per target over all station-snapshots with a label and an eligible risk (`pEmpty`/`pFull` not null):
    `alerts` = p ≥ that target's threshold, `hits` = alerts with label 1, `events` = label 1, `caught` = events
    that were alerts. `null` for an untrained target or zero labelled rows.

- [ ] **Step 1:** Extend `make_js_fixture.build()` with key `labels`: from the synthetic snapshots take the first
  40 snapshot times of `n1`, drop the rows of station `n1-s0` at snapshots 5 and 6 and the slots of `n1-s1` at
  snapshot 10 (set to NaN), write them as a `latest`-shaped object (`ts` ISO strings, `stations` id → `[bikes,
  slots]` or `null`), and the `empty_30` / `full_30` values `add_labels` gives for that frame (NaN → `null`).
  Update `test_make_js_fixture.py` to expect the `labels` key and compare it exactly.
- [ ] **Step 2:** Run `.venv/bin/python -m model.make_js_fixture`; run the Python tests; expect PASS.
- [ ] **Step 3: Write the failing tests** in `web/backtest.test.js`: `labelsFor` on `synth.labels` equals the
  Python labels for every station; `snapshotTimes({ts: ['2026-11-28T12:00:51Z']})[0]` equals
  `Date.parse('2026-11-28T12:00:00Z')`; `replay` with a station missing from `stations` leaves it out of every
  frame; `trackRecord` on a two-station hand-made replay gives the expected `{alerts, hits, events, caught}`.
- [ ] **Step 4:** Run `node --test web/backtest.test.js`; expect FAIL.
- [ ] **Step 5:** Implement `web/backtest.js`.
- [ ] **Step 6:** Run all JS and Python tests; expect PASS. Commit `feat: replay the model over the last 3 hours`.

### Task 10: "Did it come true?"

**Files:**
- Modify: `web/app.js` (compute `state.replay` and `state.track` after each live load), `web/model-view.js`,
  `web/index.html` (strip in the map panel), `web/app-logic.js` (copy helper), `web/style.css`
- Test: `web/app-logic.test.js`

**Interfaces:**
- Consumes: `replay`, `trackRecord` (Task 9); test-set `metrics.all[t].precision` / `recall`.
- Produces: `trackText(rec, targetName) → string` in `app-logic.js`.

- [ ] **Step 1: Write the failing test**: `trackText({alerts: 21, hits: 4, events: 9, caught: 5}, 'empty')`
  equals `'4 of 21 alerts came true · 5 of 9 stations that ran empty had an alert'`; `alerts: 0` gives
  `'No alerts in the last 3 hours · 0 of 9 stations that ran empty had an alert'`; `null` gives
  `'Not enough recent snapshots yet'`. For `'full'` the wording is "filled up".
- [ ] **Step 2:** Run it; expect FAIL.
- [ ] **Step 3:** Implement `trackText`; Model view: a "Did it come true? · <city>, last 3 hours" card at the top,
  one row per trained target with `trackText` and, next to it, "test set: precision X, recall Y" from
  `model.json` (`fmtMetric`); map panel: one muted line with the empty target's `trackText` under the risk list.
- [ ] **Step 4:** Run all JS tests; expect PASS. Browser check on Budapest and Ljubljana. Commit
  `feat: live track record of the predictions`.

### Task 11: Time machine

**Files:**
- Create: `web/replay.js`
- Modify: `web/index.html` (button on the map), `web/style.css`, `web/app.js`

**Interfaces:**
- Consumes: `state.replay` (Task 10), `markerState`, the marker layer in `app.js`.
- Produces: `mountReplay(root, {getState, paint: (frame | null) => void})` returning `{close(): void}`; `app.js`
  passes a `paint` that recolours markers from a frame (or from live risks when `null`) and calls `close()` on
  city switch.

- [ ] **Step 1:** A "Replay last 3 hours" button on the map (hidden while `state.replay` has fewer than 2
  frames). It opens a `.glass` bottom bar (above the phone sheet via `--sheet-h`): play/pause, a range input over
  the frames, the frame's local time ("14:20"), and a close button.
- [ ] **Step 2:** Play advances one frame every 700 ms and stops at the last; under reduced motion it still steps
  but without marker transitions. While open, `loadLive` keeps fetching but does not repaint markers; closing
  repaints from live data.
- [ ] **Step 3:** Browser: replay Budapest from the oldest frame; stations change colour and alert rings appear;
  switching city closes the bar (Review Focus 5).
- [ ] **Step 4:** Run all JS tests; expect PASS. Commit `feat: replay the last 3 hours on the map`.

### Task 12: README

**Files:**
- Modify: `README.md`, `docs/screenshots/*` (new)

- [ ] **Step 1:** Add a "Features" part to "How to use it": intro, trip planner (incl. "near me" and the
  horizon rule), "Why?", "Did it come true?" (counting unit = station-snapshot per target, like the test set),
  replay, phone layout. Update the Live map colour wording for the dark theme and the third-party list
  (CARTO, Nominatim, FOSSGIS OSRM) in Limitations.
- [ ] **Step 2:** Replace the screenshots with real ones from the live site (map with alerts, trip planned, Model
  view with track record, a phone-size shot) and drop the "synthetic"/"before a model" captions.
- [ ] **Step 3:** Commit `docs: describe the showcase features`.
