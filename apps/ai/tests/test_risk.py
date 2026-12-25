import json

import numpy as np
import pytest

from civicfix_ai import risk


def city(places=900, days=1500, seed=1):
    """A made-up city where repairs at one place in five usually fail within weeks."""
    rng = np.random.default_rng(seed)
    lat0, lon0 = 12.9 + rng.uniform(0, 0.15, places), 77.5 + rng.uniform(0, 0.15, places)
    weak = np.arange(places) % 5 == 0
    rows = []
    for k in range(places):
        day = rng.uniform(0, 200)
        while day < days:
            closed = day + rng.integers(1, 15)
            rows.append((lat0[k] + rng.normal(0, 5e-5), lon0[k] + rng.normal(0, 5e-5), day, closed, k))
            day = closed + (rng.uniform(5, 80) if weak[k] and rng.random() < 0.85 else rng.uniform(120, 700))
    rows = np.array(sorted(rows, key=lambda r: r[2]))
    filed, closed = np.floor(rows[:, 2]) + 18000, np.floor(rows[:, 3]) + 18000
    return risk.Records(rows[:, 0], rows[:, 1], filed, closed, np.zeros(len(rows), int)), weak[rows[:, 4].astype(int)]


@pytest.fixture(scope="module")
def trained():
    records, weak = city()
    return records, weak, risk.train(records)


def test_finds_the_places_where_repairs_fail(trained):
    records, weak, model = trained
    metrics = model["metrics"]
    assert metrics["auc"] > 0.8
    assert metrics["top_10"]["repeat_rate"] > 1.6 * metrics["repeat_rate"]
    assert metrics["brier"] < metrics["brier_base"]
    wanted = records.filed > records.filed.max() - 200
    rows, p, reasons = risk.predict(model, records, wanted)
    assert len(rows) == len(p) == len(reasons) == wanted.sum()
    assert ((p > 0) & (p < 1)).all()
    assert p[weak[rows]].mean() > 2 * p[~weak[rows]].mean()
    assert all(len(r) <= 3 for r in reasons)
    assert any("earlier complaint" in text for r in reasons for text in r)


def test_the_model_survives_being_stored_as_json(trained):
    records, _, model = trained
    wanted = np.zeros(len(records), bool)
    wanted[-50:] = True
    before = risk.predict(model, records, wanted)[1]
    after = risk.predict(json.loads(json.dumps(model)), records, wanted)[1]
    assert np.array_equal(before, after)


def test_the_future_is_never_used(trained):
    """What is known on the day of a closure must not change when later complaints arrive."""
    records, _, _ = trained
    until = np.quantile(records.filed, 0.6)
    early = records.filed <= until
    cut = risk.Records(*(getattr(records, f)[early].copy() for f in ("lat", "lon", "filed", "closed", "category")))
    cut.closed[cut.closed > until] = np.nan
    rows, X, _ = risk.build(cut)
    full_rows, full_X, _ = risk.build(records)
    place = {r: k for k, r in enumerate(full_rows)}
    index = np.flatnonzero(early)
    same = full_X[[place[index[r]] for r in rows]]
    # "Nearby closed the same day" and the distance scale move by rounding only.
    np.testing.assert_allclose(X, same, equal_nan=True)


def test_scoring_a_few_sees_the_same_as_learning_from_all(trained):
    """The inputs of a closure must not depend on which others are scored with it."""
    records, _, _ = trained
    rows, X, y = risk.build(records)
    few = np.zeros(len(records), bool)
    few[rows[-40:]] = True
    some_rows, some_X, some_y = risk.build(records, few)
    assert (some_rows == rows[-40:]).all()
    np.testing.assert_array_equal(some_X, X[-40:])
    np.testing.assert_array_equal(some_y, y[-40:])
    assert not np.isnan(some_X[:, risk.FEATURES.index("kind_year_rate")]).any()


def test_parts_do_not_change_the_answer(trained, monkeypatch):
    records, _, _ = trained
    before = risk.build(records)
    monkeypatch.setattr(risk, "PART", 37)
    for a, b in zip(before, risk.build(records)):
        np.testing.assert_array_equal(a, b)


def test_labels():
    # One spot: closed on day 10, again on day 50; closed on day 60, then nothing.
    records = risk.Records(np.full(4, 12.97), np.array([77.59, 77.59, 77.59, 77.70]), np.array([0.0, 50, 400, 499]),
                           np.array([10.0, 60, 410, 505]), np.zeros(4, int))
    rows, X, y = risk.build(records)
    assert y[0] == 1 and y[1] == 0 and np.isnan(y[2]) and np.isnan(y[3])
    names = risk.FEATURES
    assert X[1][names.index("spot_90")] == 1
    assert X[1][names.index("days_since_last")] == 40


def test_too_little_to_learn_from():
    records, _ = city(places=60)
    with pytest.raises(risk.NotEnough, match="at least 2000"):
        risk.train(records)


def test_too_short_a_time_to_learn_from():
    records, _ = city(places=3000, days=260)
    with pytest.raises(risk.NotEnough):
        risk.train(records)


def test_auc():
    assert risk.auc(np.array([0, 0, 1, 1]), np.array([0.1, 0.2, 0.3, 0.4])) == 1
    assert risk.auc(np.array([0, 1, 0, 1]), np.array([0.5, 0.5, 0.5, 0.5])) == 0.5


def test_calibration_never_goes_down():
    rng = np.random.default_rng(3)
    raw = rng.random(4000)
    y = (rng.random(4000) < raw ** 2).astype(float)
    steps = risk._calibrate(raw, y)
    values = [v for _, v in steps]
    assert values == sorted(values)
    assert abs(risk._apply(steps, np.array([0.9]))[0] - 0.81) < 0.08
