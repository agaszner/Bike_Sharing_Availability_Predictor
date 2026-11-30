# Bike Availability Predictor

A web page that shows, for every station of four Central European bike-sharing systems (Budapest MOL Bubi,
WienMobil Rad, Ljubljana BicikeLJ and Bratislava Slovnaft BAJK), the probability that the station runs out of bikes
or fills up within the next 30 minutes. A GitHub Actions job saves a snapshot of every station every 10 minutes. A
nightly job trains a logistic regression on those snapshots, and the browser evaluates the model on live data. The
page also shows the daily pattern of net bike flows between parts of each city and how good the predictions are on
days the model never saw. On the map, a trip planner uses the predictions to suggest where to pick up and leave a
bike, and a track record checks the predictions of the last 3 hours against what happened.

- Live site: https://agaszner.github.io/Bike_Sharing_Availability_Predictor/
- Figma design (the three screens, made before any code): https://www.figma.com/design/ER3Fejs1NlqKROBYtXBIzX

## Screenshots

All screenshots were taken on 2026-11-29 (Europe/Budapest) from the site with the real model (trained on
2026-11-29) and live data, in headless Chrome at 1440 × 900 px: most between 14:41 and 14:43, the What-if,
Rebalance and Model screenshots at 15:57.

**Intro**

![Intro overlay with live counters over the blurred map](docs/screenshots/intro.png)

*Taken at 14:41. The intro over the blurred Ljubljana map: stations online in the four cities, stations with an
alert right now, and the PR-AUC ratio to the baseline for both targets.*

**Live map**

![Live map of Ljubljana with a selected station that may run empty](docs/screenshots/live-map.png)

*Taken at 14:41. Ljubljana with an orange station selected (PARKIRIŠČE NUK 2-FF, 2 bikes); the panel shows its
verdict, bikes against free docks, both probabilities with their tier and alert threshold, "Why?" and the last 3
hours.*

**Trip planner**

![Trip from Westbahnhof to Stephansplatz in Wien with the cycling route](docs/screenshots/trip.png)

*Taken at 14:43. A trip in Wien from Westbahnhof to Stephansplatz: pick-up and drop-off stations with their risk
labels (two of the pick-ups are full now) and the routed cycling path.*

**Replay**

![Replay bar on the Ljubljana map showing the 12:00 snapshot](docs/screenshots/replay.png)

*Taken at 14:42. The replay bar open on the Ljubljana map, showing the model's verdict at the 12:00 snapshot, next to
the city overview in the panel.*

**What if…**

![What-if bar on the Ljubljana map at Monday 08:57](docs/screenshots/whatif.png)

*Taken at 15:57. The What-if bar set to +17 h (Monday 08:57) with the live weather: the map shows what the model
would say then, and the bar counts the change in alerts.*

**Rebalance**

![Van run with numbered stops on the Ljubljana map](docs/screenshots/rebalance.png)

*Taken at 15:57. A 20-bike van run in Ljubljana: 11 stops, 25 bikes moved, and the model re-run on the moved counts
gives 7 alerts instead of 13.*

**Flows**

![Flows view of Budapest at 08:00 on an average weekday with zone circles, arrows, the hour's movers and the heatmap](docs/screenshots/flows.png)

*Taken at 14:42. Budapest at 08:00 on an average weekday, from the data collected since 2026-11-12.*

**Model**

![Model view with the baseline ratios, the "Did it come true?" card and the charts](docs/screenshots/model.png)

*Taken at 15:57. The Model view for Ljubljana: how many times the baseline each target's PR-AUC is, then the "Did it
come true?" card for the last 3 hours.*

**Phone**

![Phone-size Live map of Ljubljana with the bottom sheet open](docs/screenshots/phone.png)

*Taken at 14:41 at 390 × 844 px. The same station as on the Live map screenshot, with the panel as a bottom sheet.*

## How to use it

The bar at the top switches the city (Budapest, Wien, Ljubljana, Bratislava) and the view (Live map, Flows,
Model). The URL keeps both, for example `#wienmobil-rad/flows`, so a view can be bookmarked. The site uses a dark
theme. The maps draw OpenFreeMap's dark vector style (OpenMapTiles data from OpenStreetMap) with MapLibre inside
Leaflet, recoloured to the page's palette in `web/basemap.js`; a browser without WebGL gets the OpenStreetMap raster
tiles darkened with a CSS filter instead. When the system asks for reduced motion, every animation is off.

### Design choices

The UI was redesigned on 2026-11-29 after a short review of how map apps and forecasts present this kind of data:

- **Calm map, loud alerts.** A station without an alert is a small green dot; a station with an alert is bigger, has
  a white rim and a pulsing ring; a station that is empty or full right now is a hollow ring, because that is a fact,
  not a forecast. Size and the ring repeat what the colour says, so the map also reads without colour vision.
- **One meaning per colour, everywhere.** Orange means losing bikes (may run empty, or bikes leaving a zone in
  Flows); blue means gaining bikes (may fill up, or bikes arriving). Orange against blue is the pair that stays apart
  for the common kinds of colour blindness.
- **Map first.** The map fills the window and the panel floats over its right edge (a bottom sheet on phones), as in
  common map apps; centring a station, fitting a trip and the floating time bars all leave the panel's part of the
  map out.
- **Words with the numbers.** Each probability gets a tier (low, watch, high) and its bar shows the alert threshold
  as a tick, because a 14 % probability that is an alert is hard to read otherwise. The copy says "no alert", never
  "safe": most real empties get no alert (see the recall on the Model view).

### Intro

The first time the page opens in a browser session, an intro covers the blurred map. It shows the number of
stations online in the four cities, the number of stations that may run empty or fill up in the next 30 minutes
(the model's alerts over all four cities right now, computed with the model's average weather), and how many times
better than the baseline the model's PR-AUC is, for "runs empty" and "fills up" side by side. The numbers count up; a number whose data has not loaded
yet shows a dash. A city button opens that city, **Show me the map** stays in the current one, and Esc closes the
intro.

### Live map

Every station is a dot. The page reloads live counts every minute. The colour is the model's verdict for the next
30 minutes:

| Marker | Meaning |
|---|---|
| Small green dot | No alert: neither probability reaches its alert threshold, or there is no prediction and the station has bikes |
| Large orange dot, white rim | May run empty within 30 min: the probability of running out of bikes reaches its threshold, and it is the higher one of the targets that reach theirs |
| Large blue dot, white rim | May fill up within 30 min: the same for the probability of no free dock |
| Hollow grey ring | Empty or full now: the station has 0 bikes, or it is a docked station with 0 free docks; it is not scored |

An orange or blue station also has a pulsing ring, so alerts stand out at a glance. Dots grow a little as you zoom
in. The legend and the **Replay last 3 hours** button sit in the bottom-left corner.

Each target has its own alert threshold. Training picks it as the probability cut with the highest F1 score on the
training rows, and the Model view shows it with the precision and recall it gives on the test days. The events are
rare (well under 1 % of rows), so the thresholds are far below 50 %, and an orange or blue dot means "clearly
higher risk than usual", not "probably". A model file without thresholds falls back to 0.5.

Hovering a dot shows its name, bike count and state. The panel has three tabs, **Station**, **Trip planner** (see
Trip planner) and **Rebalance** (see Rebalance). With no station selected, the **Station** tab shows the city right now: stations online, stations
empty or full now, and how many may run empty or fill up (a dash before the model has loaded, and "fill-up not
forecast here" where no station has docks, as in Budapest). Below are the five stations with the highest predicted
probability, each with what it may do and the percentage (coloured when it is an alert); clicking one selects it.
Under the list, a link says how the "runs empty" alerts of the last 3 hours turned out and opens the Model view (see
Did it come true?).

Clicking a dot, or choosing a station in the **Find a station** picker (which also works from the keyboard), shows
the station:

- a verdict line: "Alert · may run empty within 30 min", "Alert · may fill up within 30 min", "No alert for the next
  30 min", "Empty now", "Full now" or "No prediction yet";
- a bar of bikes against free docks, with both counts (no bar and a dash when the station has no real docks);
- "Next 30 minutes": the probability that the station runs out of bikes and, for docked stations, that it fills up.
  Each has the same tier as the trip planner (low below half the threshold, watch below it, high at or above it) and
  a bar from 0 to 50 % with the alert threshold as a white tick. Where the "fills up" model has no test result for
  the city (Bratislava today), that row says "not validated here" instead of a tier. Below is "Why?" (see below);
- a sparkline of the bike count over the last 3 hours with its range.

The × button (or choosing nothing in the picker) goes back to the city overview.

### Trip planner

The **Trip planner** tab plans a ride from A (**From**) to B (**To**). Each point is set by an address search (Nominatim,
sent only when the search is submitted, limited to the area around the current city), by **Pick on map** followed
by a click on the map, or, for From, by **Use my location** (the browser's geolocation). **Swap** exchanges the two
points. With only From set, the panel lists the best stations to pick up a bike near that point, so **Use my
location** alone shows the nearby stations with a bike and their risk labels.

- **Pick up:** stations within 800 m walking of From with at least one bike now. Walking time is the straight-line
  distance × 1.3 at 5 km/h. Each station gets a label for its chance of running out of bikes in the next 30
  minutes. The list is sorted by walking minutes plus a penalty (3 minutes for "watch", 8 for "high"), and the
  best station and up to two alternatives are shown with walking minutes and bikes now.
- **Ride:** a cycling route from the best pick-up station to the best drop-off station, from the FOSSGIS OSRM
  server (`routing.openstreetmap.de`), drawn on the map with its minutes and kilometres. If the request fails, the
  ride is the straight-line distance × 1.3 at 15 km/h, drawn as a straight line and marked "estimate".
- **Drop off:** stations within 800 m walking of To. A docked station needs at least one free dock now and gets a
  label for its chance of filling up; the list is sorted the same way.

The labels are "low" (below half of the target's alert threshold), "watch" (below the threshold) and "high" (at or
above it). The trip view shows no percentages. A station without a prediction shows "no forecast" and is sorted as
"watch". A station that is full or empty right now gets no prediction from the model, so the chip states that fact
instead: "full now" for a pick-up, "empty now" for a drop-off, with no penalty.

The drop-off prediction covers the next 30 minutes from now. If the walk to the pick-up station plus the ride takes
longer, the drop-off labels come from the station's usual rate of filling up at the arrival hour (the `base`
feature), and the panel says that the arrival is beyond the 30-minute prediction window.

Some drop-offs are not judged and show "no forecast", sorted by walking time only: stations without docks, and
every station in a city where the "fills up" model has no test result. Today these are Budapest (no docked
stations) and Bratislava (no station filled up in the test window). There the panel says that the model has no
validated free-dock data for this city, because a "low" label the model never validated would be false
reassurance.

### Why?

Under "Next 30 minutes", "Why?" lists up to three short reasons for the selected station's verdict. It explains the
target that sets the station's colour: "fills up" for a blue station, otherwise "runs empty". For a logistic
regression, each feature adds coefficient × (value − mean) / standard deviation to the log-odds. The page sums these
contributions over features that describe the same thing (bike count, fill and bike stock; free docks and dock
stock; the 10- and 30-minute changes; the usual rate; the usual drift; time of day and weekend; weather). If the
probability is at least half of the alert threshold, the groups that raise the risk most are shown, for example
"Only 1 bike left for how busy it is", "Often runs empty at this hour" or "Bikes usually leave at this hour";
otherwise the groups that keep it low, for example "Plenty of bikes for how busy it is". Groups with a contribution
below 0.1 are left out, and when none is left the section is hidden. The reasons describe what drives the model's
number, not what causes the station to empty.

### Did it come true?

The page re-runs the model in the browser at each snapshot of the last 3 hours (the 18 snapshots in
`latest/<network>.json`). For each station and snapshot it uses that snapshot's bike and dock counts, the lag
features from the earlier snapshots and the current weather. It then labels the outcome from the later snapshots with
the same rule as training (`add_labels`): positive if the station has 0 bikes (or 0 free docks) at any snapshot in
the next 30 minutes, and no label if fewer than 2 snapshots fall in that window. Only snapshots at least 30 minutes
older than the newest one are scored, so every scored snapshot has its full 30-minute look-ahead.

The counting unit is one station at one 10-minute snapshot, per target, the same unit as the test-set metrics. A
station that has an alert at three snapshots in a row counts as three alerts. Each target uses its own alert
threshold. The result is shown as counts, for example "14 of 22 alerts came true" (precision) and "14 of 33 times
a station was about to run empty, an alert was showing" (recall), next to the test-set precision and recall for the
same city (for all cities where the city has no test figure, marked "all cities").

The full version is the "Did it come true?" card at the top of the Model view, for the current city and both
targets; the "fills up" row is left out where the model gives no "fills up" probability (Budapest). Each row shows
the two counts as bars. The Station tab shows the "runs empty" line under the risk list. Three hours of one city are a small sample, so these numbers
can change a lot from one refresh to the next.

### Replay last 3 hours

The **Replay last 3 hours** button on the map opens a bar with play/pause, a slider over the snapshots of the last
3 hours and the time of the snapshot shown. The markers then show the model's verdict at that snapshot (from the
same re-run as Did it come true?), with the same colours and rings as the live map; a station with no data at that
snapshot is a hollow grey ring. The panel keeps showing live data, and the legend is hidden while the bar is open. Play steps to the next snapshot every 0.7
seconds; with reduced motion the replay does not start playing by itself. The live data still refreshes every
minute while the bar is open, and the bar keeps the snapshot it shows. Esc or the close button returns the map to
live.

### What if…

The **What if…** button next to **Replay last 3 hours** opens a bar that re-runs the model, in the browser, under
other conditions: **Time** from now to 24 hours ahead in 1-hour steps (shown as "+17 h · Mon 08:57"), **Rain** from
0 to 5 mm/h and **Temperature** from −10 to 35 °C, starting from the current weather. The markers recolour at once,
and the bar says how the alerts change, for example "Alerts 13 → 12 · may run empty −1 · may fill up ±0".
**Reset** returns to now and the current weather; Esc or the close button returns the map to live. The replay and
the What-if bar share the markers, so opening one closes the other, and the panel keeps showing live data.

The bike counts stay as they are now: the model has no forecast of future counts. At "Now" the recent snapshots give
the 10- and 30-minute changes, so with the current weather the map is exactly the live map. A later hour has no
snapshots yet, so each station's usual change at that hour (its `drift` profile × 10 and × 30 minutes) stands in
for them. Setting those changes to 0 instead made rush hour look calmer than the night, because the model leans on
recent changes. The bar says that this is what the model would say, not a forecast.

### Rebalance

The **Rebalance** tab plans one van run that moves bikes from stations with spare bikes to stations with a "may run
empty" alert, then re-runs the model on the moved counts. **Van holds** picks 10, 20 or 30 bikes (20 by default).

- **Where bikes are needed:** every station with a "may run empty" alert, up to 40 % of its capacity.
- **Where bikes are taken:** stations with a "may fill up" alert, and stations with no alert, a "runs empty"
  probability below half its threshold and more than 70 % full; each keeps 60 % of its capacity, and a station with
  fewer than 3 spare bikes is skipped.
- **The run:** it starts at the station with the most spare bikes. While the van has bikes it drives to the nearest
  station that needs some; when it is empty, or when the next station needs more than it carries and a station with
  spare bikes is nearer, it picks up there first. It never takes more than the stations still need, so every bike it
  picks up is dropped. At most 12 stops; ties go by station id.

The panel shows the alerts in the city before and after (for example "13 → 7"), the number of stops, bikes moved and
the length in straight lines (no road routing), and the stops in order; clicking one selects the station. The map
draws the stops as numbered pins (blue rim: pick up, orange rim: drop) joined by a moving dashed line. For the "after"
count the model is re-run with each moved station's recent snapshots shifted by the same number of bikes, so the
10- and 30-minute changes stay as observed and the van does not look like a sudden gain. The panel says that the
result is the model's opinion of the new counts, not a promise. With no alert there is nothing to plan, and without
a station that has spare bikes the panel says so.

### Phone layout

Below 900 px width, the city and view switches become two drop-down lists next to the logo, the status line moves
under them, and the panel becomes a bottom sheet over the map. Its collapsed row shows the selected station's name, the trip summary or a hint, and tapping it opens or
closes the sheet. Selecting a station opens the sheet; picking a trip point on the map and opening the replay
collapse it.

### Flows

The city is divided into zones (circles). For the selected hour, a circle shows the average net change of bikes in
that zone: orange when more bikes leave than arrive, blue when more arrive, and its size grows with the amount.
Zone names are placed for the biggest flows first and left out where they would cover another name or circle; the
value is printed inside circles big enough for it. Every circle shows its name and value on hover. Arrows connect
zones that lose bikes to nearby zones that gain them. The **hour slider** picks the hour, **play** steps through the
day automatically, and **Weekdays / Weekend** switches between the average weekday and the average weekend day.

The panel lists the three zones losing and the three gaining most bikes in the selected hour. Below, the heatmap
shows all zones and all 24 hours at once, with the selected hour outlined. Its rows are sorted by the net flow in
the morning peak (7:00–10:00): the zones that lose most bikes then are on top and the ones that gain most at the
bottom, so the commute shows as a gradient.

### Model

The Model view reports the test results of the current model. It opens with one card per target that says how many
times the baseline's PR-AUC the model reaches, with both PR-AUC values as bars, and a card with the length of the test
window. The "Did it come true?" card follows (see How to use it). Below are a precision-recall curve, a calibration
plot and a per-city PR-AUC table that also shows gradient boosting and the tested-but-unused neighbour features
(see Tried and left out: neighbour stations), with the best score per city highlighted; then
the map alert threshold with its test precision and recall, and the Brier score with its baseline; then three notes
on what is predicted, what the model sees and how it is tested. The **Runs empty / Fills up** switch next to the
charts changes the target of everything below it. Until the first successful training the view says that the model
has not been trained.

### Demo switch

Adding `?demo=1` to the address (for example
`https://agaszner.github.io/Bike_Sharing_Availability_Predictor/?demo=1`) replaces the real model and profiles with
the synthetic model from `web/predict.fixture.json`. A "Demo model" badge appears in the top bar. I use it to show
the Model view and coloured markers before enough real data exists. The demo numbers come from made-up data and say
nothing about real stations. Flows are not affected by the switch.

## Run it locally

Serve the site (the Live map needs internet access for the live APIs):

```sh
python3 -m http.server -d web 8765
# open http://localhost:8765/
```

Set up Python (3.12 is what CI uses) and install the dependencies:

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

Fetch the collected data. The snapshots live on the orphan `data` branch; this checks it out into `data/`, which is
git-ignored on `main`:

```sh
git fetch origin data && git worktree add data origin/data
# later, to update it: git fetch origin data && git -C data checkout -q --detach origin/data
```

Retrain. This overwrites `web/model.json`, `web/profiles.json`, `web/flows.json` and `web/fixtures.json`:

```sh
.venv/bin/python -m model.train data web
```

Run the tests (Python: collector and model; JavaScript: the browser code, with Node 24):

```sh
.venv/bin/python -m pytest -q -W error      # OMP_NUM_THREADS=1 in front makes it several times faster
node --test 'web/*.test.js'
```

Regenerate the browser parity fixture after changing the feature code:

```sh
.venv/bin/python -m model.make_js_fixture
```

### Automation on GitHub

| Workflow | When | What it does |
|---|---|---|
| `.github/workflows/collect.yml` | every 10 minutes (`3-59/10 * * * *`) and by hand | saves one snapshot of all four networks to the `data` branch |
| `.github/workflows/train.yml` | daily at 02:17 UTC and by hand | runs the Python tests, trains, runs the JavaScript tests, and, if the four JSON files changed in more than `trained_at`, commits them to `main` and starts `pages.yml` |
| `.github/workflows/pages.yml` | on a push to `main` that touches `web/**`, and by hand | publishes `web/` to GitHub Pages |

GitHub's scheduled runs are best-effort: they start late, are sometimes dropped (most often at minute 0, which is
why the schedules avoid it), and in the first hours of this repository none fired at all. So the spacing between
snapshots is irregular, and a run can be started by hand at any time:

```sh
gh workflow run collect.yml
gh workflow run train.yml
gh workflow run pages.yml      # e.g. for the first deployment
```

Pages must be set once to Settings → Pages → Source: GitHub Actions. A push made by a workflow with the default
`GITHUB_TOKEN` does not trigger other workflows, so `train.yml` starts `pages.yml` itself. If the data is still too
thin to train, `train.yml` writes "not trained yet" files and stays green.

## How it works

### Pipeline

```
collect.yml (GitHub Actions, every 10 min)
   │  CityBikes API: bikes and free docks per station
   │  Open-Meteo: current temperature, precipitation, wind per city
   ▼
data branch: snapshots/YYYY-MM-DD/HHMM.csv, weather.csv, stations/<network>.json,
             latest/<network>.json (last 18 snapshots, about 3 hours)
   │
   ▼
train.yml (nightly): python -m model.train data web
   │
   ▼
web/model.json (scaler + coefficients + metrics), web/profiles.json, web/flows.json, web/fixtures.json
   │  committed to main, deployed by pages.yml to GitHub Pages
   ▼
browser: live counts (CityBikes) + live weather (Open-Meteo) + recent history (latest/ from the data branch)
         → the same 16 features → logistic regression → probability per station
```

There is no server: per target, the model is 16 coefficients, an intercept and the scaler's means and standard
deviations, and the browser computes the prediction itself (`web/predict.js`).

### Label

For a station at snapshot time *t*, `empty_30` is 1 if the station has 0 bikes at any snapshot in (*t*, *t* + 30 min],
otherwise 0. `full_30` is the same with 0 free docks. If that window contains fewer than 2 snapshots of the station,
the row has no label and is not used; `full_30` also has no label if any free-dock value in the window is missing.
(`model/features.py`, `add_labels`.)

### Features

The model sees 16 numbers per station and moment (`FEATURES` in `model/features.py`, mirrored in `web/predict.js`):

1. `bikes`: bikes at the station now.
2. `slots`: free docks now (0 when the feed gives none).
3. `cap`: the station's capacity, the largest bikes + free docks seen in the station's profile data (at least 1); for
   a station without a profile, bikes + free docks now.
4. `fill`: `bikes / cap`, clipped to 0–1.
5. `d10`: bikes now minus bikes at the snapshot closest to 10 minutes old, among snapshots 5–20 minutes old; 0 if
   there is none.
6. `d30`: the same for the snapshot closest to 30 minutes old, among snapshots more than 20 and at most 45 minutes
   old.
7. `hour_sin` and 8. `hour_cos`: the local (Europe/Budapest) time of day as a fractional hour, on a circle so that
   23:59 and 00:00 are close.
9. `is_weekend`: 1 on Saturday and Sunday (local time).
10. `base`: the station's usual rate of this outcome at this local hour (see Baseline). For training rows it is
    computed out-of-fold: the training days are dealt into 4 interleaved folds, and a row's rate comes only from
    the other folds' days (`oof_profile_features` in `model/features.py`; features 14–16 are computed
    the same way). The in-sample rate contains the row's own label. With
    it, the model put far too much weight on `base`: test rows it scored around 0.98 ran empty only 8 % of the
    time, and its Brier score was worse than the baseline's.
11. `temp`, 12. `precip`, 13. `wind`: temperature, precipitation and wind speed from Open-Meteo. In training, the
    latest reading for the city at or before *t*, if it is at most 60 minutes old, otherwise the median of all
    readings. In the browser, the current reading; if the weather request fails, the model's mean for that feature.
14. `drift`: the station's usual bike change per minute at this local hour. For every pair of consecutive snapshots
    of a station at most 20 minutes apart, the change in bikes divided by the minutes between them, assigned to the
    later snapshot's local hour and averaged per station and hour (gaps fall back to the city's average at that
    hour, as for `base`).
15. `stock`: log(1 + bikes / turnover), where turnover is the same average of the absolute change (at least 0.01
    bikes per minute). It is roughly how many minutes the bikes last at the station's usual activity: 3 bikes at a
    quiet station are safe, 3 bikes at a busy one are not.
16. `dock_stock`: the same for free docks.

Like the Flows, turnover counts every change in the bike count, so bikes moved by rebalancing trucks are included.

### Only "transition" rows

The "runs empty" model is trained and evaluated only on rows where the station has at least one bike now. The
"fills up" model uses only rows of docked stations with at least one free dock now. A station that is already
empty or full is shown grey and not scored. The question the model answers is therefore "will this station *become*
empty or full", not "is it still empty", which keeps the metric honest. A station that is empty now is very likely
to be empty in 10 minutes too, and counting those easy cases would inflate the score.

A station counts as docked if the feed does not flag it as virtual and it never reported a missing free-dock count in
its profile data.

### Training and test split

Rows are split by time, not at random. The cut is at 80 % of the time span between the first and the last snapshot:
earlier rows train, rows from the cut onwards test. A training row's label looks 30 minutes ahead, so training rows
from the last 30 minutes before the cut are dropped (the purge gap); otherwise their labels would contain test-period
snapshots. The station profiles (capacity, docked or not, and the hourly rates used as the `base` feature) come from
the training rows only during training and evaluation. For the browser, `web/profiles.json` is rebuilt from all
collected data, while the coefficients stay the ones fitted on the training rows. (`model/train.py`, `time_split`
and `run`.)

One model per target is trained on the rows of all four cities together. A target is trained only if the training
rows contain at least 50 positive labels and at least one negative label; otherwise the files say "not trained".

### Baseline

The baseline is the station's usual rate at that hour: the share of training rows of that station and local hour
whose label was positive, counted only over rows eligible for the target (at least one bike now for "empty"; a
docked station with a free dock for "full"). Missing station-hours fall back to the city's rate at that hour, then
to the city's overall rate, then to 0. Because it uses only training data, it is a fair comparison on the test
rows. (`build_profiles` in `model/features.py`.)

### Metrics

All metrics are computed on the test rows, for each target. The scalar metrics (PR-AUC and Brier score) are
computed overall and per city; the precision-recall curves and the calibration plot use the overall test rows only:

- **PR-AUC**, computed as average precision (`sklearn.metrics.average_precision_score`), for the logistic regression,
  the baseline and gradient boosting.
- **Brier score**: the mean squared difference between the predicted probability and the 0/1 outcome, for the
  logistic regression and the baseline. Lower is better.
- **Calibration**: the predicted probabilities are split into ten bins of width 0.1, and for each bin the mean
  predicted probability is plotted against the observed rate of positives.

### Logistic regression vs gradient boosting

The deployed model is a `StandardScaler` + `LogisticRegression` pipeline. Its scaler means, standard deviations,
coefficients and intercept are exported to `web/model.json`, which is all the browser needs. A
`HistGradientBoostingClassifier` is trained on the same rows only as an offline comparison; its PR-AUC appears in the
Model view, but it is not deployed, because a tree ensemble cannot be evaluated in the browser without much more code.
With the activity features (14–16), the logistic regression beats gradient boosting on both targets, so
nothing is lost by deploying it.

### What improved the model

Both steps were measured on the same collected data (test window 2026-11-25 10:00 to 2026-11-28 14:40 UTC), with
the alert threshold tuned on the training rows each time. The PR-AUC baseline is 0.021 for "runs empty" and
0.017 for "fills up".

| Version | PR-AUC empty | PR-AUC full | Brier empty | Brier full | Precision / recall empty | Precision / recall full |
|---|---|---|---|---|---|---|
| In-sample `base` (before) | 0.069 | 0.101 | 0.0071 (baseline 0.0070) | 0.0073 | — | — |
| Out-of-fold `base` | 0.080 | 0.145 | 0.0059 | 0.0060 | 0.13 / 0.20 | 0.15 / 0.38 |
| + activity features | 0.127 | 0.195 | 0.0057 | 0.0058 | 0.17 / 0.25 | 0.19 / 0.44 |

The first row is from a slightly earlier copy of the data (test window from 2026-11-25 06:40), so it is only
roughly comparable; the in-sample model had no tuned threshold. I chose the activity features by comparing
candidate sets on the test window, so that window slightly favours them. To check that the gain is not an artefact
of one window, I repeated the comparison with the data cut 3 and 6 days earlier. PR-AUC went from 0.108 to 0.159
and from 0.096 to 0.123 for "runs empty", and from 0.189 to 0.235 and from 0.172 to 0.237 for "fills up".
Candidates that added nothing on top of these: 1 / (bikes + 1) and 1 / (free docks + 1), the naive extrapolation
bikes + `d30`, and the expected bike count in 30 minutes from `drift`.

### Tried and left out: neighbour stations

A rider who finds a station empty walks to the next one, so the state of nearby stations might help. On 2026-11-29 I
added four features from the nearest stations (`features.neighbors` and `features.neighbor_features`): for each
station, up to 3 other stations of the same network within 500 m (haversine, nearest first), and at the same
snapshot their mean fill (`nb_fill`), the share with no bike (`nb_empty`), the share of docked ones with no free
dock (`nb_full`) and their mean 10-minute change (`nb_d10`); a station without a neighbour with data gets its own
fill and zeros. The bar for deploying them was set before the second variant was read: both targets better by at
least 0.005 PR-AUC overall.

Test window 2026-11-26 04:50 to 2026-11-29 14:20 UTC, logistic regression with the same alert-threshold rule:

| Version | PR-AUC empty | PR-AUC full | Gradient boosting empty / full |
|---|---|---|---|
| 16 local features (deployed) | 0.1126 | 0.1685 | 0.110 / 0.103 |
| + 3 neighbours within 500 m | 0.1127 | 0.1682 | 0.081 / 0.112 |
| + 5 neighbours within 800 m | 0.1129 | 0.1664 | 0.097 / 0.108 |

Neither variant clears the bar, so the deployed model keeps its 16 local features. The coefficients point the
sensible way (more empty neighbours, higher "runs empty" risk), but the station's own profile features (`base`,
`drift`, `stock`) already carry most of that information, and gradient boosting got worse with them, a sign that
for a flexible model they add mostly noise. Both sizes were compared on the same test window, so the table is a
measurement, not a tuned result. Every training run still reports the 3-neighbour model as `pr_auc_nb`, shown as
"+ Neighbours" in the Model view's city table and in a note under it.

### Browser/Python parity

The features are computed twice: in Python for training and in JavaScript for live use. Three checks keep the
browser in line with Python:

- `python -m model.make_js_fixture` trains on the synthetic data of `model/test_train.py` and writes
  `web/predict.fixture.json`. That file has raw browser inputs (counts, history, time, weather) together with the
  features and probability Python computes for them. `web/predict.test.js` requires the JavaScript features to match
  within 1e-9 and the probabilities within 1e-6.
- `model/test_make_js_fixture.py` regenerates the fixture and fails if the committed file is stale.
- Every training run writes `web/fixtures.json` (up to 20 test rows per trained target: the feature vectors Python
  computed and their Python probabilities), and `predict.test.js` applies `predict` with the real `model.json` to
  those feature vectors. This verifies the exported scaler and coefficients, not the JavaScript feature code (the
  first check covers that). In `train.yml` this runs after training and before the commit, so a mismatch blocks the
  deployment.

### Zones and net flows

`model/flows.py` groups each city's stations into zones with k-means on latitude and longitude:
k = min(max(2, round(5% of stations)), distinct locations), so one zone per about 20 stations. Each zone is named after the station nearest its centre.
For every station, it takes the change in bike count between consecutive snapshots at most 20 minutes apart and
assigns it to the local hour of the later snapshot. These changes are summed per zone, day and hour, then averaged
over the days on which that zone and hour had data, separately for weekdays and weekend days. The arrows are
matched greedily: zones losing bikes are paired with zones gaining bikes, nearest pairs first, keeping at most 8
arrows of at least 1 bike per hour.

## Results

Data collection began on 2026-11-12. The model is retrained every night (`train.yml`), so the scores move a little
from day to day; the Model view always shows those of the current `web/model.json`. For example, the run of
2026-11-30 (test window 2026-11-26 22:00 to 2026-11-30 11:40 UTC) scored PR-AUC 0.121 for runs empty and 0.188 for
fills up, against 0.024 and 0.018 for the baseline.
The tables below will hold the numbers of the final training run on 2026-12-03, from the same `web/model.json`.

Overall (test window: to be filled)

| Target | PR-AUC model | PR-AUC baseline | PR-AUC gradient boosting | Brier model | Brier baseline |
|---|---|---|---|---|---|
| Runs empty | to be filled | to be filled | to be filled | to be filled | to be filled |
| Fills up | to be filled | to be filled | to be filled | to be filled | to be filled |

By city, PR-AUC

| City | Target | Stations | Model | Baseline | Gradient boosting |
|---|---|---|---|---|---|
| Budapest | Runs empty | to be filled | to be filled | to be filled | to be filled |
| Wien | Runs empty | to be filled | to be filled | to be filled | to be filled |
| Ljubljana | Runs empty | to be filled | to be filled | to be filled | to be filled |
| Bratislava | Runs empty | to be filled | to be filled | to be filled | to be filled |
| Budapest | Fills up | to be filled | to be filled | to be filled | to be filled |
| Wien | Fills up | to be filled | to be filled | to be filled | to be filled |
| Ljubljana | Fills up | to be filled | to be filled | to be filled | to be filled |
| Bratislava | Fills up | to be filled | to be filled | to be filled | to be filled |

## Limitations

- **Budapest gets "empty" predictions only.** The MOL Bubi feed flags every station as virtual, so no Budapest
  station counts as docked, and "fills up" is predicted only where docks are real (the other three cities).
- **Flows are net imbalance, not trips.** CityBikes has no trip records, so the flows come from bike-count changes
  between snapshots. They include bikes moved by rebalancing trucks, and two rides that cancel out are invisible.
- **Zones are not districts.** They are k-means clusters of station coordinates, named after the station nearest
  the centre, not administrative districts.
- **Irregular snapshots.** GitHub scheduled workflows are best-effort, so the spacing between snapshots is irregular
  and gaps occur. Labels need at least 2 snapshots in the 30-minute window, and the lag features use whichever
  snapshot is closest to 10 or 30 minutes old.
- **A few weeks of November data.** There is no seasonality: the model has not seen summer, holidays or snow.
- **The alert threshold maximises F1.** It treats a missed alert and a false alarm as equally bad. A rider might
  prefer fewer false alarms; a rebalancing crew might prefer fewer misses.
- **The trip planner is approximate.** Walking times are straight-line distance × 1.3, not routed. Beyond 30 minutes
  the drop-off labels fall back to the station's usual rate, which knows nothing about the current situation.
- **The track record is a small sample.** It covers 3 hours of one city and uses the current weather for every
  past snapshot, so it shows how the model behaves right now, not a second test set.
- **Third-party services.** The live page depends on CityBikes, Open-Meteo, raw.githubusercontent.com (for the recent
  history), the OpenStreetMap tile server and unpkg.com (which serves Leaflet; without it no map renders). If
  CityBikes fails, the page says that live data is unavailable. If the recent history fails, the replay button is
  hidden and the track record says that there are not enough recent snapshots yet. The trip planner also uses
  Nominatim for the address search and `routing.openstreetmap.de` (FOSSGIS OSRM) for the cycling route. If
  Nominatim fails, the search says "No place found", and **Pick on map** and **Use my location** still work; if
  the routing server fails, the ride falls back to the straight-line "estimate".

## Experiences and lessons learned

### Tools and agents

- **Claude Code (CLI)** was the coding agent.
- **Claude Opus** ran both the main session and every subagent.
- **The superpowers plugin** for Claude Code supplied the workflow:
  - `brainstorming` turned the assignment into a design.
  - `writing-plans` turned the design into a plan of 8 tasks
    ([docs/superpowers/plans/2026-11-12-bike-availability-predictor.md](docs/superpowers/plans/2026-11-12-bike-availability-predictor.md)).
  - `subagent-driven-development` executed the plan. Each task had one implementer subagent and one reviewer
    subagent, and the implementer worked test-first. After the last task, a final reviewer checked the whole branch.
- **The Figma MCP server** created the three screen designs (Live map, Flows, Model) before any code was written:
  https://www.figma.com/design/ER3Fejs1NlqKROBYtXBIzX
- **GitHub Actions** runs the collector, the nightly training and the deployment. Claude Code wrote these
  workflows.
- **cron-job.org** is a free external scheduler that starts the collector. I added it by hand (see below).

The second round (dark theme, intro, trip planner, "Why?", "Did it come true?", replay and phone layout) followed
the same steps, with one implementer subagent and one reviewer subagent per task
([design](docs/superpowers/specs/2026-11-28-showcase-features-design.md),
[plan](docs/superpowers/plans/2026-11-28-showcase-features.md)). Figma was not used in this round; the screens were
designed directly in the code.

### Key prompts

```text
Project: assignment 23, bike-sharing availability predictor. Live station map of MOL Bubi (Budapest) and three
other European cities; predict "station will be empty or full within 30 minutes"; show the daily flow patterns
between parts of each city. 

Workflow:
- Use superpowers: brainstorm with me, then write a plan of small tasks, then execute it subagent-driven on Opus,
  one implementer and one reviewer per task, test-first. Review each task against the plan and question the plan
  itself, not only compliance.
- Make the three screens (Live map, Flows, Model) in Figma before writing code.
- Keep it minimal: stdlib where possible, few dependencies, pinned versions.

Hosting and data (everything must be free):
- Static site on GitHub Pages. No backend: export the model as JSON and score it in the browser.
- Collector: GitHub Actions every 10 minutes, Python stdlib only. Save CityBikes snapshots for mol-bubi,
  wienmobil-rad, bicikelj and slovnaft-bajk, plus Open-Meteo weather, as CSV to an orphan `data` branch.
- GitHub cron is best-effort, so also trigger the collector from an external scheduler (cron-job.org calling
  workflow_dispatch). Tell me what I must set up by hand (Pages source, token), and check that runs arrive
  within the first hour.

Model:
- Labels: empty (0 bikes) or full (0 free docks) at any snapshot in the next 30 minutes. "Full" only for stations
  with real docks; check the feed for virtual stations.
- Train only on rows where the state can change. Features: bikes, slots, fill, change over the last 10 and 30
  minutes, hour of day, weekend, the station's historical rate for that hour, temperature, rain, wind.
- Logistic regression deployed; gradient boosting only as an offline comparison; the historical rate as baseline.
- Time-based train/test split with a 30-minute purge gap. Report PR-AUC and Brier score per city, a
  precision-recall curve and a calibration plot.
- A Python-generated fixture that the JavaScript scoring must reproduce exactly.
- Retrain nightly in GitHub Actions and redeploy only if the model changed.

Web:
- Leaflet + OpenStreetMap. Live map with risk colours, station details and a keyboard-accessible station picker.
  Stations without a prediction must look "unknown", never "available".
- Flows: k-means zones with about one zone per 20 stations (5%), named after the station nearest the centre;
  hourly net flow per zone, arrows between zones, an hour slider and a zone × hour heatmap. Say clearly that this
  is net imbalance, because CityBikes has no trip data.
- Model view with the metrics and the comparison to the baseline.
- A demo mode with clearly marked synthetic numbers until enough real data exists.
- README: usage, how it works, results, limitations, lessons learned.
```

### Hosting detour

My first plan was a Python backend on Hugging Face Spaces. Docker Spaces are no longer on the free tier. Render
was the next option, but it asks for a card. So the design moved to a static GitHub Pages site. The browser
evaluates the exported coefficients, and a nightly workflow retrains the model and commits the JSON files. This
also removed a server that would have had to stay awake.

### What the reviews caught

The reviewer subagents found these problems before they reached `main`. Each one has a `fix:` commit:

- The baseline rate was first computed over rows where the station was already empty, which inflated the
  baseline (`20a23eb`).
- An instruction in my own plan, to use train-period weather only, would have evaluated the model with weather
  effectively switched off. There was also no purge gap at the train/test cut (`5a756d3`).
- A station with no prediction could have been drawn as a green "available" marker (`c0780e1`).
- The browser parity fixture could go stale without any test failing (`c0780e1`).
- Station details were not reachable by keyboard (`d080186`, `457f1cd`).
- The final whole-branch review found data-robustness bugs. Stations missing from the station list were treated
  as docked (`58b66e8`). Rows without a bike count broke loading (`a28ec7b`). One failing cache file could drop a
  whole network from a snapshot (`6a659fd`).

### Lessons learned

- **A written plan with a review step per task was worth the overhead.** The most important bugs, a leaky
  baseline and weather switched off at evaluation, were logic errors. The tests passed with them.
- **The agent follows the plan even when the plan is wrong.** 
- **Check infrastructure early, not only code.** The code was correct, but the data collection silently ran at
  about 2% of the expected rate. A status question the next day found it. For a forecasting task, data is the
  bottleneck, so the collector should be verified within the first hour.
- **Free hosting constraints shape the architecture.** Choosing hosting first would have saved the backend
  detour.
- **Question the AI about the decisions that you did not make.**.
## Repository layout

| Path | Contents |
|---|---|
| `collector/` | `collect.py`, which saves one snapshot of all networks plus weather, and its tests |
| `model/` | loading the data branch, labels and features, training and evaluation, zones and flows, the parity fixture generator, and their tests |
| `web/` | the static site: `index.html`, `style.css`, the JavaScript modules and their tests, and the JSON written by training |
| `web/app.js`, `app-logic.js` | the Live map view and its pure helpers (risk map, labels, copy) |
| `web/predict.js` | the 16 features and the logistic regression, as in Python |
| `web/intro.js` | the intro overlay with the live counters |
| `web/trip.js`, `trip-logic.js`, `geo.js` | the trip planner: panel and map glue, station ranking and copy, Nominatim search and OSRM routing |
| `web/explain.js` | the "Why?" reasons |
| `web/basemap.js` | the shared basemap: OpenFreeMap's dark vector style recoloured for MapLibre, or raster tiles without WebGL |
| `web/backtest.js` | the model re-run over the last 3 hours and its labels, used by Did it come true? and the replay |
| `web/replay.js` | the replay bar on the Live map |
| `web/whatif.js`, `whatif-logic.js` | the What-if bar and its scenario logic |
| `web/rebalance.js`, `rebalance-logic.js` | the Rebalance tab and the van-run planner |
| `web/flows.js`, `model-view.js`, `view-logic.js` | the Flows and Model views and their pure helpers |
| `docs/` | the design and implementation plans (`docs/superpowers/specs/`, `docs/superpowers/plans/`) and the README screenshots |
| `.github/workflows/` | `collect.yml`, `train.yml`, `pages.yml` |
| `requirements.txt` | Python dependencies (pandas, numpy, scikit-learn, pytest) |
| `data` branch | the collected snapshots, weather and station lists (checked out into `data/` locally) |

## Data and attribution

- Station data: [CityBikes API](https://api.citybik.es/).
- Weather: [Open-Meteo](https://open-meteo.com/).
- Map data: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright); vector tiles and the dark
  style from [OpenFreeMap](https://openfreemap.org/) (© [OpenMapTiles](https://www.openmaptiles.org/)), drawn with
  [MapLibre GL JS](https://maplibre.org/) through `@maplibre/maplibre-gl-leaflet`; the no-WebGL fallback uses the
  OpenStreetMap raster tiles.
- Address search: [Nominatim](https://nominatim.org/) on OpenStreetMap data.
- Cycling routes: [FOSSGIS OSRM](https://routing.openstreetmap.de/) (`routed-bike`) on OpenStreetMap data.
- Map library: [Leaflet](https://leafletjs.com/).
