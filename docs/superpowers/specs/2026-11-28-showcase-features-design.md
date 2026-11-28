# Showcase features: design

Date: 2026-11-28. Deadline for the homework: the final training run on 2026-12-03.

## Intent

The teacher gives +1 grade for homework that is visibly much better than average. The model work is done
(out-of-fold profile features, activity features, tuned alert thresholds). This round makes the site impressive
on first sight and adds features that use the predictions for something a rider would actually do. Each feature
also has to show "AI in practice": that the model is honest, explainable and useful.

## Goals

1. **First impression.** The page looks striking the moment it opens, with live numbers.
2. **Trip planner.** From A to B: where to pick up a bike that will still be there, and where to leave it so
   there is a free dock on arrival. Includes "near me" (A = the phone's location).
3. **Live track record ("Did it come true?").** The model's predictions over the last 3 hours, checked against
   what actually happened, computed in the browser.
4. **Explanation per station.** Why the risk is high or low, in words.
5. **Time machine.** Replay the last 3 hours on the map.
6. **Mobile layout.** The map view works on a phone (for a demo in class).

## Non-goals

- No backend, no new paid or keyed service, no build step, no framework. The site stays static on GitHub Pages
  with plain ES modules, as now.
- No change to the model or the training pipeline. The browser reuses `predict.js` as it is.
- No turn-by-turn navigation, no multi-leg trips, no public transport.
- No accounts, notifications or saved trips.
- No Hungarian translation; the UI stays English.

## Anti-goals (a failure even if it works)

- A feature that overstates the model. Alerts are right about 1 time in 6; nothing may say "will" or show a
  probability with false precision. The track record must show misses, not only hits.
- Breaking what exists: the three views, keyboard access, the station picker, the demo switch, the parity tests.
- A flashy page that is slow or unreadable: the map must stay usable at once, text must keep WCAG AA contrast,
  and `prefers-reduced-motion` disables every animation.

## Constraints

- Data the browser already has: live CityBikes counts, Open-Meteo current weather, `latest/<network>.json` (the
  last 18 snapshots, about 3 hours, `[bikes, slots]` per station per snapshot, `null` when missing),
  `model.json`, `profiles.json`, `flows.json`.
- The collector keeps running after 2026-12-03 until the homework is graded (the user's decision), so `latest/`
  always holds the last 3 live hours. No stale-data mode is built; if `latest/` is missing, the features that
  need it say "no recent history" and hide, as the sparkline does today.
- Free third-party services only, each with a fallback when it fails.
- Pure logic goes in modules with `node --test` tests, like `app-logic.js` and `view-logic.js`; DOM code stays
  thin.
- Commits only under the user's name, no co-author line.

## Approaches

**Look.** (a) Dark "night city" theme: dark basemap, glowing state-coloured markers, a pulsing ring on stations
with an alert, glassy panels. (b) Keep the light theme and only polish it. (c) A separate landing page before
the app. Picked (a) with an intro overlay on top of the live map, because the map itself is the strongest
visual; (b) would not stand out, and (c) delays the real content.

**Trip routing.** (a) Straight line with a detour factor. (b) A real cycling route from the free FOSSGIS OSRM
server (`routing.openstreetmap.de/routed-bike`), drawn on the map, falling back to (a) if the request fails.
(c) A keyed routing API. Picked (b): a real route line looks far better and gives real ride times; the
fallback keeps it working. (c) needs a key.

**Choosing A and B.** Click or tap on the map, the "Use my location" button (browser geolocation), or an address
search with Nominatim (submit only, no autocomplete, as its usage policy requires). All three, because a
classroom demo needs typing an address, and a phone demo needs "my location".

**Track record.** (a) Computed in the browser from `latest/`, re-running the model at each past snapshot.
(b) Logged by the collector workflow. Picked (a): no pipeline change, and it is always the last 3 hours of the
city on screen.

**Time machine.** (a) Colour each station by its predicted state at that snapshot (the model re-run as in the
track record). (b) Colour by bike count. Picked (a): the same legend as the live map, and it shows alerts
appearing before stations run empty.

## Design

### 1. Look and intro

- Dark basemap: CARTO `dark_all` raster tiles (free with attribution, no key). State colours are brightened for
  the dark background; each marker gets a soft glow, and stations with an alert get a slow pulsing ring
  (canvas-drawn, off under reduced motion).
- Header, panel, legend and cards switch to dark glass surfaces. Flows and Model views follow the same palette.
- Intro overlay, shown once per browser session (`sessionStorage`) over the blurred live map:
  - title and one line on what the site does;
  - live counters that count up: stations online across the four cities, stations with an alert right now,
    and the PR-AUC ratio to the baseline over all cities for both targets, side by side and labelled ("6× better
    than the baseline at spotting stations that run empty, 11× for filling up"), so neither the larger figure
    nor a hand-picked city stands for the whole model (builder's call);
  - four city cards (click = open that city), and a "Show me the map" button. Esc closes it.
  - Counters that are not loaded yet show a placeholder, never a made-up number.
- Header status keeps "Updated hh:mm · weather" and gains a small "Live" dot that blinks on each refresh.

### 2. Trip planner

- The map panel gets two tabs: **Station** (today's panel) and **Trip**.
- Trip tab: fields "From" and "To", each set by an address search, by clicking the map after pressing the field's
  pin button, or (From only) by "Use my location". A swap button. Markers A and B on the map.
- For a trip the planner computes, with pure functions in `trip.js`:
  - **Pick-up:** candidate stations within 800 m walking (straight line × 1.3, 5 km/h) of A with at least 1 bike
    now. Each gets the model's "runs empty" probability. Rank by walk time plus a penalty for risk; show the best
    one and up to two alternatives, each with walk minutes, bikes now and a plain risk label.
  - **Drop-off:** candidates within 800 m of B. A station with docks (the profile's `dock` flag) must have at
    least 1 free dock now and is ranked by walk time plus "fills up" risk. Stations without docks, and every
    station of a network with no "fills up" test metrics in `model.json` (today Budapest and Bratislava, which
    never had a station fill up in the data), rank by walk time only, and the panel says the model cannot judge
    free docks there (builder's call: a "low" risk the model never validated would be false reassurance).
  - **Ride:** OSRM cycling route between the chosen pick-up and drop-off stations; time and distance; the route
    drawn on the map. Fallback: straight line × 1.3 at 15 km/h, labelled "estimate".
  - **Horizon honesty:** the drop-off risk covers 30 minutes from now. If walk + ride to B is longer, the panel
    says the arrival is beyond the prediction window and falls back to the station's usual rate at the arrival
    hour (`base` from the profile), labelled as such.
- Risk labels: "low", "watch", "high" from the probability relative to the alert threshold (below half the
  threshold, below the threshold, at or above it). No percentages in the trip view.
- "Near me" is the same flow with only A set: it shows the best pick-up station near the user's location.

### 3. Live track record

- `backtest.js` (pure): for each snapshot in `latest/` that is at least 30 minutes old, build the model input as
  of that snapshot (bikes, slots, lags from earlier snapshots, the profile; weather: the current reading, as
  hourly weather barely changes in 3 hours), predict, and label the outcome from the later snapshots with the
  same rule as Python (`add_labels`: positive if 0 at any snapshot in (t, t+30 min]; no label with fewer than 2
  snapshots there).
- Counting unit (builder's call): one station at one snapshot, per target, exactly as the test-set metrics in
  `model.json` count rows, so the comparison is like for like. Alerts use each target's own threshold, not the
  map's combined state.
- Summary for the current city, last 3 hours, per target: alerts raised (station-snapshots at or above the
  threshold), how many came true (precision), and of the station-snapshots that did run empty or fill up, how
  many had an alert (recall), next to the test-set precision and recall from `model.json`. Small numbers are
  shown as counts ("4 of 21"), not percentages.
- Shown as a "Did it come true?" card at the top of the Model view and as a one-line strip in the map panel.
- A parity test: `backtest.js` labels on a fixture must equal Python's `add_labels` on the same snapshots.

### 4. Explanation per station

- `explain.js` (pure): the logistic regression's contribution of each feature for a station,
  `coef × (x − mean) / std`. The top two or three contributions that push the risk up (or down when the risk is
  low) become plain phrases, for example "only 2 bikes left", "busy station at this hour", "bikes have been
  leaving for 30 minutes", "usually runs empty around now".
- Shown under the probabilities in the station panel ("Why?"). The phrases are a fixed map from feature to
  wording; weather and time-of-day features get generic phrases.

### 5. Time machine

- A "Replay last 3 hours" button on the map opens a bottom bar: play/pause, a slider over the snapshots in
  `latest/`, and the snapshot time. Markers show the predicted state as of that snapshot (from `backtest.js`).
  Live refresh pauses while the replay is open; closing it returns to live.
- Under reduced motion, play steps without animation between frames.

### 6. Mobile

- Under 760 px width, the panel becomes a bottom sheet over the map (collapsed to a handle with the selected
  station's name, or the trip summary), the header collapses the city and view switches into two compact
  selects, and the replay bar sits above the sheet.

## Order of work

1. Look and intro, mobile layout (they touch the same CSS and markup).
2. Trip planner with "near me".
3. Explanation, then track record (the track record's model re-run is reused by the time machine).
4. Time machine.
5. README: a "Features" section with new screenshots, after the final training.

## Left to the builder

- Exact colours, glow and spacing, within the contrast and reduced-motion rules.
- The risk penalty in the trip ranking (minutes per unit of risk), as long as a "high" station never beats a
  "low" one within 2 minutes of extra walking.
- The wording map in `explain.js`.
- Module and file names beyond those named here.
