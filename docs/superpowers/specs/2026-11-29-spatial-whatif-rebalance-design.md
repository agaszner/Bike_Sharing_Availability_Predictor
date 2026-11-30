# Neighbour features, What-if sandbox and Rebalance planner: design

Date: 2026-11-29. Deadline: the final training run on 2026-12-03. Approved in chat: all three, option (a) each,
built inline (no subagents).

> **Outcome (2026-11-29).** What-if and Rebalance were built as designed, with two changes: What-if at a future hour
> uses the usual 10/30-minute changes from the profile drift instead of zero, and Rebalance skips donors with fewer
> than 3 spare bikes and shifts the moved stations' history so the van does not look like a recent change.
> The neighbour features were measured but **not deployed**: they did not raise the test PR-AUC (0.1126 → 0.1127 for
> runs empty, 0.1685 → 0.1682 for fills up), so `FEATURES` stays at 16. The ablation is stored as `pr_auc_nb` (not
> `pr_auc_local`), the Model view's city table shows it as a "+ Neighbours" column, and the browser, `explain.js` and
> the parity fixture were not changed. Section 1 below is the original plan, kept for the record.

## Intent

After the UI refresh the site looks good; this round adds depth and a "wow" moment for the +1 grade. Three parts,
in this order because each builds on the model of the one before:

1. **Neighbour features.** The model sees only its own station. Riders who find a station empty go to the next one,
   so the state of nearby stations should help. Shown honestly: kept only with its measured effect, and the Model
   view shows the score without them next to the score with them.
2. **What-if sandbox.** Because the model runs in the browser, it can be re-run instantly under other conditions:
   another hour, rain, a different temperature. The map recolours at once and a line counts the change.
3. **Rebalance planner.** The model as a simulator for an operator: plan one van run that moves bikes from stations
   with too many to stations with an alert, then re-run the model on the moved counts and show alerts before and
   after.

## Goals

- Neighbour features in training, the browser and the parity tests; the Model view and README report PR-AUC with and
  without them, per city.
- What-if bar on the Live map: time offset, rain, temperature; live recolouring; alert count change; honest caveat.
- Rebalance tab in the map panel: van capacity, an ordered list of stops, the route on the map, alerts before and
  after.

## Non-goals

- No backend, no keys, no build step, no framework (as before).
- No new model type; the deployed model stays a logistic regression.
- No real vehicle routing (VRP solver) and no road routing for the van: legs are straight lines, marked as such.
- What-if does not forecast future bike counts; it keeps today's counts.

## Anti-goals

- Overstating: the What-if is "what the model would say", not a forecast; the Rebalance result is the model's
  opinion of the moved counts, not a promise. Both say so on screen.
- Breaking parity: Python and JavaScript features must stay equal (fixture test), and an old 16-feature
  `model.json` must still degrade to "no prediction" instead of crashing.
- Keeping a feature that does not help: if neighbour features lower the overall test PR-AUC for both targets, they
  are not deployed, and the README says what was tried.

## Constraints

- The browser has every station of the current city (CityBikes) and their last 3 hours (`latest/`), so neighbours'
  current counts and 10-minute changes are known live, in the replay and in the intro counters.
- Python snapshots of all stations share one `ts` per collector run, so a neighbour's value "at the same time" is a
  join on `(network, station_id, ts)`.
- Pure logic in tested modules (`node --test`, `pytest`); DOM code thin. Commits under the user's name only.

## Approaches (picked in chat)

**Neighbours.** (a) Precomputed list of up to 3 nearest stations within 500 m, stored in `profiles.json`, with four
features from their current state. (b) Aggregates over the Flows k-means zones. (c) Distance-weighted over all
stations. Picked (a): local, cheap in the browser, one source of truth for Python and JavaScript. (b) is too coarse
(a zone has up to ~20 stations), (c) is slow and hard to keep in parity.

**What-if.** (a) A floating bar on the Live map that recolours the existing markers. (b) A separate sandbox view.
Picked (a): it reuses the replay's `paint(frame)` and keeps the user on the map; (b) duplicates the map.

**Rebalance.** (a) Greedy pick-up/drop-off tour in the browser with the model re-run on the moved counts. (b) A VRP
solver in Python (stale, static plan). (c) A list of moves without a route. Picked (a): live, explainable, and the
before/after is the wow; (b) cannot run on the static site, (c) is not visual.

## Design

### 1. Neighbour features

- `features.neighbors(stations_df)`: for every station, the ids of up to `NB_K = 3` other stations of the same
  network within `NB_RADIUS_M = 500` m (haversine), nearest first, ties by id. `build_profiles` stores the list as
  `nb` in each station's profile (stations missing from `stations_df` get `[]`).
- Four features appended to `FEATURES` (16 → 20), computed at the row's `ts` over the neighbours that have a snapshot
  then:
  - `nb_fill`: mean of `clip(bikes / cap, 0, 1)`; cap from the neighbour's profile, else `max(1, bikes + slots)`.
  - `nb_empty`: share with `bikes == 0`.
  - `nb_full`: share that are docked (profile `dock`) with `slots == 0`.
  - `nb_d10`: mean of their `d10`.
  - No neighbour with data: `nb_fill` = the station's own `fill`, the others 0.
- Python: `build_matrix` computes them on the frame it is given (before the eligibility filter) by exploding the
  neighbour lists and merging on `(network, station_id, ts)`.
- JavaScript: `features()` takes `input.neighbors`, an array of `{bikes, slots, profile, history}`; `nb_d10` uses the
  same `lagDelta` rule as `d10`. `computeRiskMap`, `replay` and the intro pass each station's neighbours (from
  `profile.nb`, looked up in the same station list / frame).
- `explain.js`: a new group `nb` with phrases ("Nearby stations are running low" / "Nearby stations have plenty of
  bikes"; "Nearby docks are filling up" / "Nearby stations have free docks").
- Ablation: `train.py` also fits the logistic regression on the 16 local features and stores `pr_auc_local` next to
  `pr_auc` in every metrics entry. The Model view's city table gets a "Without neighbours" column; the hero card
  says how much the neighbours add overall.
- Parity: `make_js_fixture.py` writes each case's neighbours' raw inputs; `predict.test.js` passes them in.

### 2. What-if sandbox

- A **What if…** button next to **Replay last 3 hours**; it opens a floating bar (replay and What-if are mutually
  exclusive). Controls: time offset 0–24 h in 1 h steps (label "Now" or "+3 h · Sun 17:00"), rain 0–5 mm/h,
  temperature −10–35 °C (start: current weather, else the model's mean), Reset, close (Esc too).
- `whatif-logic.js` (pure): `scenario(stations, netProfiles, latest, model, {offsetH, weather}, now)` returns the risk
  map; offset 0 keeps the recent history (so "Now" with live weather equals the live map), any other offset uses no
  history (10/30-minute changes 0). `alertDelta(liveRisks, scenarioRisks, stations)` returns the counts per state.
- The markers show the scenario through the replay's `paint(frame)`; the panel stays live. The bar shows
  "Alerts 12 → 31 · may run empty +19 · may fill up −2" and the caveat "Bikes stay at today's counts; this is what
  the model would say, not a forecast."

### 3. Rebalance planner

- A third panel tab **Rebalance**. Controls: van capacity (10 / 20 / 30, default 20). Output: alerts before → after,
  stops in order ("1 · Pick up 6 at …", "2 · Drop 6 at …"), total straight-line distance, and the caveat.
- `rebalance-logic.js` (pure):
  - Receivers: stations with a "may run empty" alert; need `= max(1, round(cap * 0.4) - bikes)`.
  - Donors: stations with a "may fill up" alert, then stations with no alert, `pEmpty` below half its threshold and
    fill above 0.7; surplus `= bikes - round(cap * 0.6)` (> 0 only).
  - Tour: start at the donor with the largest surplus; then repeatedly go to the nearest receiver while the van has
    bikes, else the nearest donor with surplus; take `min(surplus, room)`, drop `min(need, load)`; stop when no
    receiver is left, no donor has surplus, or after 12 stops. Ties by id. Distances haversine.
  - `applyPlan(stations, plan)` returns the moved counts (bikes ±, slots ∓ for docked stations); the risk map is
    recomputed with the same history, and alerts are counted before and after.
- Map: numbered stop pins (pick-up and drop-off styled differently), straight dashed legs, fitted to the plan
  (clear of the panel). Clicking a stop selects the station.

## Left to the builder

Exact copy, slider styling, stop pin look, test cases. Thresholds above (0.4 / 0.6 / 0.7 fills, 12 stops, 500 m,
3 neighbours) are first choices and may be tuned once, with the reason in the README.
