# CivicFix helper service

Three jobs that Python's libraries do well: hiding faces and number plates, comparing two photos, and predicting which repairs are reported again. The API calls it on the internal network; it keeps no data and works without a graphics card. CivicFix runs without it, only without these three.

What it can and cannot do, with measured results: [City records](../../docs/architecture/city-records.md).

| Endpoint | In | Out |
|---|---|---|
| `GET /health` | | `{"status":"ok"}` once the models are loaded |
| `POST /v1/photos/hide` | `photo` | The photo with faces and plates hidden (`X-Faces`, `X-Plates`), or `204` when there was nothing to hide |
| `POST /v1/photos/compare` | `older`, `newer` | `same_place`, what changed as boxes (parts of the newer photo) and `changed_share` |
| `POST /v1/risk/train` | Complaints as columns | A model as text, its test results, and the chances for the closures asked for |
| `POST /v1/risk/score` | The model and complaints | Chances with reasons |

All but `/health` need `Authorization: Bearer <AI_KEY>`.

## Run and test

```bash
cd apps/ai
python3.13 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
python get_models.py                 # 25 MB from OpenCV's model zoo, a fixed version, checked by SHA-256
AI_KEY=at-least-24-random-characters uvicorn civicfix_ai.server:app --port 8801
python -m pytest -q
```

Give the API `HELPER_URL=http://127.0.0.1:8801` and the same key as `HELPER_KEY`.

## Memory and time

Loading takes a few seconds. Measured on two CPU cores: hiding 0.1 to 1.5 s per photo, comparing 2 s, learning from 320,000 complaints 24 s. Peak memory about 1 GB with photos and learning at once; the container is limited to 1.5 GB. One photo job and one learning job run at a time.

## Licences

The models are downloaded when the image is built and are not in this repository: YuNet (MIT), NanoDet, PP-OCRv3 and CRNN (Apache 2.0) from the [OpenCV model zoo](https://github.com/opencv/opencv_zoo). `tests/face.jpg` is NASA's portrait of Eileen Collins, in the public domain.
