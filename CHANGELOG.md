# Changelog

All notable changes to CivicFix are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org) (see [Release process](docs/deployment/release-process.md)).

## [Unreleased]

### Added

- **Admin dashboard:** refreshed design with light/dark mode and a mobile-friendly layout; Overview charts (reported vs resolved for 7/30/90 days, status, open work by priority, workload per person); a **Map** of all issues (OpenStreetMap); issue **assignment, priority and due dates** with "Assign to me", list columns, filters (me / unassigned / person, priority, overdue) and overdue highlighting.
- **API:** `priority`, `assigned_to`, `due_date` on issues (staff-only), `GET /api/issues/assignees`, triage filters on `GET /api/issues`, and date-range statistics with a daily series on `GET /api/issues/stats`.
- **Docker Compose deployment on Oracle Cloud** (`docker-compose.yml`, `deploy/`): `oracle-cloudshell-create.sh` creates an Always Free VM from Cloud Shell that installs itself; `setup-server.sh` runs CivicFix with its own Caddy (free HTTPS) or behind Medical Claim AI's Caddy on a shared server; daily backups; admin portal Docker image. Tested on x86_64 and arm64 in CI.
- **Sign-in:** phone number + SMS code (Amazon SNS, India DLT), Sign in with Google, and "Forgot password" with an emailed code (Amazon SES), in both the admin portal and the app. Each method switches on only when configured (`GET /api/auth/providers`).
- **Secure sessions:** 15-minute access tokens, rotating refresh tokens with reuse detection, server-side sign-out, "sign out everywhere", other devices signed out after a password change, account lockout after five wrong passwords, stricter rate limit on sign-in endpoints.
- **Features:** issue categories with filters; My Reports; reporter shown to staff; public updates timeline with staff notes and resolution photos; admin overview statistics; staff management (add with one-time password, change role, reset password); change password in portal and app; server address setting in the app.
- **AWS deployment:** CloudFormation templates and GitHub Actions workflows (OIDC, no keys) for RDS, ECS Express Mode and S3 + CloudFront; admin task workflow for creating staff and pruning photos; API task role limited to sending email and SMS.
- **Android releases:** signed APK built, launch-tested on an emulator and published to GitHub Releases.
- **Tests:** backend unit and integration suites on PostgreSQL; Playwright (admin portal) and Maestro (Android) end-to-end suites on every pull request.
- **Repository:** structured documentation in `docs/` (architecture, ADRs, API, deployment, operations, security, testing, reference); `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue forms, CODEOWNERS, Dependabot, EditorConfig; root convenience scripts; admin lint in CI.
- **Evidence review:** the portal shows what each photo proved (when it was taken, how far from the spot), why a report needs review, and possible duplicates (a similar photo, or the same category within 50 m). Staff can mark a report as reviewed or send it back; before, the flag could never be cleared.
- **API:** `review_reasons`, `evidence`, `reviewer`, `reviewed_at` and `possible_duplicates` for staff; `needs_review` accepted by `PUT /api/issues/:id`.
- `npm run clean-photos` removes metadata from photos stored by earlier versions.

### Changed

- "Verified" in the portal now means the photo's own date and GPS were confirmed. Photos without GPS show "Location unconfirmed".
- Duplicate photos are compared in PostgreSQL (14 or later) instead of loading every hash into the API.
- The address lookup runs after the evidence checks, so rejected photos are answered at once.
- `exiftool-vendored` 39, `image-hash` 8 and `multer` 2; the deploy workflow tests on Node.js 24, the version the API runs on (the new libraries don't load on 18).
- **Android app redesign:** one design system (`apps/mobile/src/ui`) with the CivicFix palette and the admin dashboard's status colours; native screen transitions; loading placeholders; a Reported > In progress > Resolved progress tracker on cards and the issue screen; status filters with counts; a three-step report form; settings-style profile; shared sign-in layout.
- **Repository layout:** the apps moved to `apps/api` (was `backend/`), `apps/admin` (was `admin/`) and `apps/mobile` (was `mobile/`); packages renamed `civicfix-api`, `civicfix-admin`, `civicfix-mobile`. Prettier config moved to the root.
- Replaced the placeholder app icons and the portal's Vite icon with a CivicFix icon.
- Report creation no longer logs request bodies, coordinates or EXIF details.
- Photos are stored in PostgreSQL, so they survive restarts and redeploys.
- Default rate limit raised to 300 requests/minute per IP and made configurable (`RATE_LIMIT_MAX`).
- Emails are case-insensitive for sign-in.
- JWT verification accepts only HS256.
- Maintenance scripts renamed: `test:connection` → `check:connection`, `test-geocoding` → `check:geocoding`.

### Fixed

- Reports without a photo were accepted as if verified; they are now flagged for review.
- Photos whose GPS the phone had blanked to `0,0` were rejected as thousands of kilometres away.
- A report and its first timeline entry, or an update and its entry, can no longer be saved only in part.
- **Admin map:** OpenStreetMap refused the map tiles ("Access blocked") because the site sent no referrer; Caddy now sends `strict-origin-when-cross-origin` and `setup-server.sh` restarts Caddy so Caddyfile changes apply.
- **Android app:** the issue screen now refreshes when shown and on pull-down, the resolution photo appears right under the progress tracker, and resolved cards show the fix photo.
- New issues can no longer be created with a status other than `Open`.
- The 24-hour photo rule could be bypassed by removing `DateTimeOriginal` (filesystem dates were used); only embedded dates count now.
- Photos dated in the future were accepted.
- Rejected photos stayed in `uploads/` and could be viewed; they are now deleted.
- Android photo uploads always failed ("Network Error") because of a multipart `Content-Type` problem.
- Database TLS settings were lost when `DATABASE_URL` contained `sslmode`.

### Removed

- One-off column migration scripts (`add-*-column`, `fix-address-column`) and image-hash probes; schema upgrades happen automatically at start-up.
- `backend/PHOTO_UPLOAD_SETUP.md`, `backend/TROUBLESHOOTING.md`, `backend/VIEW_USERS.md`, root `DEPLOYMENT.md` and `PRODUCTION_READINESS.md` (content moved into `docs/`).

### Security

- **Account takeover:** someone who registered with another person's email kept access after the real owner signed in with Google. The first link to a citizen account now removes the earlier password and ends its sessions.
- **Photo privacy:** public photos no longer contain GPS, capture time, phone model, serial numbers or owner name. Run `npm run clean-photos -- --apply` once after upgrading to clean existing photos.
- Updated API dependencies: 20 known vulnerabilities (3 critical) down to 2 moderate, both in `uuid` through Sequelize.
- The old `create-officers.js` script, which created admins with a fixed password, was removed earlier; change any accounts it created.

### Operational

- New `issues` columns and an index are created on start-up (`DB_SYNC=true`, set in every deployment file here). If you turned it off, turn it on for the first start of this version.
- If you configured Vercel or Render by hand, change the root directory to `apps/admin` (Vercel) and the Dockerfile path to `apps/api/Dockerfile` (Render; `render.yaml` is already updated).
- New optional configuration for email, SMS and Google sign-in ([Sign-in providers](docs/deployment/sign-in-providers.md)). Existing deployments keep working without it.
- New tables `sessions` and `otp_codes`, and new `users` columns, are created automatically on start-up (`DB_SYNC=true`). Existing signed-in users must sign in again once after upgrading.
