# Neighbour features, What-if sandbox and Rebalance planner Implementation Plan

> **For agentic workers:** Execution method chosen by the user: inline in the main session (superpowers:executing-plans),
> no subagents. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add neighbour-station features to the model (with an ablation score), a What-if bar on the Live map and a
Rebalance tab that plans one van run and shows alerts before and after.

**Architecture:** Neighbour lists are computed in training and shipped in `profiles.json`; Python `build_matrix` and
JS `features()` derive the same 4 features from them. What-if and Rebalance are pure JS modules over
`computeRiskMap` with thin DOM glue in `app.js` / new mount modules, reusing the replay's `paint(frame)`.

**Tech Stack:** Python 3 (pandas, scikit-learn, pytest), plain ES modules (`node --test`), Leaflet.

**Spec:** `docs/superpowers/specs/2026-11-29-spatial-whatif-rebalance-design.md`

## Global Constraints

- `NB_K = 3`, `NB_RADIUS_M = 500`; FEATURES grows 16 → 20 by appending `nb_fill, nb_empty, nb_full, nb_d10` in that order.
- No neighbour with data: `nb_fill` = own `fill`, `nb_empty = nb_full = nb_d10 = 0`.
- An old 16-feature `model.json` must still give "no prediction" (existing `predict` length guard), never throw.
- Copy never says "will", "safe" or "likely"; What-if says "what the model would say, not a forecast"; Rebalance says
  the result is the model's opinion of the moved counts.
- Rebalance: receivers need `max(1, round(cap * 0.4) - bikes)`; donor surplus `bikes - round(cap * 0.6)`; donor
  without alert needs `pEmpty < threshold / 2` and fill > 0.7; at most 12 stops; van capacity 10 / 20 / 30, default 20.
- What-if ranges: offset 0–24 h step 1; rain 0–5 mm/h step 0.5; temperature −10–35 °C step 1.
- Commits under the user's name only, no co-author line. Branch `depth-features`; merge to `main` only when asked.
- Tests: `OMP_NUM_THREADS=1 .venv/bin/python -m pytest -q -W error` and `node --test 'web/*.test.js'`.

## Review Focus

- Station with no neighbours within 500 m (outskirts, dockless outliers) → fallback values, no NaN (Task 1 test).
- Neighbour missing at that snapshot (dropped row / `null` in `latest`) → excluded from the means, Python and JS
  agree (Task 1 and Task 3 tests).
- What-if at offset 0 with the live weather equals the live map exactly (Task 5 test).
- Rebalance with no receivers or no donors → empty plan and an explanatory message, not a crash (Task 7 test).
- Budapest (no docks, no "fills up") → Rebalance still works from fill and `pEmpty` alone (Task 7 test with
  dockless stations).

---

### Task 1: Neighbour lists and features in Python

**Files:** Modify `model/features.py`; Test `model/test_features.py`

**Interfaces:**
- Produces: `features.neighbors(stations_df) -> dict[(network, station_id), list[str]]`; `build_profiles` adds
  `"nb": [ids]` to every station profile; `features.neighbor_features(df, profiles) -> DataFrame` with columns
  `nb_fill, nb_empty, nb_full, nb_d10` aligned to `df.index` (needs `d10` in `df`); `build_matrix` output has 20
  columns.

- [ ] **Step 1: Write failing tests**
  - `test_neighbors_nearest_within_radius_ties_by_id`: 5 stations of one network, one 600 m away → excluded; 4 left
    at distances 100, 200, 200, 300 m → `neighbors()[("n","a")] == ["b","c","d"]` (c before d by id); other network
    never mixed.
  - `test_neighbor_features_same_ts_and_fallback`: station `a` with neighbours `b` (cap 10, bikes 0, docked, slots 10)
    and `c` (cap 10, bikes 10, slots 0, docked) at ts0; `c` missing at ts1 → at ts0 `nb_fill == 0.5`,
    `nb_empty == 0.5`, `nb_full == 0.5`; at ts1 `nb_fill == 0.0`, `nb_empty == 1.0`; a station with `nb == []` →
    `nb_fill == own fill`, others 0.
  - Update `test_matrix_keeps_only_transition_rows_and_feature_order` to expect the 20-column `FEATURES`.
- [ ] **Step 2:** `OMP_NUM_THREADS=1 .venv/bin/python -m pytest -q model/test_features.py` → new tests FAIL.
- [ ] **Step 3: Implement.** Haversine on lat/lon per network (O(n²) per network is fine: ≤ 701 stations);
  `neighbor_features` explodes `profiles[net][sid]["nb"]` into (row, nb_id) pairs and merges on
  `(network, station_id, ts)` with the neighbour's `bikes, slots, d10`, cap/dock from `profiles[net].get(nb)`;
  `build_matrix` calls it on the frame it receives, before the eligibility filter. Stations unknown to profiles
  have no neighbours.
- [ ] **Step 4:** full pytest → PASS.
- [ ] **Step 5:** Commit `feat(model): neighbour-station features`.

### Task 2: Ablation score and retrain decision

**Files:** Modify `model/train.py`; Test `model/test_train.py`

**Interfaces:**
- Produces: every `metrics[scope][target]` gains `pr_auc_local` (LR fitted on the first 16 features only), `None`
  where `pr_auc` is `None`.

- [ ] **Step 1: Failing test** `test_metrics_include_local_only_ablation`: after `run()` on synthetic data,
  `metrics["all"]["empty"]["pr_auc_local"]` is a float in (0, 1].
- [ ] **Step 2:** run → FAIL (KeyError).
- [ ] **Step 3: Implement** in `_metrics(..., p_local=None)`; fit `make_pipeline(StandardScaler(),
  LogisticRegression(max_iter=1000))` on `X_tr[FEATURES[:16]]`.
- [ ] **Step 4:** pytest PASS; then `.venv/bin/python -m model.train data <scratch>` and compare `pr_auc` vs
  `pr_auc_local` (and vs the pre-change baseline: empty 0.1126, full 0.1685). Decision rule from the spec: deploy if
  not worse on both targets overall; else revert Tasks 1–2 and record the result in the README.
- [ ] **Step 5:** Commit `feat(model): report PR-AUC without neighbour features`.

### Task 3: Neighbour features in the browser (parity)

**Files:** Modify `web/predict.js`, `web/app-logic.js`, `web/backtest.js`, `web/intro.js` (only if it bypasses
`computeRiskMap`), `web/explain.js`, `model/make_js_fixture.py`, `web/predict.test.js`, `web/app-logic.test.js`,
`web/explain.test.js`; regenerate `web/predict.fixture.json`.

**Interfaces:**
- Consumes: profile `nb` (Task 1).
- Produces: `features(input)` reads `input.neighbors: Array<{bikes, slots, profile, history}>` (missing → fallback);
  `computeRiskMap(...)` and `replay(...)` build `neighbors` from `profile.nb` against the same station set / frame;
  explain group `nb`.

- [ ] **Step 1: Failing tests**
  - fixture cases carry `neighbors`; `features match build_matrix on every synthetic case` now compares 20 values.
  - `features: no neighbours falls back to own fill` (x[16] === x[3], x[17..19] === 0).
  - `computeRiskMap passes neighbours present in the station list only` (a neighbour id not in `stations` is skipped).
  - explain: a case where `nb_empty` dominates yields "Nearby stations are running low".
- [ ] **Step 2:** `node --test 'web/*.test.js'` → FAIL.
- [ ] **Step 3: Implement**; `make_js_fixture._cases` adds each case's neighbours' raw inputs (bikes, slots, 45-min
  history) using the exported profiles; run `.venv/bin/python -m model.make_js_fixture`.
- [ ] **Step 4:** both suites PASS.
- [ ] **Step 5:** Retrain into `web/` (`.venv/bin/python -m model.train data web`), screenshot a station with
  "Why?", commit `feat(web): neighbour features in the browser, retrained model`.

### Task 4: Model view and README for the ablation

**Files:** Modify `web/model-view.js`, `web/style.css`, `README.md`.

- [ ] **Step 1:** City table gets a "Without neighbours" column (`pr_auc_local`); hero card adds a line
  "Neighbour stations add +0.0x PR-AUC" (sign shown honestly, hidden when `pr_auc_local` is missing).
- [ ] **Step 2:** README: features list (20), "Neighbour features" subsection with the with/without table per city.
- [ ] **Step 3:** Screenshot the Model view; commit `feat(web): show the neighbour ablation on the Model view`.

### Task 5: What-if logic

**Files:** Create `web/whatif-logic.js`, `web/whatif-logic.test.js`.

**Interfaces:**
- Produces: `scenario(stations, netProfiles, latest, model, {offsetH, weather}, now, threshold) -> Map` (same shape
  as `computeRiskMap`); `alertDelta(stations, liveRisks, scenarioRisks) -> {before, after, empty, full}` where
  `before/after` are alert counts and `empty/full` the signed changes; `offsetLabel(offsetH, now) -> string`
  ("Now" or "+3 h · Sun 17:00", Budapest time).

- [ ] **Step 1: Failing tests:** offset 0 with the live weather equals `computeRiskMap` for every station; offset 5
  uses no history (`d10 = d30 = 0`, so a station whose live risk came from a big recent drop gets a lower pEmpty);
  `alertDelta` counts; `offsetLabel(0) === 'Now'` and a DST-safe label.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5:** Commit `feat(web): What-if scenario logic`.

### Task 6: What-if bar

**Files:** Modify `web/index.html`, `web/style.css`, `web/app.js`; Create `web/whatif.js` (mount, like `replay.js`).

**Interfaces:** `mountWhatIf(root, {getState, paint, onOpen}) -> {close, refresh}`; opening it closes the replay and
vice versa.

- [ ] **Step 1:** Button "What if…" in `.map-foot`; bar with the three sliders, labels, Reset, close (Esc), the delta
  line and the caveat. Recompute on `input` events and after each live refresh.
- [ ] **Step 2:** Screenshots desktop + phone (bar open, rain 3 mm/h, +14 h); check reduced motion and keyboard.
- [ ] **Step 3:** Commit `feat(web): What-if bar on the Live map`.

### Task 7: Rebalance logic

**Files:** Create `web/rebalance-logic.js`, `web/rebalance-logic.test.js`.

**Interfaces:**
- Produces: `planRun(stations, risks, netProfiles, model, {capacity, maxStops = 12}) -> {stops: [{station, action:
  'pick'|'drop', n}], km, reason}` (`reason` set when the plan is empty: `'no-alerts'` or `'no-donors'`);
  `applyPlan(stations, stops, netProfiles) -> stations'` (new array, counts moved; slots ∓ only for docked).

- [ ] **Step 1: Failing tests:** two donors, two receivers on a line → expected stop order and amounts; van load
  never exceeds capacity or goes negative; total picked == total dropped; no receivers → `reason: 'no-alerts'`;
  no donor surplus → `'no-donors'`; dockless stations (Budapest-like profiles, `dock: false`) plan from fill only;
  12-stop cap; `applyPlan` conserves the city's total bikes.
- [ ] **Step 2–4:** fail → implement (algorithm in the spec, ties by station id) → pass.
- [ ] **Step 5:** Commit `feat(web): Rebalance planner logic`.

### Task 8: Rebalance tab

**Files:** Modify `web/index.html`, `web/style.css`, `web/app.js`; Create `web/rebalance.js`.

**Interfaces:** `mountRebalance(root, {map, getState, onSelect}) -> {refresh, reset, show(active)}`; uses
`computeRiskMap` on `applyPlan(...)` with the same `latest` to count alerts after.

- [ ] **Step 1:** Third tab "Rebalance" (roving tabindex includes it); capacity seg; before → after; stop list
  (click selects the station); caveat; map layer with numbered pins (pick = blue-rim, drop = orange-rim) and dashed
  straight legs, shown only while the tab is active; fit clear of the panel.
- [ ] **Step 2:** Screenshots in Ljubljana and Budapest, desktop + phone.
- [ ] **Step 3:** Commit `feat(web): Rebalance tab with a van run on the map`.

### Task 9: Docs, screenshots, merge

- [ ] README: "What if…" and "Rebalance" sections under How to use it, repository layout rows, new screenshots
  (`whatif.png`, `rebalance.png`), refreshed `model.png`.
- [ ] Full test suites; commit `docs: neighbour features, What-if and Rebalance`; ask the user before merging.
