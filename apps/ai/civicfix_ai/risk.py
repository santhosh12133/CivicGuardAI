"""How likely is a new complaint at the same spot within 90 days of a closure?

Learns only from the city's own closed complaints and looks only at what was
known on the day of the closure. Always tested on closures that are newer than
everything it learned from, as it would be used.
"""

import math
from dataclasses import dataclass

import lightgbm as lgb
import numpy as np
from scipy.spatial import cKDTree

WINDOW_DAYS = 90
SAME_SPOT_M = 50
AREA_M = 200
MIN_TRAIN = 2000  # closures; fewer give an unreliable model
MIN_REPEATS = 100

FEATURES = [
    "spot_90", "spot_365", "spot_1095", "area_90", "area_365", "days_since_last", "days_open",
    "month_sin", "month_cos", "same_day_area", "kind_year_rate", "category",
]


@dataclass
class Records:
    """One entry per complaint. Dates are days since 1970; closed is NaN while open."""

    lat: np.ndarray
    lon: np.ndarray
    filed: np.ndarray
    closed: np.ndarray
    category: np.ndarray  # small integers

    def __len__(self):
        return len(self.lat)

    def metres(self):
        middle = math.radians(float(np.mean(self.lat))) if len(self) else 0.0
        return np.column_stack([self.lat * 111_320, self.lon * 111_320 * math.cos(middle)])


PART = 3000  # complaints looked at together; keeps the memory small however large the city


def _neighbours(xy, category, wanted, radius):
    """Yields (i, j, metres) in parts: record i in `wanted`, record j within `radius`, of the same category."""
    for value in np.unique(category[wanted]):
        mine = np.flatnonzero(wanted & (category == value))
        all_ = np.flatnonzero(category == value)
        points = xy[all_]
        tree = cKDTree(points)
        for part in np.array_split(mine, max(1, -(-len(mine) // PART))):
            near = tree.query_ball_point(xy[part], radius)
            sizes = np.fromiter((len(n) for n in near), np.int64, len(near))
            if not sizes.sum():
                continue
            i = np.repeat(part, sizes)
            j = all_[np.concatenate([np.asarray(n, np.int64) for n in near if n])]
            keep = i != j
            i, j = i[keep], j[keep]
            yield i, j, np.hypot(xy[i, 0] - xy[j, 0], xy[i, 1] - xy[j, 1])


def build(records, wanted=None):
    """Features of the closed complaints, as known on the day each was closed.

    Returns (rows, X, y): y is 1 when the same problem was reported again there
    within 90 days, 0 when not, NaN when 90 days have not passed yet.
    """
    n = len(records)
    is_closed = ~np.isnan(records.closed)
    wanted = is_closed if wanted is None else wanted & is_closed
    xy = records.metres()
    closed, filed = records.closed, records.filed
    # Also needed: what became of the closures of the year before the wanted ones.
    asked = wanted
    if wanted.any():
        wanted = is_closed & (asked | (closed >= closed[asked].min() - WINDOW_DAYS - 365))
    col = {name: k for k, name in enumerate(FEATURES)}
    X = np.full((n, len(FEATURES)), np.nan)
    counts = {name: np.zeros(n) for name in ("spot_90", "spot_365", "spot_1095", "area_90", "area_365", "same_day_area")}
    again = np.zeros(n, bool)
    last = np.full(n, np.inf)

    for i, j, distance in _neighbours(xy, records.category, wanted, AREA_M):
        def add(name, keep):
            np.add.at(counts[name], i[keep], 1)

        spot = distance <= SAME_SPOT_M
        ago = closed[i] - filed[j]  # days between that complaint and this closure; below 0: later
        past = ago >= 0
        for days in (90, 365, 1095):
            add(f"spot_{days}", spot & past & (ago <= days))
        for days in (90, 365):
            add(f"area_{days}", past & (ago <= days))
        add("same_day_area", closed[i] == closed[j])
        again[i[spot & (ago < 0) & (ago >= -WINDOW_DAYS)]] = True
        # The newest earlier repair at the spot, seen from this complaint.
        gap = filed[i] - closed[j]
        earlier = spot & (gap >= 0)  # False where the other one is still open
        np.minimum.at(last, i[earlier], gap[earlier])

    for name, values in counts.items():
        X[:, col[name]] = values
    X[:, col["days_since_last"]] = np.where(np.isfinite(last), last, np.nan)
    X[:, col["days_open"]] = closed - filed
    angle = 2 * np.pi * (np.nan_to_num(closed) % 365.25) / 365.25
    X[:, col["month_sin"]], X[:, col["month_cos"]] = np.sin(angle), np.cos(angle)
    X[:, col["category"]] = records.category

    newest = np.nanmax(filed) if n else 0
    y = np.where(again, 1.0, 0.0)
    y[closed + WINDOW_DAYS > newest] = np.nan

    # How often repairs of this kind failed in the year before, counted only
    # from closures whose 90 days had already passed.
    rate = np.full(n, np.nan)
    for value in np.unique(records.category[wanted]):
        of_kind = np.flatnonzero(wanted & (records.category == value) & ~np.isnan(y))
        of_kind = of_kind[np.argsort(closed[of_kind], kind="stable")]
        days, total = closed[of_kind], np.concatenate([[0], np.cumsum(y[of_kind])])
        mine = np.flatnonzero(wanted & (records.category == value))
        high = np.searchsorted(days, closed[mine] - WINDOW_DAYS, "right")
        low = np.searchsorted(days, closed[mine] - WINDOW_DAYS - 365, "left")
        seen = np.maximum(high - low, 0)
        with np.errstate(invalid="ignore", divide="ignore"):
            rate[mine] = np.where(seen >= 50, (total[np.maximum(high, low)] - total[low]) / seen, np.nan)
    X[:, col["kind_year_rate"]] = rate

    rows = np.flatnonzero(asked)
    return rows, X[rows], y[rows]


def auc(y, score):
    order = np.argsort(score, kind="stable")
    ranks = np.empty(len(y))
    sorted_scores = score[order]
    starts = np.flatnonzero(np.r_[True, sorted_scores[1:] != sorted_scores[:-1]])
    ends = np.r_[starts[1:], len(y)]
    for a, b in zip(starts, ends):
        ranks[order[a:b]] = (a + b + 1) / 2
    positive = y == 1
    p, q = positive.sum(), (~positive).sum()
    return float((ranks[positive].sum() - p * (p + 1) / 2) / (p * q)) if p and q else float("nan")


def _calibrate(raw, y, bins=20):
    """Steps that never go down: raw score → the share that really came back."""
    order = np.argsort(raw)
    blocks = [[raw[part].max(), y[part].sum(), len(part)] for part in np.array_split(order, min(bins, len(order))) if len(part)]
    merged = []
    for block in blocks:
        merged.append(block)
        while len(merged) > 1 and merged[-2][1] / merged[-2][2] >= merged[-1][1] / merged[-1][2]:
            top = merged.pop()
            merged[-1] = [top[0], merged[-1][1] + top[1], merged[-1][2] + top[2]]
    return [[float(edge), float((hits + 1) / (count + 2))] for edge, hits, count in merged]


def _apply(steps, raw):
    edges = np.array([s[0] for s in steps])
    values = np.array([s[1] for s in steps])
    centres = np.r_[edges[0], (edges[1:] + edges[:-1]) / 2] if len(edges) > 1 else edges
    return np.interp(raw, centres, values)


def _measure(y, p):
    base = float(y.mean())
    order = np.argsort(-p, kind="stable")
    report = {"closures": int(len(y)), "repeat_rate": round(base, 4), "auc": round(auc(y, p), 4)}
    for share in (0.05, 0.10, 0.20):
        top = order[: max(1, int(len(y) * share))]
        name = f"top_{int(share * 100)}"
        report[name] = {"repeat_rate": round(float(y[top].mean()), 4), "found": round(float(y[top].sum() / max(1, y.sum())), 4)}
    report["brier"] = round(float(np.mean((p - y) ** 2)), 4)
    report["brier_base"] = round(base * (1 - base), 4)
    table = []
    for part in np.array_split(np.argsort(p), 10):
        table.append({"predicted": round(float(p[part].mean()), 3), "seen": round(float(y[part].mean()), 3), "closures": int(len(part))})
    report["calibration"] = table
    return report


PARAMS = {
    "objective": "binary", "learning_rate": 0.05, "num_leaves": 31, "min_data_in_leaf": 100,
    "feature_fraction": 0.9, "bagging_fraction": 0.8, "bagging_freq": 1, "lambda_l2": 5.0,
    "verbosity": -1, "seed": 7, "deterministic": True, "num_threads": 2,
}


class NotEnough(ValueError):
    pass


def train(records):
    """Learns from the oldest 70 % of closures, calibrates on the next 15 %, tests on the newest 15 %."""
    rows, X, y = build(records)
    known = ~np.isnan(y)
    X, y, closed = X[known], y[known], records.closed[rows][known]
    if len(y) < MIN_TRAIN or y.sum() < MIN_REPEATS or (y == 0).sum() < MIN_REPEATS:
        raise NotEnough(
            f"Needs at least {MIN_TRAIN} closed complaints with a position, {MIN_REPEATS} of them reported again; "
            f"there are {len(y)} and {int(y.sum())}."
        )
    first, second = np.quantile(closed, [0.70, 0.85], method="nearest")
    # What a closure turned into is only known 90 days later: leave that gap.
    fit = closed <= first - WINDOW_DAYS
    tune = (closed > first) & (closed <= second - WINDOW_DAYS)
    test = closed > second
    if min(fit.sum(), tune.sum(), test.sum()) < 200 or len(np.unique(y[fit])) < 2 or len(np.unique(y[tune])) < 2 or len(np.unique(y[test])) < 2:
        raise NotEnough("Too few closures in the newest months to test on. Send a file that goes further back or covers more wards.")

    data = lgb.Dataset(X[fit], y[fit], feature_name=FEATURES, categorical_feature=["category"], free_raw_data=False)
    check = lgb.Dataset(X[tune], y[tune], reference=data)
    booster = lgb.train(PARAMS, data, 600, valid_sets=[check], callbacks=[lgb.early_stopping(40, verbose=False)])
    steps = _calibrate(booster.predict(X[tune]), y[tune])
    p = _apply(steps, booster.predict(X[test]))
    metrics = _measure(y[test], p)
    # What a clerk could do with no model at all: most complaints first.
    metrics["count_only_auc"] = round(auc(y[test], X[test][:, FEATURES.index("spot_365")]), 4)
    metrics.update(
        learned_from=int(fit.sum()),
        test_from=int(closed[test].min()), test_to=int(closed[test].max()),
        # A closure above this is among the riskiest tenth.
        high=round(float(np.quantile(p, 0.90)), 4),
    )
    return {"features": FEATURES, "booster": booster.model_to_string(), "steps": steps, "metrics": metrics}


REASONS = {
    "spot_90": lambda v, X: f"{int(v)} earlier complaint{'s' if v != 1 else ''} within {SAME_SPOT_M} m in the last 90 days" if v >= 1 else None,
    "spot_365": lambda v, X: f"{int(v)} earlier complaint{'s' if v != 1 else ''} within {SAME_SPOT_M} m in the last year" if v >= 1 else None,
    "spot_1095": lambda v, X: f"{int(v)} earlier complaint{'s' if v != 1 else ''} within {SAME_SPOT_M} m in three years" if v >= 1 else None,
    "area_90": lambda v, X: f"{int(v)} complaints within {AREA_M} m in the last 90 days" if v >= 2 else None,
    "area_365": lambda v, X: f"{int(v)} complaints within {AREA_M} m in the last year" if v >= 2 else None,
    "days_since_last": lambda v, X: f"Reported again {int(v)} days after the last repair here" if not math.isnan(v) and v <= 365 else None,
    "days_open": lambda v, X: ("Closed on the day it was reported" if v <= 0 else f"Closed {int(v)} days after it was reported"),
    "month_sin": lambda v, X: "Time of the year it was closed",
    "month_cos": lambda v, X: "Time of the year it was closed",
    "same_day_area": lambda v, X: f"{int(v)} more complaints nearby closed on the same day" if v >= 1 else None,
    "kind_year_rate": lambda v, X: f"{round(v * 100)}% of repairs of this kind came back last year" if not math.isnan(v) else None,
    "category": lambda v, X: "Kind of problem",
}


def predict(model, records, wanted):
    booster = lgb.Booster(model_str=model["booster"])
    if booster.feature_name() != FEATURES:
        raise ValueError("This model was made by another version. Train it again.")
    rows, X, _ = build(records, wanted)
    if not len(rows):
        return rows, np.empty(0), []
    p = _apply(model["steps"], booster.predict(X))
    parts = booster.predict(X, pred_contrib=True)[:, :-1]
    reasons = []
    for values, part in zip(X, parts):
        said = []
        for k in np.argsort(-part):
            if part[k] <= 0.02 or len(said) == 3:
                break
            text = REASONS[FEATURES[k]](values[k], values)
            # Say "4 complaints within 50 m" once, not for three periods.
            family = FEATURES[k].split("_")[0]
            if text and all(family != f and text != t for f, t in said):
                said.append((family, text))
        reasons.append([t for _, t in said])
    return rows, p, reasons
