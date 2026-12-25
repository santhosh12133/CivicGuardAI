"""The HTTP side. Only the CivicFix API talks to it, inside the server's own network.

Keeps nothing: photos and records are used in memory for one request.
"""

import hmac
import logging
import os
import threading

import numpy as np
from fastapi import Depends, FastAPI, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from . import photos, risk

log = logging.getLogger("civicfix_ai")
KEY = os.environ.get("AI_KEY", "")
if len(KEY) < 24:
    raise SystemExit("AI_KEY must be set to at least 24 characters, the same as for the API.")

MAX_PHOTO = 12 * 1024 * 1024
MAX_BODY = 400 * 1024 * 1024

app = FastAPI(title="CivicFix helper", docs_url=None, redoc_url=None, openapi_url=None)
# One heavy job at a time each: the server is small and shared with the API.
photo_turn = threading.Semaphore(1)
risk_turn = threading.Semaphore(1)
_finder = None
_finder_lock = threading.Lock()


def finder():
    global _finder
    with _finder_lock:
        if _finder is None:
            _finder = photos.Finder()
    return _finder


def allowed(request: Request):
    given = request.headers.get("authorization", "")
    if not hmac.compare_digest(given.encode(), f"Bearer {KEY}".encode()):
        raise HTTPException(401, "Not allowed")
    if int(request.headers.get("content-length") or 0) > MAX_BODY:
        raise HTTPException(413, "Too large")


@app.exception_handler(photos.NotAPhoto)
def not_a_photo(_request, error):
    return JSONResponse({"detail": str(error)}, 422)


@app.exception_handler(risk.NotEnough)
def not_enough(_request, error):
    return JSONResponse({"detail": str(error), "code": "not_enough"}, 422)


@app.get("/health")
def health():
    finder()
    return {"status": "ok"}


def _read(file):
    data = file.file.read(MAX_PHOTO + 1)
    if len(data) > MAX_PHOTO:
        raise HTTPException(413, "Photo too large")
    return data


@app.post("/v1/photos/hide", dependencies=[Depends(allowed)])
def hide(photo: UploadFile):
    data = _read(photo)
    with photo_turn:
        out, faces, plates = photos.hide(finder(), data)
    counts = {"X-Faces": str(faces), "X-Plates": str(plates)}
    if out is None:
        return Response(status_code=204, headers=counts)
    return Response(out, media_type="image/jpeg", headers=counts)


@app.post("/v1/photos/compare", dependencies=[Depends(allowed)])
def compare(old: UploadFile, new: UploadFile):
    first, second = _read(old), _read(new)
    with photo_turn:
        return photos.compare(first, second)


class Columns(BaseModel):
    """One value per complaint. Days are counted from 1 January 1970."""

    lat: list[float]
    lon: list[float]
    filed: list[int]
    closed: list[int | None]
    category: list[int]

    def records(self):
        sizes = {len(x) for x in (self.lat, self.lon, self.filed, self.closed, self.category)}
        if len(sizes) != 1:
            raise HTTPException(422, "The columns have different lengths")
        closed = np.array([np.nan if x is None else x for x in self.closed], float)
        filed = np.array(self.filed, float)
        closed[closed < filed] = np.nan
        return risk.Records(np.array(self.lat, float), np.array(self.lon, float), filed, closed, np.array(self.category, int))


class Score(BaseModel):
    model: dict
    records: Columns
    wanted: list[int] = Field(max_length=2_000_000)


@app.post("/v1/risk/train", dependencies=[Depends(allowed)])
def train(columns: Columns):
    with risk_turn:
        return risk.train(columns.records())


@app.post("/v1/risk/score", dependencies=[Depends(allowed)])
def score(body: Score):
    records = body.records.records()
    wanted = np.zeros(len(records), bool)
    places = np.array(body.wanted, int)
    if len(places) and (places.min() < 0 or places.max() >= len(records)):
        raise HTTPException(422, "wanted points outside the records")
    wanted[places] = True
    with risk_turn:
        try:
            rows, p, reasons = risk.predict(body.model, records, wanted)
        except (KeyError, ValueError) as error:
            raise HTTPException(422, f"The model can't be used: {error}") from error
    return {"rows": rows.tolist(), "risk": [round(float(x), 4) for x in p], "reasons": reasons}
