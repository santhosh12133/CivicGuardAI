# Evidence validation

A report is only useful if its photo was really taken at that place, recently. When a citizen submits a report with a photo, the API checks the photo's embedded metadata before saving anything. Code: [`apps/api/src/services/evidence.js`](../../apps/api/src/services/evidence.js), with the date rules in [`photoDate.js`](../../apps/api/src/utils/photoDate.js), the GPS rules in [`photoLocation.js`](../../apps/api/src/utils/photoLocation.js) and duplicates in [`duplicates.js`](../../apps/api/src/services/duplicates.js).

## Pipeline

```mermaid
flowchart TD
  up["Upload (multipart field 'image')"] --> type{"JPEG / PNG / GIF / WebP<br/>≤ 10 MB?"}
  type -- no --> r0["400 / 413"]
  type -- yes --> coords{"lat/lon valid?"}
  coords -- no --> r1["400 invalid coordinates"]
  coords -- yes --> exif["Read EXIF (ExifTool, 15 s timeout)"]
  exif -- unreadable --> r2["400 unable to read metadata"]
  exif --> meta{"Camera make/model,<br/>DateTimeOriginal or GPS present?"}
  meta -- no --> r3["400 no camera metadata"]
  meta -- yes --> date{"Capture date in<br/>DateTimeOriginal / CreateDate / GPSDateTime?"}
  date -- no --> r4["400 no date metadata"]
  date -- yes --> age{"Age check"}
  age -- "> 24 h old" --> r5["400 older than 24 hours"]
  age -- "> 15 min in future" --> r6["400 date in the future"]
  age -- "no timezone, plausible" --> flag1["needs_review"]
  age -- ok --> gps
  flag1 --> gps{"Photo GPS vs device GPS"}
  gps -- "> 200 m apart" --> r7["400 taken N m away"]
  gps -- "≤ 200 m" --> encode
  gps -- "photo has no GPS" --> dev["location: device only"] --> encode
  encode["Write the photo again as a JPEG<br/>≤ 2048 px, plus a thumbnail, no metadata"]
  encode -- "cannot be decoded" --> r8["400 could not be processed"]
  encode --> phash["Perceptual hash vs all stored photos"]
  phash -- "≥ 90 % similar" --> flag2["needs_review"] --> geo
  phash --> geo["Look up the address"] --> save["Save issue (Open) and evidence"]
```

Every rejection returns `400` with a `message` the app shows to the citizen, and the photo is deleted from disk and from the `photos` table (`withUpload` in `apps/api/src/middleware/upload.js`). Rejected photos are never kept or served.

## Rules

### 1. File type and size

Only `image/jpeg`, `image/png`, `image/gif` and `image/webp`, one file, at most 10 MB (`413` above that). Files get a server-generated name (`issue-<timestamp>-<random>.<ext>`); the client's file name is never used.

### 2. Metadata must exist

The photo must carry at least one of: camera make/model, `DateTimeOriginal`, or any GPS tag. Screenshots, images downloaded from the web and most edited images have none and are rejected.

### 3. Capture date: at most 24 hours old

Only dates embedded in the image count, in this order: `DateTimeOriginal`, `CreateDate`, `GPSDateTime`. Filesystem dates (`FileModifyDate` and similar) are ignored: they describe the copy the server just saved and would make every photo look new.

| Case | Result |
|---|---|
| Date with timezone, 0–24 h old | Accepted |
| More than 24 h old | Rejected |
| More than 15 minutes in the future (fast phone clocks are tolerated) | Rejected |
| Date without timezone | The real moment could be 14 h earlier to 12 h later. Rejected only if it is too old (or in the future) under **every** timezone; otherwise accepted and marked `needs_review` |

### 4. Location: within 200 metres

The photo's GPS position (from `GPSLatitude`/`GPSLongitude` with N/S/E/W references) is compared with the location the device reported, using the geodesic distance (`geolib`). More than 200 m apart is rejected, with the distance in the message.

Many photos have no usable GPS: gallery photos, cameras with location tags off, and phones that write `0,0` or a few leftover GPS tags instead. These are accepted, because rejecting or queueing them would affect too many honest reports, but the report records that its location comes only from the phone and the portal shows **Location unconfirmed** instead of **Verified**.

### 5. Duplicates: perceptual hash

A 64-bit perceptual hash (pHash, `image-hash`) of the photo is compared with every stored hash by Hamming distance. At 90 % similarity or more the report is still saved but marked `needs_review`, so staff can check whether it repeats an existing report. The hash is computed from a small copy, so that a large photo does not hold up other requests. If it can't be computed, the report is saved and marked `needs_review`.

Staff also see **possible duplicates** on the issue page: reports with a very similar photo, whatever their status, and unresolved reports of the same category within 50 m. Two people reporting the same spot is normal, so being nearby does not flag a report. Before sending, the app shows the citizen unresolved reports of the same category within 50 m and offers **I see this too** instead of a second report.

### 6. Metadata is removed before the photo is stored

Photos are public. After the checks the photo is decoded, turned upright and written again as a new JPEG of at most 2,048 px, with a 480 px copy for lists ([`photoProcessing.js`](../../apps/api/src/services/photoProcessing.js)). Nothing else in the original file survives: no GPS, capture time, phone model, serial numbers, owner name, embedded thumbnails or motion clips, and nothing hidden in a file that only claims to be a photo. A photo that can't be decoded is refused. Resolution photos from staff go through the same step. What the checks found is kept in `issues.evidence`, for staff only.

Photos stored by versions before this keep their size and format; their thumbnails are made the first time they are asked for.

### 7. Reverse geocoding (not a check)

The coordinates are turned into an address with OpenStreetMap Nominatim (cached for 24 hours, with retries). If it fails or `GEOCODING_ENABLED=false`, the address is `Location (lat, lon)`. It never blocks a report, and it runs after the checks so a rejected photo gets its answer at once.

## Review by staff

An issue gets `needs_review` when something could not be confirmed. `review_reasons` says what:

| Reason | Meaning |
|---|---|
| `time_zone_missing` | The capture date had no timezone, so the photo's age is approximate |
| `similar_photo` | The photo is at least 90 % similar to an existing one |
| `duplicate_check_failed` | The photo could not be compared with existing ones |
| `remote_photo` | A `photo_url` was sent instead of a file, so there is no metadata to check |
| `no_photo` | No photo was sent |
| `flagged_by_staff` | A staff member put the report back in the queue |

Staff find these with the **Needs review** filter (`GET /api/issues?needs_review=true`). The **Evidence** card on the issue page lists the reasons, when the photo was taken, how far from the spot, and possible duplicates. **Mark as reviewed** clears the flag and records who did it and when; **Send back for review** sets it again. Reviews are internal: citizens only see that a report is being checked.

The portal shows one of these for every report:

| Badge | When |
|---|---|
| Needs review | `needs_review` is set |
| Reviewed | A staff member checked it |
| Verified | The photo's own date and GPS were confirmed |
| Location unconfirmed | The date was confirmed, but the photo has no GPS |
| Not recorded | Reported before evidence was recorded; `npm run clean-photos -- --apply` fills it in where the photo still has its metadata |

## Known limitations

These are deliberate trade-offs or open items. They are also listed in the [threat model](../security/threat-model.md).

| Limitation | Why | Mitigation |
|---|---|---|
| EXIF can be edited by a determined user | Metadata is not cryptographically signed | Staff review; duplicate detection; reports are tied to an account |
| Photos **without usable GPS** pass the location check (device location is used instead) | Many gallery photos and some cameras omit GPS | Date and metadata checks still apply; staff see **Location unconfirmed** |
| The API accepts a report with no photo at all | Backward compatibility with older clients | Flagged `needs_review`; the Android app requires a photo before it submits |
| Duplicate search is linear in the number of issues | Simplicity | Fine for hundreds of thousands of issues ([scaling](overview.md#scaling-and-performance)) |

## Testing

`apps/api/test/integration/evidence.test.js` covers each rejection with real images (`test/fixtures/`, rewritten with ExifTool per test), stripped dates, future dates, distance, rejected-file clean-up, metadata removal and duplicates. `review.test.js` covers staff review and possible duplicates. `photoDate.test.js`, `photoLocation.test.js` and `photoProcessing.test.js` (unit) cover timezones, GPS formats and re-encoding. The Android end-to-end flow `03-report-issue` submits a real camera-stamped photo through the whole pipeline.
