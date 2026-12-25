# Data model

All data lives in one PostgreSQL database (version 17 on AWS). Models are defined with Sequelize in [`apps/api/src/models/`](../../apps/api/src/models); column names are `snake_case`, primary keys are UUIDs unless noted.

```mermaid
erDiagram
  users ||--o{ issues : "reports (user_id)"
  users |o--o{ issues : "handles (assigned_to)"
  users ||--o{ issue_updates : "writes (user_id)"
  users ||--o{ sessions : "signs in"
  issues ||--o{ issue_updates : "timeline"
  issues ||--o{ issue_supports : "seen by others too"
  users ||--o{ issue_supports : "supports"
  users ||--o{ notifications : "receives"
  issues ||--o{ notifications : "about"
  issues ||--o{ repair_checks : "visited after the repair"
  users |o--o{ repair_checks : "visits (checked_by)"
  issues ||--o{ repair_answers : "is it fixed?"
  issues ||--o{ handovers : "with another agency"
  city_records ||--o{ handovers : "with another agency"
  city_records |o--o| issues : "damage found (issue_id)"
  city_records ||--o{ site_visits : "visited"
  city_imports ||--o{ city_records : "read from"
  trials ||--o{ trial_sites : "sealed lists"
  trial_sites }o--|| city_records : "place"
  users ||--o{ repair_answers : "answers"
  issues }o..o{ photos : "photo_url / resolved_photo_url → name"
  otp_codes }o..|| users : "target = email / phone (no FK)"

  users {
    uuid id PK
    string name
    string email UK "nullable, lower case"
    string phone UK "nullable, E.164"
    string google_id UK "nullable"
    string password "bcrypt, nullable"
    enum role "citizen | staff | admin"
    int failed_logins
    timestamp locked_until
  }
  issues {
    uuid id PK
    string title
    text description
    enum status "Open | In Progress | Resolved"
    string category
    decimal latitude
    decimal longitude
    text address
    string photo_url
    string resolved_photo_url
    string phash
    bool needs_review
    string_array review_reasons
    jsonb evidence
    uuid reviewed_by FK
    uuid user_id FK
    string priority "low | normal | high | urgent"
    uuid assigned_to FK
    date due_date
    int support_count
    uuid client_ref
    timestamp resolved_at
    string responsible_type "contractor | agency | city"
    string responsible_name
    date liable_until
    timestamp created_at
  }
  repair_checks {
    uuid id PK
    uuid issue_id FK
    string kind "day_30 | day_90 | liability | resident | manual | rain | random"
    date due_on
    string result "holding | failed | unclear | not_found"
    text note
    string photo_url
    int distance_m
    uuid checked_by FK
    timestamp checked_at
  }
  repair_answers {
    uuid issue_id PK
    uuid user_id PK
    bool fixed
  }
  issue_supports {
    uuid issue_id PK
    uuid user_id PK
    timestamp created_at
  }
  notifications {
    uuid id PK
    uuid user_id FK
    uuid issue_id FK
    string type "status | update | assigned"
    string title
    text body
    timestamp read_at
    timestamp created_at
  }
  audit_log {
    uuid id PK
    uuid actor_id
    string actor_name
    string action
    string target_type
    string target_id
    string target_label
    jsonb details
    timestamp created_at
  }
  issue_updates {
    uuid id PK
    uuid issue_id FK
    uuid user_id FK
    string from_status
    string to_status
    text note
    string photo_url
    timestamp created_at
  }
  photos {
    string name PK
    string mime_type
    int size
    bytea data
    bytea thumb
    timestamp created_at
  }
  sessions {
    uuid id PK
    uuid user_id FK
    string refresh_token_hash UK
    string_array previous_hashes
    string method
    timestamp expires_at
    timestamp revoked_at
  }
  otp_codes {
    uuid id PK
    string purpose
    string target
    string code_hash
    int attempts
    timestamp expires_at
    timestamp consumed_at
  }
```

## Tables

### `users`

| Column | Type | Notes |
|---|---|---|
| `id` | UUID | |
| `name` | string | Required |
| `email` | string, unique, nullable | Stored in lower case. Null for phone-only accounts |
| `phone` | string(20), unique, nullable | E.164, e.g. `+919876543210` |
| `google_id` | string(64), unique, nullable | Google's `sub`; set on first Google sign-in |
| `password` | string, nullable | bcrypt hash. Null for phone/Google accounts until they set one |
| `role` | enum `citizen`, `staff`, `admin` | Default `citizen` |
| `failed_logins` | integer | Consecutive wrong passwords; reset on success |
| `locked_until` | timestamp, nullable | Set for 15 minutes after five wrong passwords |
| `created_at`, `updated_at` | timestamp | |

Every account has at least one way to sign in: an email with a password, a phone number, or a Google ID.

### `issues`

| Column | Type | Notes |
|---|---|---|
| `id` | UUID | |
| `title`, `description` | string, text | Required |
| `status` | enum `Open`, `In Progress`, `Resolved` | Always `Open` on creation |
| `category` | string(30) | One of the ids below; default `other` |
| `latitude`, `longitude` | decimal(9,6) | Device location at report time; validated ranges |
| `address` | text, nullable | Reverse-geocoded label, or `Location (lat, lon)` |
| `photo_url` | string, nullable | `…/uploads/<photos.name>` |
| `resolved_photo_url` | string, nullable | Photo staff added when resolving |
| `phash` | string, nullable | 64-bit perceptual hash (hex) for duplicate detection |
| `needs_review` | boolean | Set when evidence is uncertain, cleared by staff (see [Evidence validation](evidence-validation.md#review-by-staff)) |
| `review_reasons` | string[] | Why it was flagged. Kept after the review. Staff only |
| `evidence` | jsonb, nullable | What the photo's metadata showed: `captured_at`, `captured_at_zone_known`, `location` (`photo` or `device`), `distance_m`. Staff only |
| `reviewed_by`, `reviewed_at` | UUID FK → `users`, timestamp; nullable | Who last checked the evidence, and when. `SET NULL` if the account is removed. Staff only |
| `user_id` | UUID FK → `users`, nullable | Reporter. `ON DELETE SET NULL` keeps the issue if the account is removed |
| `priority` | string(10) | `low`, `normal` (default), `high`, `urgent`. Staff only |
| `assigned_to` | UUID FK → `users`, nullable | Staff member or admin handling it; `SET NULL` if removed. Staff only |
| `due_date` | date, nullable | Target resolution date. Staff only. Unresolved past this date (or, without one, older than 7 days) counts as overdue |
| `support_count` | integer | How many people said "I see this too". Kept in step with `issue_supports` in the same transaction |
| `client_ref` | UUID, nullable | The app's own id for the report, unique per reporter, so sending it twice saves it once. Never returned |
| `resolved_at` | timestamp, nullable | When it was last resolved; null while it is not |
| `responsible_type`, `responsible_name`, `liable_until` | string(12), string(120), date; nullable | Who must act if the repair fails, and the end of a contractor's defect liability. Staff only |
| `urgency`, `urgency_reasons` | integer 0–100, jsonb; nullable | How urgent an open issue looks, and why. Only a suggestion. Staff only |
| `risk`, `risk_reasons` | real, jsonb; nullable | Chance that a finished repair is reported again. Staff only |
| `created_at` | timestamp | No `updated_at`; changes are recorded in `issue_updates` |

Indexed on `created_at`, `(status, created_at)`, `user_id`, `assigned_to` and `(latitude, longitude)`.

Categories (`apps/api/src/constants/categories.js`, served at `GET /api/issues/categories`): `pothole`, `road_damage`, `streetlight`, `garbage`, `water_supply`, `drainage`, `traffic_signal`, `fallen_tree`, `other`.

### `issue_updates`

The public timeline of an issue: the report itself, status changes, notes and resolution photos.

| Column | Type | Notes |
|---|---|---|
| `issue_id` | UUID FK → `issues` | `ON DELETE CASCADE` |
| `user_id` | UUID FK → `users`, nullable | Author; `SET NULL` on account removal |
| `from_status`, `to_status` | string, nullable | Both set for a status change |
| `note` | text, nullable | Up to 1,000 characters |
| `photo_url` | string, nullable | Resolution photo added with this update |
| `created_at` | timestamp | |

### `photos`

| Column | Type | Notes |
|---|---|---|
| `name` | string(100), primary key | Generated upload name, e.g. `issue-1732150000000-<24 hex>.jpg` |
| `mime_type` | string(50) | `image/jpeg`; photos from before re-encoding may also be PNG, GIF or WebP |
| `size` | integer | Bytes |
| `data` | bytea | The photo, at most 2,048 px on the longer side |
| `thumb` | bytea, nullable | 480 px copy. Null for older photos until it is first asked for |
| `hidden_at` | timestamp, nullable | When faces and number plates were looked for. Null: not yet, because the helper service was away or is not used. 1970 means that it could not read the photo |

Photos are linked by URL, not by foreign key: the columns listed in [`photoUses.js`](../../apps/api/src/services/photoUses.js) end in `/uploads/<name>`. Deleting an issue deletes its photos, except one that something else still shows, such as the visit it came from. `npm run prune-uploads` finds photos no row references. **A new column that holds a photo must be added to that list.**

### `issue_supports`

One row per person and issue: "I see this too". Primary key `(issue_id, user_id)`; both `ON DELETE CASCADE`.

### `repair_checks`

Visits to finished repairs ([Repair checks](repair-checks.md)), planned with `kind` and `due_on` and filled in with `result`, `note`, `photo_url`, `distance_m`, `checked_by` and `checked_at`. `repaired_at`, `responsible_type` and `responsible_name` are copies from the time of the repair and the visit. `comparison` is what the helper service saw in the two photos. A partial unique index allows one open visit of each kind per issue. `ON DELETE CASCADE` with the issue; `checked_by` becomes null if the account is removed.

### `repair_answers`

"Is it really fixed?": one row per person and issue, about the current repair. Cleared when the issue is reopened; deleted with the issue or the account.

### `handovers`

An issue or a complaint from the city's files that another agency has to repair: `agency`, their `reference`, `sent_on`, and at the end `outcome` (`confirmed` with a `photo_url`, or `returned`). Either `issue_id` or `record_id` is set. Partial unique indexes allow one open hand-over each. Deleted with the issue or the complaint.

### The city's own files

Explained in [City records](city-records.md). Ids are integers, except where noted.

| Table | One row per | Worth knowing |
|---|---|---|
| `city_imports` | File (UUID) | Counts, reasons for refused rows, and up to 5,000 of those rows |
| `city_records` | Complaint | `ref` is the city's number (unique). `reading`, `agency`, `check_reason`, `risk` are worked out; `resident_fixed`, `handed_over`, `visited_at`, `visit_result`, `decision` are what followed. No names, no phone numbers |
| `works` | Finished work and place | Unique per job code and address |
| `places` | School, hospital or bus stop | |
| `rain_days` | Day | `planned_at`: when visits were planned because of it |
| `site_visits` | Visit to a place from a file (UUID) | `trial_site_id` and `second` for ward trials; `client_ref` so that sending it twice saves it once |
| `trials`, `trial_sites`, `trial_days`, `trial_faults` | Ward trial, its places, daily log, faults | `trials.sealed` holds both lists and is given out only when the trial is finished; `seal` is its SHA-256 sum |
| `risk_models`, `risk_checks` | Learned model; monthly check | The newest model counts, unless `paused_at` is set |
| `restore_tests` | Test of a backup | Written by `deploy/restore-test.sh` |
| `settings` | Setting | The city's own rules for closing notes, the state of learning |

### `notifications`

What a person should know about an issue. `type` is `status`, `update` (a note or photo) or `assigned`. `read_at` is null until read. Deleted with the person or the issue, and after 90 days.

### `audit_log`

Who did what in the portal, written in the same transaction as the change (`services/audit.js`). The API only reads and adds rows. `actor_name` and `target_label` are copies, so an entry stays readable after the account or issue is gone. Actions are listed in the [API reference](../api/reference.md#get-apiaudit).

### `sessions`

One row per signed-in device. See [Authentication](authentication.md#tokens-and-sessions).

| Column | Notes |
|---|---|
| `user_id` | FK → `users`, `ON DELETE CASCADE` |
| `refresh_token_hash` | SHA-256 of the current refresh token, unique |
| `previous_hashes` | Hashes of rotated-away tokens, for reuse detection |
| `method` | `password`, `phone` or `google` |
| `user_agent`, `ip` | For display and investigation |
| `expires_at`, `last_used_at`, `revoked_at` | A session is active when not revoked and not expired |

### `otp_codes`

| Column | Notes |
|---|---|
| `purpose` | `password_reset`, `phone_login`, `google_login`, `data_export` |
| `target` | Email or phone number; user id for `google_login` and `data_export` |
| `code_hash` | SHA-256 of the code |
| `attempts` | Wrong guesses (max 5) |
| `expires_at`, `consumed_at` | Single use |

Indexed on `(purpose, target)`. The API deletes expired rows daily.

## Schema changes

There is no separate migration tool. On start-up (`apps/api/src/config/schema.js`, when not in production or when `DB_SYNC=true`) the API:

1. Creates missing tables.
2. Adds any column a model has but the table lacks, using the model's default for existing rows, and then the indexes of the models.
3. Drops `NOT NULL` on `users.email` and `users.password` (made optional for phone/Google accounts).
4. Creates the other indexes (`CREATE INDEX IF NOT EXISTS`).
5. Fills in `issues.resolved_at` from the timeline where an older version left it empty.

When several instances start together, a PostgreSQL advisory lock lets one do this while the others wait.

It never drops, renames or narrows columns. Rules for contributors:

- Only **add** columns, and give new non-null columns a default.
- To rename or remove a column, add the new one, ship code that uses it, migrate data with a one-off script, and only then drop the old one by hand in a later release.
- Add an integration test in `apps/api/test/integration/schema.test.js` for upgrades from an older schema.

## Data retention

| Data | Kept | Removed by |
|---|---|---|
| Issues, timeline, photos | Until an admin deletes the issue | `DELETE /api/issues/:id` (cascades to updates, visits, hand-overs and photos) |
| Accounts | Until the person deletes theirs, or an operator does | `DELETE /api/account`, or by hand (see [Privacy](../security/privacy.md#requests-from-individuals)) |
| Sessions | 30 days after last use, then inactive | The API, 30 days after they ended |
| One-time codes | 2–15 minutes valid | The API, a day after they expire |
| Notifications | 90 days | The API |
| City records, visits, trials | For good | By hand, if your retention policy asks for it |
| Audit log | For good | By hand, if your retention policy asks for it |
| Backups (AWS) | `DB_BACKUP_DAYS` (default 7) + final snapshot on stack deletion | RDS |
