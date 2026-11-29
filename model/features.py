"""Labels, lag features, per-station profiles and the feature matrix. web/predict.js mirrors these rules."""
import numpy as np
import pandas as pd

FEATURES = ["bikes", "slots", "cap", "fill", "d10", "d30", "hour_sin", "hour_cos", "is_weekend", "base",
            "temp", "precip", "wind", "drift", "stock", "dock_stock"]
# Tested on 2026-11-29 and not deployed (no gain on the test days): train.py reports the model with them as
# pr_auc_nb. See the README, "Neighbour features".
NEIGHBOR = ["nb_fill", "nb_empty", "nb_full", "nb_d10"]
TZ = "Europe/Budapest"
LABELS = {"empty": "empty_30", "full": "full_30"}
WEATHER = ["temp", "precip", "wind"]
HORIZON = pd.Timedelta(minutes=30)
ACTIVITY = ("drift", "turnover")      # per station and local hour: mean signed / absolute bike change per minute
MAX_STEP = pd.Timedelta(minutes=20)   # snapshot pairs further apart are not one step
TURNOVER_MIN = 0.01                   # bikes per minute; floor so that a quiet station's stock stays finite
NB_K = 3                              # neighbours per station
NB_RADIUS_M = 500                     # farthest neighbour, metres
EARTH_R_M = 6371000


def _cum(x):
    return np.concatenate([[0], np.cumsum(x)])


def add_labels(df):
    """empty_30/full_30 at t: any bikes==0 / slots==0 in (t, t+30 min]; NaN if < 2 snapshots there (full: or any NaN slots)."""
    ts = df.ts.dt.as_unit("ns").astype("int64").to_numpy()
    bikes, slots = df.bikes.to_numpy(), df.slots.to_numpy(float)
    empty, full = np.full(len(df), np.nan), np.full(len(df), np.nan)
    for idx in df.groupby(["network", "station_id"], sort=False).indices.values():
        idx = idx[np.argsort(ts[idx], kind="stable")]
        t = ts[idx]
        lo, hi = np.searchsorted(t, t, "right"), np.searchsorted(t, t + HORIZON.value, "right")
        few = hi - lo < 2
        z, sz, sn = _cum(bikes[idx] == 0), _cum(slots[idx] == 0), _cum(np.isnan(slots[idx]))
        empty[idx] = np.where(few, np.nan, (z[hi] - z[lo] > 0).astype(float))
        full[idx] = np.where(few | (sn[hi] - sn[lo] > 0), np.nan, (sz[hi] - sz[lo] > 0).astype(float))
    return df.assign(empty_30=empty, full_30=full)


def _lag(df, ideal, lo, hi, lo_open):
    """bikes now minus bikes at the same station's snapshot whose age is closest to `ideal` minutes within the
    age window (lo, hi] or [lo, hi]; ties go to the older snapshot; 0 if none qualifies."""
    left = pd.DataFrame({"network": df.network.to_numpy(), "station_id": df.station_id.to_numpy(),
                         "ts": df.ts.dt.as_unit("ns").array, "bikes": df.bikes.to_numpy(),
                         "_pos": np.arange(len(df))})
    left["key"] = left.ts - pd.Timedelta(minutes=ideal)
    left = left.sort_values("key")
    right = left[["network", "station_id", "ts", "bikes"]].rename(columns={"ts": "lag_ts", "bikes": "lag_bikes"})
    right = right.sort_values("lag_ts")
    cand = []
    for direction in ("backward", "forward"):
        m = pd.merge_asof(left, right, left_on="key", right_on="lag_ts", by=["network", "station_id"],
                          direction=direction).sort_values("_pos")
        age = ((m.ts - m.lag_ts) / pd.Timedelta(minutes=1)).to_numpy(float)
        ok = ((age > lo) if lo_open else (age >= lo)) & (age <= hi)
        cand.append((np.where(ok, np.abs(age - ideal), np.inf), (m.bikes - m.lag_bikes).to_numpy(float)))
    (bd, bv), (fd, fv) = cand
    return np.where(np.isfinite(bd) & (bd <= fd), bv, np.where(np.isfinite(fd), fv, 0.0))


def add_lags(df):
    """d10: closest to 10 min old within [5, 20] min; d30: closest to 30 min old within (20, 45] min."""
    return df.assign(d10=_lag(df, 10, 5, 20, lo_open=False), d30=_lag(df, 30, 20, 45, lo_open=True))


def neighbors(stations_df):
    """(network, station_id) -> ids of up to NB_K other stations of the same network within NB_RADIUS_M (haversine),
    nearest first, ties by id. The browser reads these lists from profiles.json instead of recomputing them."""
    out = {}
    for net, g in stations_df.groupby("network", sort=False):
        ids = g.station_id.astype(str).to_numpy()
        lat, lon = np.radians(g.lat.to_numpy(float)), np.radians(g.lon.to_numpy(float))
        h = (np.sin((lat[:, None] - lat[None, :]) / 2) ** 2
             + np.cos(lat[:, None]) * np.cos(lat[None, :]) * np.sin((lon[:, None] - lon[None, :]) / 2) ** 2)
        dist = 2 * EARTH_R_M * np.arcsin(np.sqrt(np.clip(h, 0, 1)))
        for i, sid in enumerate(ids):
            near = sorted((dist[i, j], ids[j]) for j in np.flatnonzero(dist[i] <= NB_RADIUS_M) if j != i)
            out[(net, sid)] = [s for _, s in near[:NB_K]]
    return out


def neighbor_features(df, profiles):
    """nb_fill, nb_empty, nb_full, nb_d10 for every row of `df` (which needs d10), from the station's profile `nb`
    list and the neighbours' snapshots at the same ts; a neighbour without one is left out. Neighbour cap and dock
    come from its profile, else max(1, bikes + slots) and not dock. No neighbour with data: nb_fill is the row's
    own fill, the others 0."""
    links = pd.DataFrame([(n, s, nb) for n, p in profiles.items() for s, sp in p.items() if s != "_default"
                          for nb in sp.get("nb", [])], columns=["network", "station_id", "nb_id"])
    rows = pd.DataFrame({"network": df.network.astype(str).to_numpy(), "station_id": df.station_id.astype(str).to_numpy(),
                         "ts": df.ts.to_numpy(), "_row": np.arange(len(df))})
    vals = rows[["network", "station_id", "ts"]].rename(columns={"station_id": "nb_id"}).assign(
        bikes=df.bikes.to_numpy(float), slots=df.slots.to_numpy(float), d10=df.d10.to_numpy(float))
    m = rows.merge(links, on=["network", "station_id"]).merge(vals, on=["network", "nb_id", "ts"])

    def prof_of(net, sid):
        return profiles.get(net, {}).get(sid)

    nb_prof = [prof_of(n, s) for n, s in zip(m.network, m.nb_id)]
    slots0 = m.slots.fillna(0).to_numpy()
    cap = np.array([p["cap"] if p else max(1.0, b + s) for p, b, s in zip(nb_prof, m.bikes, slots0)], float)
    dock = np.array([bool(p and p["dock"]) for p in nb_prof], bool)
    agg = pd.DataFrame({"_row": m._row, "nb_fill": np.clip(m.bikes / cap, 0, 1), "nb_empty": (m.bikes == 0) * 1.0,
                        "nb_full": (dock & (m.slots == 0).to_numpy()) * 1.0, "nb_d10": m.d10}).groupby("_row").mean()

    bikes, slots = df.bikes.to_numpy(float), df.slots.fillna(0).to_numpy(float)
    own = [prof_of(n, s) for n, s in zip(rows.network, rows.station_id)]
    own_cap = np.array([p["cap"] if p else max(1.0, b + s) for p, b, s in zip(own, bikes, slots)], float)
    out = pd.DataFrame({"nb_fill": np.clip(bikes / own_cap, 0, 1), "nb_empty": 0.0, "nb_full": 0.0, "nb_d10": 0.0})
    out.loc[agg.index, NEIGHBOR] = agg[NEIGHBOR].to_numpy()
    out.index = df.index
    return out


def build_profiles(train_df, stations_df):
    """Per network: `_default` hourly target rates and activity, and per station cap, dock, hourly rates and
    hourly activity (gaps → default). cap and dock use all training rows; a station missing from `stations_df`
    counts as virtual. A target's rates are the mean label at that local hour over the rows eligible for it
    (Decision 3): "empty" → bikes > 0; "full" → dock station with slots > 0. Activity: for consecutive snapshots of
    a station at most MAX_STEP apart, the bike change per minute, assigned to the later snapshot's local hour;
    `drift` is its mean, `turnover` the mean of its absolute value (rounded to 5 decimals)."""
    t = train_df.assign(hour=train_df.ts.dt.tz_convert(TZ).dt.hour,
                        cap=train_df.bikes + train_df.slots.fillna(0), nan_slots=train_df.slots.isna())
    st = t.groupby(["network", "station_id"]).agg(cap=("cap", "max"), nan_slots=("nan_slots", "any"))
    virtual = stations_df.set_index(["network", "station_id"]).virtual
    nb = neighbors(stations_df)
    st["dock"] = [not bool(virtual.get(k, True)) and not bool(ns) for k, ns in zip(st.index, st.nan_slots)]
    dock_row = st.dock.reindex(pd.MultiIndex.from_frame(t[["network", "station_id"]])).to_numpy(bool)
    t["empty_30"] = t.empty_30.where((t.bikes > 0).to_numpy())
    t["full_30"] = t.full_30.where(dock_row & (t.slots > 0).to_numpy())

    s = t.sort_values(["network", "station_id", "ts"])
    g = s.groupby(["network", "station_id"], sort=False)
    minutes = g.ts.diff() / pd.Timedelta(minutes=1)
    ok = (minutes <= MAX_STEP / pd.Timedelta(minutes=1)).to_numpy()        # a station's first row: NaN → False
    step = (g.bikes.diff() / minutes)[ok]
    s = s[ok].assign(drift=step, turnover=step.abs())

    cols = list(LABELS.values())
    rate = t.groupby(["network", "station_id", "hour"])[cols].mean()
    act = s.groupby(["network", "station_id", "hour"])[list(ACTIVITY)].mean().round(5)
    act_st = {k: v.droplevel([0, 1]) for k, v in act.groupby(level=[0, 1])}
    net_hour = t.groupby(["network", "hour"])[cols].mean().join(
        s.groupby(["network", "hour"])[list(ACTIVITY)].mean().round(5))
    net_all = t.groupby("network")[cols].mean().join(s.groupby("network")[list(ACTIVITY)].mean().round(5))
    hourly = {**LABELS, **{a: a for a in ACTIVITY}}
    out = {}
    for net in net_all.index:
        out[net] = {"_default": {
            name: net_hour.loc[net][col].reindex(range(24)).fillna(net_all.loc[net, col]).fillna(0.0).tolist()
            for name, col in hourly.items()}}
    empty_act = pd.DataFrame(columns=list(ACTIVITY), dtype=float)
    for (net, sid), row in st.iterrows():
        r = rate.loc[(net, sid)].join(act_st.get((net, sid), empty_act), how="left")
        default = out[net]["_default"]
        out[net][sid] = {
            "cap": int(max(1, row.cap)),
            "dock": bool(row.dock),
            "nb": nb.get((net, sid), []),
            **{name: r[col].reindex(range(24)).fillna(pd.Series(default[name])).tolist()
               for name, col in hourly.items()},
        }
    return out


def profile_features(bikes, slots, src, hour, target):
    """The profile-derived features: `base`, `drift`, `stock` and `dock_stock`. `src` holds one profile per row
    (a station's, or its network's `_default`), `hour` the local hour. stock = log(1 + bikes / turnover): about how
    many minutes the bikes last at the station's usual activity; dock_stock is the same for free docks."""
    h = hour.astype(int)
    base, drift, turnover = (np.array([p[key][i] for p, i in zip(src, h)], float) for key in (target, *ACTIVITY))
    turnover = np.maximum(turnover, TURNOVER_MIN)
    return {"base": base, "drift": drift, "stock": np.log1p(bikes / turnover), "dock_stock": np.log1p(slots / turnover)}


def oof_profile_features(df, stations_df, X, target, k=4):
    """X (built from `df`) with its profile-derived features recomputed from profiles of the other local days only:
    days are dealt into k interleaved folds and a row's profile comes from the folds it is not in. In-sample rates
    contain the row's own label (target leakage): the model learnt to trust `base` far too much and was
    overconfident on test days; activity of the row's own hour would also show the change it has to predict.
    Fewer than 2 days → X unchanged. Rows of a network missing from the other folds keep their values."""
    day = df.ts.dt.tz_convert(TZ).dt.date
    days = sorted(day.unique())
    k = min(k, len(days))
    X = X.copy()
    if k < 2:
        return X
    fold_df = day.map({d: i % k for i, d in enumerate(days)})
    fold = fold_df.loc[X.index].to_numpy()
    rows = df.loc[X.index]
    hour = rows.ts.dt.tz_convert(TZ).dt.hour.to_numpy()
    for f in range(k):
        p = build_profiles(df[fold_df != f], stations_df)
        mine = (fold == f) & rows.network.isin(list(p)).to_numpy()
        src = [p[n].get(s, p[n]["_default"]) for n, s in zip(rows.network[mine], rows.station_id[mine])]
        for col, v in profile_features(X.bikes[mine].to_numpy(), X.slots[mine].to_numpy(), src, hour[mine],
                                       target).items():
            X.loc[mine, col] = v
    return X


def build_matrix(df, weather_df, profiles, target):
    """Rows eligible for `target` ("empty": bikes > 0; "full": dock station with slots > 0) with a label.
    Unknown stations: cap = max(1, bikes + slots), base and activity from `_default`, not dock.
    Missing weather (no reading within 60 min before) → median of `weather_df`, or 0 if it has none."""
    label = LABELS[target]
    prof = [profiles[n].get(s) for n, s in zip(df.network, df.station_id)]
    eligible = df.bikes > 0 if target == "empty" else np.array([bool(p and p["dock"]) for p in prof]) & (df.slots > 0)
    keep = (eligible & df[label].notna()).to_numpy()
    d, prof = df[keep], [p for p, k in zip(prof, keep) if k]

    local = d.ts.dt.tz_convert(TZ)
    hour = (local.dt.hour + local.dt.minute / 60).to_numpy(float)
    bikes, slots = d.bikes.to_numpy(float), d.slots.fillna(0).to_numpy(float)
    cap = np.array([p["cap"] if p else max(1.0, b + s) for p, b, s in zip(prof, bikes, slots)], float)
    src = [p or profiles[n]["_default"] for p, n in zip(prof, d.network)]

    left = pd.DataFrame({"ts": d.ts.dt.as_unit("ns").array, "network": d.network.astype(str).array,
                         "_pos": np.arange(len(d))}).sort_values("ts")
    w = weather_df.assign(ts=weather_df.ts.dt.as_unit("ns"), network=weather_df.network.astype(str)).sort_values("ts")
    m = pd.merge_asof(left, w, on="ts", by="network", direction="backward",
                      tolerance=pd.Timedelta(minutes=60)).sort_values("_pos")
    med = weather_df[WEATHER].median().fillna(0.0)

    X = pd.DataFrame({
        "bikes": bikes, "slots": slots, "cap": cap, "fill": np.clip(bikes / cap, 0, 1),
        "d10": d.d10.to_numpy(float), "d30": d.d30.to_numpy(float),
        "hour_sin": np.sin(2 * np.pi * hour / 24), "hour_cos": np.cos(2 * np.pi * hour / 24),
        "is_weekend": (local.dt.day_of_week >= 5).to_numpy(float),
        **profile_features(bikes, slots, src, hour, target),
        **{c: m[c].fillna(med[c]).to_numpy(float) for c in WEATHER},
    }, index=d.index)[FEATURES]
    return X, d[label]
