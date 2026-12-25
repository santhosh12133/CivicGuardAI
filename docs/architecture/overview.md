# Architecture overview

CivicFix is an Android app and a portal around one API and one PostgreSQL database, with an optional helper service for photos and predictions.

```mermaid
flowchart LR
  subgraph Clients
    app["Android app<br/>(Expo / React Native)<br/>citizens"]
    admin["Admin portal<br/>(React + Vite, static)<br/>staff and admins"]
  end

  subgraph API["CivicFix API (Node.js 24 + Express)"]
    routes["/api/auth · /api/issues · /api/city<br/>/api/trials · /uploads/:name · /health"]
    mw["CORS · security headers · rate limits<br/>JWT + session check · role checks"]
    evidence["Evidence checks<br/>EXIF date + GPS · pHash"]
  end

  db[("PostgreSQL<br/>users · sessions · otp_codes<br/>issues · issue_updates · photos")]

  helper["Helper service (Python)<br/>faces and plates · photo comparison<br/>repeat complaints. Keeps no data"]
  files["The city's own files<br/>(CSV)"]
  nominatim["OpenStreetMap Nominatim<br/>(reverse geocoding)"]
  ses["Amazon SES<br/>(email codes)"]
  sns["Amazon SNS<br/>(SMS codes)"]
  google["Google OAuth 2.0"]

  app -- "HTTPS + Bearer token" --> routes
  admin -- "HTTPS + Bearer token" --> routes
  routes --> mw --> evidence
  API --> db
  files -- "sent by an admin" --> admin
  API -. optional .-> helper
  API -. optional .-> nominatim
  API -. optional .-> ses
  API -. optional .-> sns
  API -. optional .-> google
```

## Components

| Component | Location | Responsibility |
|---|---|---|
| API | [`apps/api/`](../../apps/api/README.md) | Accounts and sessions, issue lifecycle, evidence checks, photo storage and serving, statistics |
| Admin portal | [`apps/admin/`](../../apps/admin/README.md) | Staff triage issues, change status/category, add notes and resolution photos; admins manage staff |
| Android app | [`apps/mobile/`](../../apps/mobile/README.md) | Citizens sign up, report issues with a photo and location, follow their reports |
| Helper service | [`apps/ai/`](../../apps/ai/README.md) | Hides faces and number plates, compares photos, predicts repeat complaints. Internal network only |
| Infrastructure | [`infra/aws/`](../../infra/aws/README.md) | CloudFormation templates for AWS |
| End-to-end tests | [`e2e/`](../../e2e/README.md) | Playwright (portal) and Maestro (Android) suites |

### API internals

```text
apps/api/
├── server.js              start-up: config checks, DB connect, schema sync, listen; clean stop
└── src/
    ├── app.js             Express app: middleware order, routes, /uploads, /health
    ├── config/            db.js (Sequelize + TLS), schema.js (additive schema sync)
    ├── constants/         issue categories
    ├── routes/            URL → validation → controller (express-validator)
    ├── controllers/       auth, issues, repair checks, notifications, account (request handling)
    ├── middleware/        request id and log, auth, rate limiter, upload (multer), error handler
    ├── models/            Sequelize models and associations
    ├── services/          sessions, OTP codes, email/SMS, Google, AWS SigV4, evidence, photo processing,
    │                      issue queries, repair checks, the city's files and what follows from them,
    │                      ward trials, notifications, audit log, regular work
    └── utils/             EXIF/photo dates, pHash, geocoding, photo store, CSV, serialisers
```

Request pipeline, in order (`src/app.js`):

1. Request id (`X-Request-Id`) and, in production, one log line per request.
2. CORS allow-list (`CORS_ORIGINS`; requests without an `Origin`, such as the Android app, are allowed).
3. Compression, then JSON / form body parsing with a 1 MB limit.
4. Security headers (`nosniff`, `X-Frame-Options: DENY`, `no-referrer`, a Content-Security-Policy that allows nothing, HSTS in production).
5. Global rate limit: `RATE_LIMIT_MAX` requests per minute per IP (default 300). Sign-in routes have a stricter limiter (`AUTH_RATE_LIMIT_MAX`, default 30), and sending reports is limited per account (`REPORTS_PER_HOUR`, default 20).
6. Refusal of repeated query parameters, so handlers only ever see text.
7. Routes. Protected routes verify the access token, load the user and check the session is still active, then check the role.
8. Error handler: JSON `{ message, requestId }`; 5xx details hidden in production.

On `SIGTERM` the API stops accepting connections, finishes the requests in progress (at most `SHUTDOWN_TIMEOUT_MS`) and closes the database, so a deploy does not cut off an upload.

## Key flows

### Reporting an issue

```mermaid
sequenceDiagram
  actor C as Citizen (app)
  participant A as API
  participant D as PostgreSQL
  participant N as Nominatim

  C->>A: GET /api/issues/nearby (is it already reported?)
  A-->>C: unresolved reports close by; the citizen may support one instead
  C->>A: POST /api/issues (multipart: photo, title, category, lat, lon, client_ref)
  A->>A: multer saves photo (≤10 MB, JPEG/PNG/GIF/WebP)
  A->>A: read EXIF: camera data, capture date ≤24 h old and not in the future,<br/>photo GPS within 200 m of device GPS
  alt evidence rejected
    A-->>C: 400 with a reason; the photo is deleted
  end
  A->>A: write the photo again as a JPEG ≤2048 px + thumbnail, without metadata
  A->>D: store both
  A->>D: pHash; ≥90 % similar to an existing photo → needs_review
  A->>N: reverse geocode (cached 24 h; optional)
  A->>D: insert issue (status Open) and first timeline entry
  A-->>C: 201 issue
```

Rules and edge cases: [Evidence validation](evidence-validation.md). `client_ref` is an id the app makes up for the report: if the reply is lost and the app sends it again, it gets the first report back.

### Resolving an issue

Staff open the issue in the portal and `PUT /api/issues/:id` with a new status, category, a note and optionally a resolution photo. Each change is recorded as an `issue_updates` row, which the citizen sees as a timeline in **My Reports**. In the same transaction the reporter and everyone who supports the issue get a notification, and changes to priority, assignee, due date or review state go to the audit log.

```mermaid
stateDiagram-v2
  state "In Progress" as InProgress
  [*] --> Open: citizen reports
  Open --> InProgress
  InProgress --> Resolved: optional resolution photo
  Open --> Resolved
  Resolved --> Open: a visit finds the damage back
```

A resolved issue is visited again after 30 and 90 days and opens again if the damage is back: [Repair checks](repair-checks.md).

New reports always start `Open`. Staff and admins may set any of the three statuses at any time (including reopening); a photo uploaded while the issue is, or becomes, `Resolved` is stored as the resolution photo.

### The city's own complaints

An admin sends the city's CSV file; closing notes are read, the doubtful closures listed, visited or passed on, and damage opens a normal issue: [City records](city-records.md).

### Signing in

Access tokens are short-lived JWTs tied to a server-side session; refresh tokens rotate on every use. Password, phone + SMS code and Google sign-in all end in the same session. Details: [Authentication](authentication.md).

## Data storage

All state is in PostgreSQL, including photo bytes (`photos` table), so the API containers are stateless and can be replaced at any time. A local `uploads/` folder is only a cache. Schema: [Data model](data-model.md).

## Deployment topology (AWS)

```mermaid
flowchart TB
  gh["GitHub Actions<br/>(OIDC role, no keys)"]
  subgraph aws["AWS account, one region (default ap-south-1)"]
    ecr["ECR<br/>API images"]
    subgraph ecs["ECS Express Mode (Fargate)"]
      alb["HTTPS endpoint<br/>*.ecs.region.on.aws"]
      task["API tasks (1–2)<br/>0.5 vCPU / 1 GB"]
    end
    rds[("RDS PostgreSQL 17<br/>private, encrypted")]
    sm["Secrets Manager<br/>DB password · JWT secret"]
    cf["CloudFront"] --> s3["S3<br/>admin portal files"]
    cw["CloudWatch Logs<br/>/civicfix/api"]
  end
  gh --> ecr & ecs & s3
  alb --> task --> rds
  task --> sm
  task --> cw
  task -. task role .-> sessns["SES / SNS"]
```

Full detail: [Deploy on AWS](../deployment/aws.md) and [`infra/aws/`](../../infra/aws/README.md).

## Scaling and performance

| Concern | Current behaviour | When it matters |
|---|---|---|
| API instances | 1–2 Fargate tasks, stateless | Raise `MaxTasks` in `infra/aws/api.yml` |
| Rate limits | In memory, per task | With several tasks each enforces its own limit; move to a shared store (e.g. Redis) for exact limits |
| Geocoding cache | In memory, 24 h (10 minutes after a failed lookup), 1,000 entries, per task | Nominatim's usage policy allows ~1 request/s; use a commercial geocoder at scale |
| Issue lists | Paged, sorted and filtered in PostgreSQL; clients load 20–100 at a time and thumbnails instead of photos | Search scans the matching text; add a trigram index (`pg_trgm`) beyond a few hundred thousand issues |
| Photo processing | Two at a time per task in native threads; about 0.4 s for a 12 MP photo | More CPU per task, or more tasks |
| Duplicate detection | PostgreSQL compares a new photo's pHash with every stored hash | Linear: about 0.35 s for 300,000 issues; index or bucket hashes beyond that |
| Photo storage | Bytes in PostgreSQL (typically 0.2–0.6 MB per photo), served by the API with a 1-day cache header | Move to S3 + CloudFront when the database grows past a few tens of GB ([ADR 0003](decisions/0003-store-photos-in-postgresql.md)) |
| Repair checks | Two or three rows per resolved issue; the list is paged | Not a concern at city scale |
| City files | Read in parts of 1,000 rows in the background: 13 lakh rows in about 70 s with 340 MB; the list, search and wards stay under half a second to a second with 11 lakh complaints | Search scans the matching text |
| Helper service | One photo and one learning job at a time | A second container |
| Database | `db.t4g.micro`, single AZ | Set `DB_INSTANCE_CLASS`; enable Multi-AZ for higher availability |

Measured with 50,000 reports on two CPU cores (API, PostgreSQL and the load on one machine), before and after paging and native photo processing:

| | Before | Now |
|---|---|---|
| Opening the list | 3.9 s, 18.9 MB | 0.1 s, 8 KB |
| Sending a 12 MP photo, six people at once | 6.0 s | 1.8 s |
| Longest wait for others meanwhile | 1.0 s | 0.1 s |
| Stored per detailed 12 MP photo | 4.5 MB | 0.6 MB |
| Peak memory over 80 photos of 12–50 MP, eight at once | over 1.1 GB | 0.3 GB |

## Architecture decisions

The reasons behind the main choices are recorded as [architecture decision records](decisions/README.md).
