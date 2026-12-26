# API reference

The CivicFix REST API, used by the admin portal and the Android app.

- **Base URL:** `<API URL>/api` (for example `https://civicfix-api.example.com/api`; locally `http://localhost:5000/api`)
- **Format:** JSON request and response bodies (`Content-Type: application/json`), except issue create/update with a photo, which use `multipart/form-data`
- **Auth:** `Authorization: Bearer <access token>` (see [§2](#2-authentication))
- **Times:** ISO 8601 in UTC; **IDs:** UUIDs

## 1. Endpoint summary

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/health` | Public | Liveness + database check (no `/api` prefix) |
| GET | `/uploads/:name` | Public | Photo bytes; `?size=thumb` for the small copy (no `/api` prefix) |
| GET | `/api/auth/providers` | Public | Which sign-in methods are enabled |
| POST | `/api/auth/register` | Public | Create a citizen account |
| POST | `/api/auth/login` | Public | Sign in with email + password |
| POST | `/api/auth/refresh` | Refresh token | New access + refresh token |
| POST | `/api/auth/logout` | Refresh token or signed in | End this session |
| POST | `/api/auth/logout-all` | Signed in | End every session |
| GET | `/api/auth/me` | Signed in | Current user |
| POST | `/api/auth/change-password` | Signed in | Change or set a password |
| POST | `/api/auth/password/forgot` | Public | Email a reset code |
| POST | `/api/auth/password/reset` | Public | Reset with the code |
| POST | `/api/auth/otp/request` | Public | SMS a sign-in code |
| POST | `/api/auth/otp/verify` | Public | Sign in / sign up with the code |
| GET | `/api/auth/google/start` | Public (browser) | Begin Google sign-in |
| GET | `/api/auth/google/callback` | Google redirect | Finish Google sign-in |
| POST | `/api/auth/google/exchange` | Public | Swap the hand-over code for tokens |
| GET | `/api/auth/users` | Admin | List accounts |
| POST | `/api/auth/staff` | Admin | Create a staff/admin account |
| PATCH | `/api/auth/users/:id` | Admin | Change a role |
| POST | `/api/auth/users/:id/reset-password` | Admin | Issue a temporary password |
| GET | `/api/account/export` | Signed in | Everything stored about the signed-in person |
| POST | `/api/account/export-link` | Signed in | One-time link to the same file |
| GET | `/api/account/export/:code` | The link's code | Download it |
| DELETE | `/api/account` | Citizen | Delete the signed-in person's account |
| GET | `/api/notifications` | Signed in | The person's notifications |
| GET | `/api/notifications/unread` | Signed in | How many are unread |
| POST | `/api/notifications/read` | Signed in | Mark some or all as read |
| GET | `/api/issues` | Public (richer when signed in) | List, search and page through issues |
| GET | `/api/issues/counts` | Public | Totals per status for the same filters |
| GET | `/api/issues/map` | Public | Positions of the matching issues |
| GET | `/api/issues/nearby` | Public | Unresolved issues around a point |
| GET | `/api/issues/export.csv` | Staff, admin | The filtered list as a spreadsheet |
| GET | `/api/issues/categories` | Public | Category list |
| GET | `/api/issues/stats` | Staff, admin | Dashboard statistics and daily trends |
| GET | `/api/issues/assignees` | Staff, admin | People issues can be assigned to |
| GET | `/api/issues/:id` | Public (richer when signed in) | Issue with timeline |
| POST | `/api/issues` | Signed in | Report an issue |
| POST, DELETE | `/api/issues/:id/support` | Signed in | "I see this too", or not any more |
| PUT | `/api/issues/:id` | Staff, admin | Update status, category, note, photo, priority, assignee, due date |
| DELETE | `/api/issues/:id` | Admin | Delete an issue and its photos |
| POST | `/api/issues/:id/repair-answer` | The reporter and supporters | "Is it really fixed?" |
| POST | `/api/issues/:id/repair-checks` | Staff, admin | Plan another visit to a repair |
| GET, POST | `/api/issues/:id/notice` | Staff, admin | Draft a notice to whoever must act; record that it was sent |
| GET | `/api/repair-checks` | Staff, admin | Visits that are due, upcoming or done |
| GET | `/api/repair-checks/counts` | Staff, admin | How many are due and upcoming |
| GET | `/api/repair-checks/parties` | Staff, admin | Contractors and agencies named before |
| POST | `/api/repair-checks/:id/result` | Staff, admin | Record what a visit found |
| POST, PUT | `/api/issues/:id/handover` | Staff, admin | Pass an issue to another agency; add their number |
| POST | `/api/issues/:id/handover/confirm`, `/return` | Staff, admin | They repaired it (with a photo), or sent it back |
| POST | `/api/issues/compare-photos` | Staff, admin | Is it the same spot, and what has changed? |
| GET, POST, PUT | `/api/city/…` | Staff, admin | The city's own files and what follows from them ([below](#city-records)) |
| GET, POST, PUT | `/api/trials/…` | Staff, admin | Ward trials ([below](#ward-trials)) |
| GET | `/api/audit` | Admin | Who did what in the portal |

## 2. Authentication

Protected endpoints use:

```http
Authorization: Bearer <access token>
```

Every successful sign-in returns two tokens:

| Token | Lifetime | Use |
|---|---|---|
| `token` (access) | `ACCESS_TOKEN_TTL`, default 15 minutes | Sent on every request |
| `refreshToken` | `REFRESH_TOKEN_DAYS`, default 30 days | Sent only to `POST /api/auth/refresh` to get a new pair |

Each access token belongs to a server-side session. Signing out, changing or resetting a password, or an admin resetting it ends sessions immediately; a token of an ended session gets `401` with `code: "SESSION_ENDED"`. An expired access token gets `401` with `code: "TOKEN_EXPIRED"` — the admin portal and app then call `/refresh` once and retry. Refresh tokens rotate: each renewal returns a new one. The one just replaced works for two more minutes, so a client that lost the reply can ask again. Any older one is treated as stolen and ends every session of that account. Only a `401` from `/refresh` means that the session is over; after a lost connection or a `5xx`, keep the tokens and try again later.

Five wrong passwords in a row lock the account for 15 minutes (`429`, `code: "ACCOUNT_LOCKED"`). Sign-in, code and reset endpoints are limited to `AUTH_RATE_LIMIT_MAX` requests per minute per IP.

## 3. Authentication endpoints

### GET `/api/auth/providers`

Public. Which sign-in methods this server has switched on, so clients only show working buttons:

```json
{ "password": true, "google": false, "phone": true, "passwordReset": true, "demo": false }
```

`demo` is `true` while the server is filled with [sample reports](../product/demo.md), so that clients can say so.

### POST `/api/auth/register`

Creates a citizen account. Body `{ name, email, password }` (name up to 100 characters, password 8+). `201 { user, token, refreshToken }`; `409` if the email is taken. Staff and admin accounts cannot be self-registered.

### POST `/api/auth/login`

Body `{ email, password }` (email is case-insensitive). `200 { user, token, refreshToken, expiresIn }` (`expiresIn`: access-token lifetime in seconds); `401` for a wrong email or password (same message for both); `429 ACCOUNT_LOCKED` after five wrong passwords.

`user` is `{ id, name, email, phone, role, has_password }`.

### POST `/api/auth/refresh`

Body `{ refreshToken }`. Returns a new `{ user, token, refreshToken }`; the old refresh token stops working two minutes later. `401` if it is unknown, expired, revoked or reused.

### POST `/api/auth/logout`

Body `{ refreshToken }` (or just the `Authorization` header). Ends that one session. Always `200`.

### POST `/api/auth/logout-all`

Signed in. Ends every session of the account, on every device. Returns `{ sessions: <number ended> }`.

### Forgot password

| Method and path | Body | Result |
|---|---|---|
| `POST /api/auth/password/forgot` | `{ email }` | Always the same `200` message, whether or not the account exists. If it does, a 6-digit code valid for 15 minutes is emailed. `503` if email is not configured |
| `POST /api/auth/password/reset` | `{ email, code, newPassword }` | `200`; signs out every device. `400` for a wrong or expired code (5 tries per code) |

### Sign in with phone number

| Method and path | Body | Result |
|---|---|---|
| `POST /api/auth/otp/request` | `{ phone }` in international form, e.g. `+919876543210` | `200`; a 6-digit SMS code valid for 10 minutes. `429` if asked again within 60 seconds or more than 5 times an hour |
| `POST /api/auth/otp/verify` | `{ phone, code, name? }` | `200 { user, token, refreshToken }` for an existing number. For a new number `name` is required (`400 NAME_REQUIRED` first, without using up the code) and the response is `201` with a new citizen account |

### Sign in with Google

1. The browser or app opens `GET /api/auth/google/start?client=admin` (or `client=app`). It redirects to Google.
2. Google returns to `GET /api/auth/google/callback`. The API checks Google's signed ID token (signature, issuer, audience, expiry, nonce, verified email), finds or creates the account by Google ID or email, and redirects to `<ADMIN_URL>/login?google_code=…` or `civicfix://auth?google_code=…`.
3. The client sends `POST /api/auth/google/exchange` with `{ code }` and gets `{ user, token, refreshToken }`. The code works once, for 2 minutes.

New Google users become citizens. Through the admin portal only existing staff and admin accounts can sign in (`error=not_staff` otherwise). Errors come back as `?error=` on the same redirect.

### GET `/api/auth/me`

Signed in. Returns `{ "user": { id, name, email, role } }` with the role as currently stored (roles can change after a token was issued; every authenticated request re-checks the account, so a removed account gets `401` and a changed role applies immediately).

### POST `/api/auth/change-password`

Signed in. Body `{ "currentPassword": "...", "newPassword": "..." }` (new: 8+ characters, different from the current one). `400` if the current password is wrong. Accounts created by phone or Google have no password yet (`has_password: false`) and may omit `currentPassword` to set one. Other devices are signed out; the response says how many (`signedOutSessions`).

### Account management (admin only)

| Method and path | Body | Result |
|---|---|---|
| `GET /api/auth/users?role=staff,admin` | | `{ users, count }`; `role` filter optional |
| `POST /api/auth/staff` | `{ name, email, role: "staff" \| "admin" }` | `201 { user, temporaryPassword }`; `409` if the email exists |
| `PATCH /api/auth/users/:id` | `{ role: "citizen" \| "staff" \| "admin" }` | `{ user }`; `400` for your own account |
| `POST /api/auth/users/:id/reset-password` | | `{ user, temporaryPassword }`; signs that person out everywhere |

Temporary passwords are shown once; the person should change them after signing in. Each of these actions is recorded in the [activity log](#get-apiaudit).

### Your own data and account

| Method and path | Body | Result |
|---|---|---|
| `GET /api/account/export` | | A JSON file: account, reports, supported reports, notes written, notifications and sign-ins |
| `POST /api/account/export-link` | | `{ url, expiresIn }`. The link opens the same file without a token, once, within 2 minutes (the app hands it to the phone's browser). `429` after 10 links in an hour |
| `GET /api/account/export/:code` | | The file, or `410` if the link was used or has expired |
| `DELETE /api/account` | `{ password }`, or `{ confirm: "DELETE" }` for accounts without a password; optional `delete_reports: true` | `{ message }`. `400` for a wrong password, `403` for staff and admins |

Deleting an account removes the person with their sign-ins, notifications, supports and codes. Their reports stay, without a reporter. With `delete_reports: true`, reports the city has not acted on yet (still `Open`, never updated by staff, assigned to nobody and supported by nobody) are deleted too, with their photos.

## 4. Issue endpoints

### Who sees what

Issue reads are public, but responses depend on who is asking (send the bearer token when signed in):

| Field | Anonymous / other citizens | The reporting citizen | Staff / admin |
|---|---|---|---|
| Issue, photos, category, status, timeline | ✓ | ✓ | ✓ |
| `is_mine` | `false` | `true` | `true` only for their own |
| `support_count` | ✓ | ✓ | ✓ |
| `supported_by_me` | signed-in people only | ✓ | ✓ |
| `reporter` (`{ id, name, email }`) and `user_id` | — | — | ✓ |
| Triage: `priority`, `assigned_to`, `assignee` (`{ id, name }`), `due_date`, `is_overdue` | — | — | ✓ |
| Evidence: `review_reasons`, `evidence`, `reviewer` (`{ id, name }`), `reviewed_by`, `reviewed_at`; on a single issue also `possible_duplicates` | — | — | ✓ |
| `resolved_at`, `can_confirm_repair` | ✓ | ✓ | ✓ |
| `my_repair_answer` (`true`, `false` or `null`; only when `can_confirm_repair`) | supporters | ✓ | their own |
| Repair: `responsible`, `urgency`, `urgency_reasons`, `suggested_priority`, `risk`, `risk_reasons`; on a single issue also `repair_checks`, `repair_answers`, `earlier_repairs`, `handovers` | — | — | ✓ |
| Timeline author name of a citizen | hidden (`null`) | ✓ (their own) | ✓ |
| Timeline author name of staff/admin | ✓ | ✓ | ✓ |

An invalid or expired token on these public endpoints is treated as anonymous.

### GET `/api/issues`

Returns an array of issues, newest first unless `sort` says otherwise.

Query parameters (all optional):

| Parameter | Values | Effect |
|---|---|---|
| `status` | `Open`, `In Progress`, `Resolved` | Only that status |
| `category` | a category id | Only that category |
| `mine` | `true` | Only the signed-in user's reports (`401` when not signed in) |
| `needs_review` | `true` | Only issues flagged for manual review |
| `assigned_to` | `me`, `none`, or a user id | Staff only: assigned to the signed-in user, unassigned, or that person |
| `priority` | `low`, `normal`, `high`, `urgent` | Staff only |
| `overdue` | `true` | Staff only: unresolved and past `due_date`, or (without one) open for more than 7 days |
| `unresolved` | `true` | `Open` and `In Progress` |
| `q` | up to 100 characters | Every word must appear in the title, description, address or category (for staff also the reporter's name). A report number such as `CF-1A2B3C4D` finds that report |
| `sort` | `newest`, `oldest`, `supported`, `priority`, `due`, `urgency` | `priority`, `due` and `urgency` are staff only |
| `limit` | 1–100 | Page size. The `X-Total-Count` header then says how many issues match in all |
| `offset` | 0 or more | How many to skip |

Always send `limit`. Without it the newest 1,000 are returned, which only exists for app versions from before paging.

Unknown values return `400`; the staff-only filters and sorts return `403` for citizens.

### GET `/api/issues/counts`

Takes the filters above and returns `{ "total": 42, "byStatus": { "Open": 20, "In Progress": 12, "Resolved": 10 } }`.

### GET `/api/issues/map`

Takes the filters above and returns the newest 5,000 matching issues with only `id`, `title`, `status`, `category`, `latitude`, `longitude` and `address` (and `priority` for staff). `X-Total-Count` is the number that match.

### GET `/api/issues/nearby`

`latitude` and `longitude` are required; `radius` is 10–1,000 metres (default 100) and `category` is optional. Returns at most 10 unresolved issues, nearest first, each with `distance_m`. The app asks before it sends a report, so that people can support an existing one instead.

### GET `/api/issues/export.csv`

Staff and admin only. Every issue that matches the filters above, newest first, as CSV (UTF-8, opens in Excel). It has no reporter names or contact details. Text that a spreadsheet would run as a formula gets a leading apostrophe. Each export is recorded in the activity log.

### POST and DELETE `/api/issues/:id/support`

Signed in. Adds or removes the person's support and returns `{ "support_count": 4, "supported_by_me": true }`. Repeating either is harmless. `400` for your own report, `409` if the issue is already resolved.

### GET `/api/issues/categories`

Public. Returns `[{ "id": "pothole", "label": "Pothole" }, ...]`. Current ids: `pothole`, `road_damage`, `streetlight`, `garbage`, `water_supply`, `drainage`, `traffic_signal`, `fallen_tree`, `other`.

### GET `/api/issues/assignees`

Staff and admin only. The people an issue can be assigned to: every staff member and admin, `[{ "id", "name", "role" }]`, sorted by name.

### GET `/api/issues/stats`

Staff and admin only (`401` without a token, `403` for citizens).

| Parameter | Default | Meaning |
|---|---|---|
| `from`, `to` | the last 30 days, ending today | Range for `range` (YYYY-MM-DD, at most 366 days) |
| `tz` | `UTC` | IANA time zone used to decide which day something happened, e.g. `Asia/Kolkata` |

```json
{
  "total": 42,
  "byStatus": { "Open": 20, "In Progress": 12, "Resolved": 10 },
  "byCategory": { "pothole": 15, "streetlight": 9, "garbage": 8, "...": 0 },
  "needsReview": 4,
  "overdue": 6,
  "last7Days": { "reported": 11, "resolved": 5 },
  "avgResolutionHours": 51.3,
  "unresolvedByPriority": { "low": 2, "normal": 21, "high": 6, "urgent": 3 },
  "assignment": {
    "mine": 4,
    "unassigned": 9,
    "byAssignee": [{ "id": "…", "name": "Ward Officer", "open": 3, "inProgress": 2 }]
  },
  "range": {
    "from": "2026-10-25", "to": "2026-11-23", "timeZone": "Asia/Kolkata",
    "reported": 30, "resolved": 18, "avgResolutionHours": 40.2,
    "byCategory": { "pothole": 11, "...": 0 },
    "daily": [{ "date": "2026-10-25", "reported": 1, "resolved": 0 }, "… one entry per day …"]
  },
  "repairs": {
    "due": 3, "upcoming": 17,
    "visited": { "holding": 9, "failed": 2, "unclear": 1, "not_found": 0 },
    "after30Days": { "holding": 7, "failed": 1 }, "after90Days": { "holding": 2, "failed": 1 },
    "residents": { "fixed": 6, "notFixed": 2 },
    "closures": { "total": 18, "withPhoto": 15 },
    "assigned": { "total": 21, "medianHours": 5.5 },
    "byResponsible": [{ "type": "contractor", "name": "Example Constructions", "holding": 4, "failed": 2 }]
  }
}
```

- `needsReview` counts unresolved flagged issues.
- `overdue` counts unresolved issues past their `due_date`, or without one, open for more than 7 days.
- `avgResolutionHours` is the mean time from report to first "Resolved" for issues resolved now (`null` if none); `range.avgResolutionHours` is the same for issues first resolved within the range.
- `repairs` counts visits `due` and `upcoming` now and, within the range, what visits found (`visited`, `after30Days`, `after90Days`), residents' answers (`residents`), closures and how many have a photo of the work (`closures`), how long half of the reports waited until they were first given to somebody (`assigned`), and results per responsible party (`byResponsible`, at most 10).
- `range.daily` has an entry for every day, including days with nothing reported. "Resolved" counts each issue once, on the day it was first resolved.
- Invalid dates, reversed or too-long ranges, and unknown time zones return `400`.

### GET `/api/issues/:id`

Returns one issue by UUID, including its timeline:

```json
{
  "id": "…",
  "title": "Streetlight out near bus stop",
  "category": "streetlight",
  "status": "In Progress",
  "is_mine": true,
  "updates": [
    { "id": "…", "from_status": null, "to_status": "Open", "note": null, "photo_url": null,
      "created_at": "…", "author": { "role": "citizen", "name": "Asha", "is_me": true } },
    { "id": "…", "from_status": "Open", "to_status": "In Progress", "note": "Crew scheduled for Monday",
      "photo_url": null, "created_at": "…", "author": { "role": "staff", "name": "Ravi K", "is_me": false } }
  ]
}
```

Staff and admins also get the evidence and the reports that may describe the same problem (at most 10: similar photos first, then nearest). Values are explained in [Evidence validation](../architecture/evidence-validation.md#review-by-staff).

```json
{
  "needs_review": true,
  "review_reasons": ["similar_photo"],
  "evidence": { "captured_at": "2026-12-25T11:24:00.000Z", "captured_at_zone_known": true, "location": "photo", "distance_m": 12 },
  "reviewer": null,
  "reviewed_at": null,
  "possible_duplicates": [
    { "id": "…", "title": "Pothole near the signal", "status": "Open", "photo_url": "…", "created_at": "…",
      "distance_m": 20, "similar_photo": true, "nearby": true }
  ]
}
```

`captured_at` has no `Z` when the photo did not say which time zone it was taken in.

`400` for a malformed id, `404` if it does not exist.

### POST `/api/issues`

Authentication: required for citizens/staff/admin as allowed by controller/business rules.

Content type:

```text
multipart/form-data
```

Each account may send `REPORTS_PER_HOUR` reports an hour (default 20), then gets `429`.

Form fields:

| Field | Type | Requirement | Notes |
|---|---|---|---|
| `title` | string | required | Non-empty after trimming, up to 255 characters |
| `description` | string | required | Non-empty after trimming, up to 5,000 characters |
| `latitude` | decimal | required | -90 to 90 |
| `longitude` | decimal | required | -180 to 180 |
| `status` | enum | optional | Only `Open` is accepted; any other value returns `400`. New issues always start `Open`, and only staff/admin can change status (via `PUT`) |
| `category` | string | optional | A category id; defaults to `other` |
| `image` | file | optional by route, strongly preferred | Validated by Multer/evidence pipeline |
| `photo_url` | URL | optional | Backward-compatible fallback; `http` or `https`, up to 255 characters |
| `client_ref` | UUID | optional, recommended | Made up by the app for each report. Sending the same one again returns the report already saved, with `200`, instead of a second one |

Example cURL:

```bash
curl -X POST "$API_URL/api/issues" \
  -H "Authorization: Bearer $TOKEN" \
  -F "title=Broken street light" \
  -F "description=Street light is not functioning near the bus stop" \
  -F "latitude=12.971599" \
  -F "longitude=77.594566" \
  -F "image=@./street-light.jpg"
```

The photo goes through the [evidence checks](../architecture/evidence-validation.md); a rejected photo returns `400` with a message for the citizen, and nothing is stored.

Returns `201` with the issue (as in `GET /api/issues/:id`). The report is linked to the signed-in user and its timeline starts with a "reported" entry.

### PUT `/api/issues/:id`

Authentication: required.

Roles:

```text
staff, admin
```

Optional fields include:

```json
{
  "title": "Updated title",
  "description": "Updated description",
  "latitude": 12.971599,
  "longitude": 77.594566,
  "status": "In Progress",
  "category": "drainage",
  "note": "Crew scheduled for Monday",
  "photo_url": "https://example.com/resolution.jpg",
  "priority": "high",
  "assigned_to": "<user id of a staff member or admin>",
  "due_date": "2026-11-30",
  "needs_review": false,
  "responsible_type": "contractor",
  "responsible_name": "Example Constructions",
  "liable_until": "2027-06-30"
}
```

Triage fields: `priority` is `low`, `normal`, `high` or `urgent`; `assigned_to` must be a staff member or admin (`""` or `null` unassigns); `due_date` is YYYY-MM-DD (`""` or `null` clears it). They are internal and add no timeline entry.

Responsible party: `responsible_type` is `contractor`, `agency` or `city`; `responsible_name` has up to 120 characters; `liable_until` is the end of a contractor's defect liability period (YYYY-MM-DD). `""` or `null` clears each. Also internal.

Changing the status to `Resolved` sets `resolved_at` and plans [visits to the repair](#repair-checks). Changing it back clears `resolved_at` and the resolution photo (it stays in the timeline) and cancels the visits. While another agency has the issue, `Resolved` returns `409`: record their confirmation instead.

`needs_review: false` marks the evidence as reviewed by the signed-in person; `true` puts the report back in the review queue. Also internal.

`note` (up to 1000 characters) is shown to citizens in the timeline; a note on its own is a valid update. A status change, note or uploaded photo each add a timeline entry. An optional multipart `image` is stored as the resolution photo when the issue is (or becomes) `Resolved`, otherwise as the issue photo; earlier photos stay in the timeline.

Returns the updated issue with its timeline.

### DELETE `/api/issues/:id`

Authentication: required.

Role:

```text
admin
```

This endpoint must reject authenticated citizens and staff. It also deletes the issue's timeline and photos.

### Repair checks

A resolved issue is visited again 30 and 90 days after the repair. A contractor's work is also visited 30 days before `liable_until`, and staff or residents can ask for more visits. If the damage is back, the issue opens again ([how it works](../architecture/repair-checks.md)).

| Method and path | Body or parameters | Result |
|---|---|---|
| `GET /api/repair-checks` | `state` (`due` by default, `upcoming`, `done`), `category`, `limit` 1–100 (default 20), `offset` | Visits with their issue and `earlier_reports` (the same category within 50 m in the year before); `X-Total-Count`. What residents reported comes first, then the longest overdue |
| `GET /api/repair-checks/counts` | | `{ due, upcoming }` |
| `GET /api/repair-checks/parties` | | `[{ type, name }]`, most used first |
| `POST /api/repair-checks/:id/result` | `multipart/form-data`: `result` (`holding`, `failed`, `unclear`, `not_found`), `image`, `note` (up to 900 characters), `latitude`, `longitude` | The issue. `400` without a photo for `holding` or `failed`; `409` if someone recorded it already; `404` if the issue was reopened meanwhile |
| `POST /api/issues/:id/repair-checks` | `{ due_on, reason }` | `201` and the issue. Replaces a visit planned this way before. `409` unless the issue is resolved |
| `POST /api/issues/:id/repair-answer` | `{ fixed: true \| false }` | `{ my_repair_answer }`. `403` for people who neither reported nor support the issue, `409` unless it is resolved. A `false` plans a visit for today; answers can be changed |
| `GET /api/issues/:id/notice` | `lang` (`en` by default, `kn`) | `{ kind, to, subject, body, lang }`: a draft for the contractor (while liable), the agency or the city's own crew |
| `POST /api/issues/:id/notice` | `{ kind, to, text }`, or with `decision: "rejected"` and a `reason` | `201`. Records in the activity log that it was sent, or why not. The API sends nothing itself |
| `POST /api/issues/:id/handover` | `{ agency, reference, sent_on, note }`; only `agency` is required | `201` and the issue, now `In Progress`. `409` if it is resolved or with an agency already |
| `PUT /api/issues/:id/handover` | `{ reference, note }` | The issue. Their number often comes later |
| `POST /api/issues/:id/handover/confirm` | `multipart/form-data`: `image` (required), `note` | The issue, now `Resolved`, with visits planned |
| `POST /api/issues/:id/handover/return` | `{ note }` | The issue, with the city again |
| `POST /api/issues/compare-photos` | `{ older, newer }`: URLs of stored photos | `{ same_place, shared, changes: [[x0, y0, x1, y1]], changed_share }` as parts of the newer photo. `503` without the helper service. Only a hint |

`holding` and `failed` appear in the public timeline with the note and photo, and the people who follow the issue are notified. `unclear` and `not_found` are only for staff.

A visit in `repair_checks` is `{ id, kind, due_on, reason, result, note, photo_url, distance_m, repaired_at, checked_at, checked_by }`; `kind` is `day_30`, `day_90`, `liability`, `resident`, `manual`, `rain` or `random`, and `result` is `null` until someone has looked. `earlier_repairs` lists up to five repairs of the same category within 50 m in the two years before the report, each with `days_before`, `distance_m` and `responsible`.

### City records

How it works, and what it can and cannot tell: [City records](../architecture/city-records.md). All need staff; those marked ᴬ an admin.

| Method and path | Body or parameters | Result |
|---|---|---|
| `POST /api/city/imports` ᴬ | `kind` (`complaints`, `works`, `answers`, `places`, `rain`) and for places `place_kind` (`school`, `hospital`, `bus_stop`) in the query; `file` as `multipart/form-data` (CSV, also gzip, at most 400 MB) | `202` and the job. It is read in the background |
| `GET /api/city/imports`, `/:id` | | Jobs with `status` (`waiting`, `running`, `done`, `failed`, `removed`), counts and `refused_reasons` |
| `GET /api/city/imports/:id/refused.csv` | | The refused rows (up to 1,000) with line and reason |
| `DELETE /api/city/imports/:id` ᴬ | | `{ removed, kept }`. Takes back a file sent by mistake (complaints, works or places). Complaints that somebody has visited, decided about or passed on stay, and so do those in a trial |
| `GET /api/city/summary` | | Totals, `by_reason`, wards |
| `GET /api/city/records` | `list` (`waiting` by default, `agency`, `handled`, `all`), `reason`, `category`, `ward`, `q`, `limit`, `offset` | Closed complaints, the most telling reason first; `X-Total-Count` |
| `GET /api/city/records.csv` | The same filters | Up to 5,000 rows as a spreadsheet. Recorded in the activity log |
| `GET /api/city/records/:id` | | With `marks` (the words that decided), `drafts` in `en` and `kn`, `works`, `earlier_closures`, `handovers`, `visits`. `409` while the place is in a running trial |
| `GET /api/city/records/:id/place` | | Only the place, for the visitor: no reason and no note |
| `POST /api/city/records/:id/decision` | `{ decision: "approved", text, lang }` or `{ decision: "rejected", reason }` | The complaint. `409` when decided before |
| `POST /api/city/records/:id/visits` | `multipart/form-data`: `result` (`damage`, `no_damage`, `cannot_tell`, `site_not_found`), `image` (required for the first two), `note`, `photo_no`, `latitude`, `longitude`, `client_ref` | `201` and the complaint. `damage` opens an issue (`issue_id`) |
| `POST`, `PUT /api/city/records/:id/handover`, `POST …/confirm`, `…/return` | As for issues | The complaint. A confirmed repair with a position becomes a resolved issue that is visited again |
| `GET`, `PUT` ᴬ `/api/city/note-rules`, `POST …/try` | `{ text }`; `{ note, rules }` | The rules; how one note is read |
| `GET`, `POST /api/city/rain` | `{ day, mm }` | Rain per day; how many visits were `planned`, and how many closed complaints are `listed` because of heavy rain |
| `GET /api/city/wards` | `category` | Wards by the complaints to expect, with the test of the ranking |
| `GET /api/city/contractors`, `/works` | `/works`: `latitude`, `longitude` | Scores from 100 checked repairs on; finished works near a place |
| `GET /api/city/risk`, `POST …/learn` ᴬ | | The model's test results and monthly checks; `202` when learning starts, `503` without the helper service |
| `GET /api/city/restore-tests` | | Tests of the backups |

### Ward trials

| Method and path | Body | Result |
|---|---|---|
| `GET`, `POST` ᴬ `/api/trials` | `{ name, wards, category, starts_on, working_days, ranked_sites, random_sites, second_sites, engineer_id, second_engineer_id }`; only `name` is required | Trials; `201` and the new one with its `seal`. `409` when there are not enough places |
| `GET /api/trials/:id` | | Places, days, faults. Which list a place is from appears only when the trial is finished; the second engineer sees only their places |
| `POST /api/trials/:id/sites/:number/visits` | As for city records | `201`. `409` for a second visit by the same role |
| `PUT /api/trials/:id/days`, `POST …/faults`, `PUT …/faults/:id` | `{ day, used, note }`; `{ day, what, fixed, day_lost }` | The log |
| `POST /api/trials/:id/finish` ᴬ | `{ reason }` when ended early | The report, with `sealed` |

### Notifications

Created when a report the person sent or supports gets a new status, a note or a photo, and when an issue is assigned to a staff member. Nobody is notified about their own changes. They are read in the app and the portal; there are no push messages. Rows are deleted after 90 days.

| Method and path | Parameters | Result |
|---|---|---|
| `GET /api/notifications` | `limit` 1–100 (default 30), `offset` | `{ unread, items }`, newest first; `X-Total-Count` |
| `GET /api/notifications/unread` | | `{ unread }` |
| `POST /api/notifications/read` | `{ ids: [...] }` (up to 100), or nothing for all | `{ unread }` |

An item is `{ id, type, title, body, issue: { id, status }, read, created_at }`; `type` is `status`, `update` or `assigned`.

### GET `/api/audit`

Admin only. The activity log, newest first: `limit` 1–100 (default 50), `offset`, `action`, with `X-Total-Count`. An entry is `{ id, action, actor: { id, name }, target: { type, id, label }, details, created_at }`.

| `action` | Recorded when |
|---|---|
| `staff.created`, `staff.role_changed`, `staff.password_reset` | An admin manages an account |
| `issue.triaged` | Priority, assignee, due date or responsible party changes (`details` has the old and new values) |
| `repair.checked`, `repair.check_planned` | A visit is recorded, or planned by staff |
| `notice.sent`, `notice.rejected` | A notice is recorded as sent (`details` has the recipient and the text), or rejected with a reason |
| `handover.sent`, `handover.updated`, `handover.confirmed`, `handover.returned` | Another agency gets an issue or complaint, and answers |
| `city.file_read`, `city.file_removed`, `city.exported` | A file from the city is read, or taken back; the list to check is downloaded |
| `city.draft_approved`, `city.draft_rejected`, `city.visited` | Someone decides about a complaint, or visits the place (in a trial without the result) |
| `settings.note_rules`, `settings.rain`, `risk.learned` | The rules change, rain is entered, the prediction learns |
| `trial.started`, `trial.finished` | A ward trial starts or ends |
| `data.handed_out` | All records were copied in open formats |
| `issue.reviewed` | Evidence is marked as reviewed or sent back |
| `issue.deleted` | An admin deletes an issue |
| `issues.exported` | Someone downloads the CSV (`details` has the filters and number of rows) |
| `account.deleted` | A citizen deletes their own account (without saying who) |

Status changes and notes are in the issue's public timeline instead. The API cannot change or delete entries.

## 5. Validation contract

### Geographic coordinates

```text
Latitude:  -90 <= latitude <= 90
Longitude: -180 <= longitude <= 180
```

### Status

```text
Open
In Progress
Resolved
```

### UUID

Issue identifiers are validated as UUIDs before controller execution.

### Uploads

The API limits multipart uploads to one file and 10 MB and restricts accepted image MIME types.

- A file larger than 10 MB returns `413` with `Image must be 10 MB or smaller`.
- A file that is not JPEG, PNG, GIF, or WebP returns `400`.
- Other multipart mistakes (more than one file, unexpected field name) return `400`.
- An image that cannot be decoded returns `400`.
- Stored photos are always JPEG, at most 2,048 px on the longer side, with a 480 px copy at `/uploads/<name>?size=thumb`.

### Dates

Days are `YYYY-MM-DD` and must exist: `2026-02-31` returns `400`.

### Query strings

A parameter sent more than once returns `400`.

## 6. Error model

Canonical categories:

| Status | Meaning | Client action |
|---:|---|---|
| 400 | Invalid request/evidence | Correct request or evidence |
| 401 | Missing/invalid/expired JWT | Re-authenticate |
| 403 | Authenticated but not authorized | Do not retry with same role |
| 404 | Issue/resource not found | Refresh or report missing resource |
| 409 | Resource conflict | Resolve duplicate/conflict |
| 410 | A one-time download link was used or expired | Ask for a new one |
| 413 | Upload or request body too large | Send a smaller image (10 MB max) or body (1 MB max) |
| 429 | Rate limited | Back off and retry later |
| 500 | Unexpected server failure | Show generic error; inspect server logs |
| 503 | Dependency/unavailable service | Retry using backoff after service recovery |

Error bodies are `{ "message": "...", "requestId": "..." }`, or `{ "errors": [ { "msg", "path", ... } ] }` for field validation failures (express-validator). In production, `5xx` responses always say `Internal server error`; details are only in the server log, next to the same `requestId`. Every response has it as `X-Request-Id`; a proxy may send its own (8–64 letters, digits, `-` or `_`).

Some `401`/`429`/`400` responses carry a machine-readable `code`:

| `code` | Status | Meaning | Client action |
|---|---|---|---|
| `TOKEN_EXPIRED` | 401 | Access token expired | Call `/auth/refresh` once, retry |
| `TOKEN_INVALID` | 401 | Malformed or wrongly signed token | Sign in again |
| `SESSION_ENDED` | 401 | Session was signed out or revoked | Sign in again |
| `ACCOUNT_LOCKED` | 429 | Five wrong passwords; locked 15 minutes | Wait, or reset the password |
| `NAME_REQUIRED` | 400 | Phone number has no account yet | Ask for a name, call `/otp/verify` again |

## 7. Request limits and CORS

- Request bodies: 1 MB (JSON and form); uploads: one image, 10 MB.
- Rate limits per client IP: `RATE_LIMIT_MAX` requests/minute overall (default 300) and `AUTH_RATE_LIMIT_MAX` on sign-in, refresh, code and reset endpoints (default 30). Over the limit: `429` with a `Retry-After` header (seconds).
- Reports per account: `REPORTS_PER_HOUR` (default 20).
- JSON and CSV responses are compressed when the client accepts it.
- CORS: browser origins must be listed in `CORS_ORIGINS`. Scripts there may read `X-Total-Count`, `X-Request-Id`, `Retry-After` and `Content-Disposition`.

A browser request from an origin that is not on the allow-list receives `403` (`Origin not allowed by CORS`). Requests without an `Origin` header, such as those from the mobile app or `curl`, are not affected.

Limits are counted per API instance ([ADR 0006](../architecture/decisions/0006-in-process-rate-limiting.md)).

## 8. Health endpoint

### GET `/health`

Success:

```json
{
  "status": "ok",
  "database": "ok"
}
```

If the database cannot be reached: `503 {"status":"degraded","database":"unavailable"}`. Load balancers and the deploy workflow use this endpoint.

## 9. API compatibility rules

CivicFix has one API version and clients (especially installed APKs) may lag behind the server. When changing an endpoint:

1. Update validation and controller behavior together.
2. Update this API reference and frontend/mobile call sites in the same change.
3. Preserve backward compatibility unless the change is explicitly versioned or intentionally breaking.
4. Add or update integration tests.
5. Document error semantics, authorization, and request limits.
6. Never rely on frontend validation as the security control.
7. Old APKs keep calling the old shape: only add optional fields; never rename or remove a field without a release where both work.
