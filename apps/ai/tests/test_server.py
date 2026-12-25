import os

import pytest
from fastapi.testclient import TestClient

from civicfix_ai.server import app
from test_photos import ground, jpeg, plate, road
from test_risk import city

KEY = {"Authorization": f"Bearer {os.environ['AI_KEY']}"}


@pytest.fixture(scope="module")
def client():
    return TestClient(app)


def test_health_needs_no_key(client):
    assert client.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}, {"Authorization": "Bearer ü".encode()}])
def test_everything_else_does(client, headers):
    for path in ("/v1/photos/hide", "/v1/photos/compare", "/v1/risk/train", "/v1/risk/score"):
        assert client.post(path, headers=headers).status_code == 401


def test_hide(client):
    image = road()
    image[100:190, 300:720] = plate()
    reply = client.post("/v1/photos/hide", headers=KEY, files={"photo": ("a.jpg", jpeg(image))})
    assert reply.status_code == 200 and reply.headers["x-plates"] == "1"
    assert reply.content[:2] == b"\xff\xd8"
    assert client.post("/v1/photos/hide", headers=KEY, files={"photo": ("a.jpg", jpeg(ground(1)))}).status_code == 204
    assert client.post("/v1/photos/hide", headers=KEY, files={"photo": ("a.jpg", b"nothing")}).status_code == 422


def test_compare(client):
    files = {"old": ("a.jpg", jpeg(ground(1))), "new": ("b.jpg", jpeg(ground(1)))}
    assert client.post("/v1/photos/compare", headers=KEY, files=files).json()["same_place"] is True


def test_train_and_score(client):
    records, _ = city()
    columns = {
        "lat": records.lat.tolist(), "lon": records.lon.tolist(), "filed": records.filed.astype(int).tolist(),
        "closed": [int(x) for x in records.closed], "category": records.category.tolist(),
    }
    columns["closed"][-1] = None
    model = client.post("/v1/risk/train", headers=KEY, json=columns).json()
    assert model["metrics"]["auc"] > 0.8
    last = len(records) - 1
    reply = client.post("/v1/risk/score", headers=KEY, json={"model": model, "records": columns, "wanted": [last - 1, last]}).json()
    assert reply["rows"] == [last - 1]  # the last one is still open
    assert 0 < reply["risk"][0] < 1
    assert client.post("/v1/risk/score", headers=KEY, json={"model": {}, "records": columns, "wanted": [0]}).status_code == 422
    assert client.post("/v1/risk/score", headers=KEY, json={"model": model, "records": columns, "wanted": [last + 1]}).status_code == 422
    few = {name: values[:50] for name, values in columns.items()}
    reply = client.post("/v1/risk/train", headers=KEY, json=few)
    assert reply.status_code == 422 and reply.json()["code"] == "not_enough"
    columns["lat"].append(1.0)
    assert client.post("/v1/risk/train", headers=KEY, json=columns).status_code == 422


def test_an_empty_city(client):
    empty = {name: [] for name in ("lat", "lon", "filed", "closed", "category")}
    assert client.post("/v1/risk/train", headers=KEY, json=empty).status_code == 422
