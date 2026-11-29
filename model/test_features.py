import math

import numpy as np
import pandas as pd

from model.features import (FEATURES, add_labels, add_lags, build_matrix, build_profiles, neighbor_features, neighbors,
                            oof_profile_features)

T0 = pd.Timestamp("2026-11-16 07:00", tz="UTC")


def snap(minutes, bikes, slots=None, station="s", network="n"):
    return pd.DataFrame({
        "ts": [T0 + pd.Timedelta(minutes=m) for m in minutes],
        "network": network,
        "station_id": station,
        "bikes": bikes,
        "slots": np.array([np.nan if v is None else v for v in slots] if slots else [np.nan] * len(minutes), float),
    })


def stations_df(**virtual_by_station):
    return pd.DataFrame({
        "network": "n",
        "station_id": list(virtual_by_station),
        "name": list(virtual_by_station),
        "lat": 47.5,
        "lon": 19.0,
        "virtual": list(virtual_by_station.values()),
    })


def weather_df():
    return pd.DataFrame({
        "ts": pd.Series([], dtype="datetime64[ns, UTC]"),
        "network": pd.Series([], dtype=str),
        "temp": pd.Series([], dtype=float),
        "precip": pd.Series([], dtype=float),
        "wind": pd.Series([], dtype=float),
    })


def test_empty_label_sees_zero_inside_30_min_only():
    df = add_labels(snap([0, 10, 20, 30, 40, 50], [3, 2, 1, 1, 0, 0]))
    assert df.empty_30.tolist()[:3] == [0.0, 1.0, 1.0]      # zero at +40 is outside t=0's window


def test_label_is_nan_when_window_has_fewer_than_two_snapshots():
    df = add_labels(snap([0, 10, 90, 100, 110], [3, 0, 3, 3, 3]))
    assert math.isnan(df.empty_30[0]) and math.isnan(df.empty_30[1])
    assert df.empty_30[2] == 0.0


def test_full_label_nan_when_slots_unknown():
    df = add_labels(snap([0, 10, 20, 30], [3, 3, 3, 3], slots=[None] * 4))
    assert df.full_30.isna().all()


def test_irregular_lags_pick_closest_in_window_else_zero():
    df = add_lags(snap([0, 12, 31, 100], [10, 8, 5, 5]))
    assert df.d10.tolist() == [0, -2, -3, 0]                # 31→12 is 19 min old: inside [5,20]
    assert df.d30.tolist() == [0, 0, -5, 0]


def test_lags_do_not_cross_stations():
    df = add_lags(pd.concat([snap([0, 10], [9, 9], station="a"), snap([0, 10], [1, 1], station="b")]))
    assert df.d10.tolist() == [0, 0, 0, 0]


def test_profile_cap_dock_and_default_fallback():
    train = add_labels(pd.concat([
        snap([0, 10, 20, 30], [0, 0, 1, 1], slots=[5, 5, 4, 4], station="dock"),
        snap([0, 10, 20, 30], [2, 2, 2, 2], slots=[None] * 4, station="free"),
    ]))
    p = build_profiles(train, stations_df(dock=False, free=False))["n"]
    assert p["dock"]["cap"] == 5 and p["dock"]["dock"] is True
    assert p["free"]["dock"] is False
    assert len(p["_default"]["empty"]) == 24
    assert p["dock"]["empty"][3] == p["_default"]["empty"][3]   # hour with no rows falls back


def test_matrix_keeps_only_transition_rows_and_feature_order():
    df = add_lags(add_labels(snap(list(range(0, 80, 10)), [2, 1, 0, 0, 1, 2, 2, 2], slots=[3] * 8)))
    X, y = build_matrix(df, weather_df(), build_profiles(df, stations_df(s=False)), "empty")
    assert list(X.columns) == FEATURES
    assert (X.bikes > 0).all()                  # rows already empty are excluded
    assert not y.isna().any() and not X.isna().any().any()


def test_full_matrix_excludes_non_dock_stations():
    df = add_lags(add_labels(snap(list(range(0, 80, 10)), [2] * 8, slots=[1] * 8)))
    X, _ = build_matrix(df, weather_df(), build_profiles(df, stations_df(s=True)), "full")
    assert len(X) == 0                          # station is virtual


def test_profile_rates_use_only_eligible_rows():
    train = add_labels(pd.concat([
        snap([0, 10, 20, 30, 40, 50], [0, 0, 1, 1, 1, 1], slots=[5, 5, 4, 4, 4, 4], station="d"),
        snap([0, 10, 20, 30, 40, 50], [2] * 6, slots=[1, 1, 0, 0, 0, 0], station="v"),
    ]))
    p = build_profiles(train, stations_df(d=False, v=True))["n"]
    assert p["d"]["empty"][8] == 0.0            # all labelled rows: 0.25; rows with bikes > 0: 0.0
    assert p["_default"]["full"][8] == 0.0      # virtual station's full labels do not count


def test_station_missing_from_station_list_is_not_dock():
    df = add_lags(add_labels(pd.concat([
        snap(list(range(0, 80, 10)), [2] * 8, slots=[1, 1, 0, 0, 1, 1, 0, 0], station="gone"),
        snap(list(range(0, 80, 10)), [2] * 8, slots=[3] * 8, station="listed"),
    ])))
    p = build_profiles(df, stations_df(listed=True))
    assert p["n"]["gone"]["dock"] is False      # complete slots, but absent from stations/<network>.json
    X, _ = build_matrix(df, weather_df(), p, "full")
    assert len(X) == 0


def test_oof_profile_features_never_use_the_rows_own_day():
    minutes = [0, 10, 20, 30, 40, 50]
    df = add_lags(add_labels(pd.concat([
        snap(minutes, [1, 0, 1, 1, 1, 1], slots=[5] * 6),                  # day 1, 08:00 local: empty rate 1/3
        snap([1440 + m for m in minutes], [2] * 6, slots=[4] * 6),          # day 2, same hour: never empty, no change
    ], ignore_index=True)))
    st = stations_df(s=False)
    X, _ = build_matrix(df, weather_df(), build_profiles(df, st), "empty")
    assert np.allclose(X.base, 1 / 7)                   # in-sample: 1 positive in 3 + 4 labelled rows
    oof = oof_profile_features(df, st, X, "empty")
    day1 = (df.ts.loc[X.index] < T0 + pd.Timedelta(days=1)).to_numpy()
    assert np.allclose(oof.base[day1], 0.0) and np.allclose(oof.base[~day1], 1 / 3)
    # day 1 steps: -1, +1, 0, 0, 0 bikes per 10 min -> turnover 0.04/min, drift 0; day 2: turnover 0 -> floor 0.01
    assert np.allclose(oof.drift, 0.0)
    assert np.allclose(oof.stock[day1], np.log1p(oof.bikes[day1] / 0.01))
    assert np.allclose(oof.stock[~day1], np.log1p(oof.bikes[~day1] / 0.04))
    assert np.allclose(oof.dock_stock[~day1], np.log1p(oof.slots[~day1] / 0.04))
    assert oof.index.equals(X.index) and list(oof.columns) == FEATURES
    assert (oof.drop(columns=["base", "drift", "stock", "dock_stock"]) == X.drop(
        columns=["base", "drift", "stock", "dock_stock"])).all().all()


def test_profile_activity_ignores_gaps_and_falls_back_to_default():
    train = add_labels(pd.concat([
        snap([0, 10, 50], [5, 3, 9], slots=[1, 3, 0], station="a"),           # the 40-minute gap is not a step
        snap([0, 10], [2, 2], slots=[1, 1], station="b"),
    ]))
    p = build_profiles(train, stations_df(a=False, b=False))["n"]
    assert p["a"]["drift"][8] == -0.2 and p["a"]["turnover"][8] == 0.2
    assert p["b"]["turnover"][8] == 0.0
    assert p["_default"]["turnover"][8] == 0.1 and p["a"]["turnover"][3] == p["_default"]["turnover"][3]


M_PER_DEG_LAT = 6371000 * math.pi / 180


def located(rows):
    """stations_df rows from (network, station_id, metres north of 47.5 N)."""
    return pd.DataFrame([{"network": n, "station_id": sid, "name": sid, "lat": 47.5 + m / M_PER_DEG_LAT, "lon": 19.0,
                          "virtual": False} for n, sid, m in rows])


def test_neighbors_nearest_within_radius_ties_by_id():
    st = located([("n", "a", 0), ("n", "d", 200), ("n", "c", 200), ("n", "b", 100), ("n", "e", 300), ("n", "far", 900),
                  ("o", "x", 50)])
    nb = neighbors(st)
    assert nb[("n", "a")] == ["b", "c", "d"]        # 3 nearest; c before d at the same distance; e is 4th
    assert nb[("n", "far")] == []                   # nearest (e) is 600 m away: outside 500 m
    assert "x" not in nb[("n", "a")]                # never another network
    assert nb[("o", "x")] == []


def test_neighbor_features_same_ts_and_fallback():
    df = add_lags(pd.concat([
        snap([0, 10], [5, 5], slots=[5, 5], station="a"),
        snap([0, 10], [0, 2], slots=[10, 8], station="b"),
        snap([0], [10], slots=[0], station="c"),               # missing at minute 10
        snap([0, 10], [3, 3], slots=[1, 1], station="z", network="m"),
    ], ignore_index=True))
    st = located([("n", "a", 0), ("n", "b", 10), ("n", "c", 20), ("m", "z", 0)])
    profiles = build_profiles(add_labels(df), st)
    assert profiles["n"]["a"]["nb"] == ["b", "c"]
    f = neighbor_features(df, profiles)
    a0, a1 = df.index[(df.station_id == "a")]
    assert f.loc[a0].tolist() == [0.5, 0.5, 0.5, 0.0]      # b 0/10 and c 10/10 (no free dock)
    assert f.loc[a1].tolist() == [0.2, 0.0, 0.0, 2.0]      # c has no snapshot: only b, which gained 2 bikes
    z0 = df.index[df.station_id == "z"][0]
    assert f.loc[z0].tolist() == [0.75, 0.0, 0.0, 0.0]     # no neighbour: own fill 3/4, the rest 0
