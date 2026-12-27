# Changelog

All notable changes to CivicFix are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org) (see [Release process](docs/deployment/release-process.md)).

## [Unreleased]

### Security

- When the database refused a statement, the log could contain its values: names, email addresses and password hashes. It now says what went wrong without them. **Delete logs from before this version, or keep them as confidential as the database.**
- Wrong passwords and codes sent at the same moment count one by one. Before, more than the five allowed could be tried. Several requests at once for a code send one message.
- An update with a photo is checked like any other. Before, a wrong field could empty an issue's title or store any text as a photo address.
- Other sites can't show the portal in a frame.
- **Android app:** no permission to record audio, and sign-ins are not part of the phone's cloud backup. Updated libraries.

### Added

- **Sample reports for a presentation:** `npm run demo-data` fills CivicFix with 47 invented reports from Bengaluru, with before and after pictures, repairs and visits, and takes them out again without touching real ones. While they are there, the portal and the app say **Demonstration**. The [walk-through](docs/product/demo.md) starts with them.
- **Report numbers** such as `CF-1A2B3C4D` in the app and the portal. The search finds them.
- **Android app:** a page that says how personal data is used, also before signing up, and a reminder to call 112 first when somebody is in danger.

### Fixed

- **The day begins at midnight in the city, not in London.** In India, before 5:30 in the morning, "today" was refused as a day in the future, and issues became overdue five and a half hours late. `TIME_ZONE` sets another city.
- The overview failed with an error on computers in India when PostgreSQL ran on a newer system: browsers call the time zone "Asia/Calcutta", a name such systems no longer know.
- **Android app:** *Sign out on all devices* did nothing when the app had not been used for 15 minutes.
- Losing the connection, or a busy server, while a session is renewed no longer signs people out of the app and the portal. A phone that lost the reply can ask again for two minutes ([ADR 0010](docs/architecture/decisions/0010-retry-time-for-refresh-tokens.md)).
- Several open tabs of the portal no longer end each other's session, and only one of them renews it.
- Text that is too long, days that don't exist and other wrong values get a `400` that says so, not a `500`. The same registration sent twice gets a `409`.

### Changed

- **Portal, issue page:** a *Progress* card is the first thing next to the photo: choose the next state, write to the resident and add the photo of the repair, and save it all at once (before: two saves). Before and after stand side by side. **Delete** moved here from the list.
- **Portal, overview:** redesigned. A sentence says how things stand, what needs attention comes first, then *Handle these first* (the five most urgent issues and why) next to a map of the unresolved ones. Workload shows who has how much. Below, *Over time* compares whole weeks, and *Did the repairs hold?* starts with the answer.
- **Portal, issues:** photos and addresses in the list, status buttons, a choice of order (also on phones, where the list is made of cards), and *Clear filters*.
- **Portal, everywhere:** a search in the header that opens a report by its number, a dark menu in groups like the sign-in page, calmer colours that are the same as in the app, and empty pages that say how to begin. *Sign out* and *Change password* are named like in the app.
- **Android app:** the list shows three to four reports on a screen instead of one. A repaired report opens with the finished work, and *Before* is one touch away. The **Report** button stands out, and its photo step is shorter. Grey text is darker and easier to read in the sun.
- **Android app:** a place without a known street is shown once, not twice, and the server address is no longer on the sign-in screen of builds made for one server.
- **API:** a title has up to 255 characters, a description up to 5,000, a name up to 100.

## [1.3.0] - 2026-12-25

CivicFix can now work beside the city's own complaint system, from its files. What it can and cannot tell, with measured results: [City records](docs/architecture/city-records.md).

### Added

- **City files:** complaints, contractor works, residents' answers from the helpline, schools, hospitals, bus stops and rain as CSV. Rows with a wrong date or place are refused with the reason. Names and phone numbers are not kept. A file sent by mistake can be taken back.
- **Closing notes are read** in English and Kannada by rules in plain text that staff can change. The words that decided are marked, and a note nobody understands goes to a person.
- **A list of closed complaints to check**, each with its reason: a resident says it is not fixed, work still to do, another agency, likely to come back, heavy rain, no detail, or one in ten at random. With a draft to approve or reject, a warning when the same spot was repaired before, a spreadsheet, a page to print for the crew and a link for the visitor that does not say why the place was chosen.
- **Other agencies:** an issue or a complaint is passed on with their number and stays open until they confirm the repair with a photo.
- **Repairs likely to come back:** a model learns from the city's own closed complaints (with positions and closing dates), is tested on newer ones, gives reasons, and is switched off when a monthly check shows that it no longer works.
- **Wards to inspect first**, tested on the past; **contractor scores** that allow for the history of the road, from 100 checked repairs on.
- **Visits after heavy rain** (15 mm) and for one repair in ten at random.
- **Ward trials:** CivicFix's list against places drawn by chance, both sealed from the first day, with a second engineer, a daily log and a report to sign.
- **Faces and number plates are hidden** in photos before they are stored, and the photo of a visit is compared with the one of the repair (a hint, with limits).
- **Urgency** of open issues with reasons: danger, schools, hospitals and bus stops nearby, failed repairs, a liability about to end.
- Letters in Kannada next to English; a draft can be rejected with a reason. The Kannada needs a native reader before its first use.
- The overview shows how long half of the reports wait until they are given to somebody.
- **Own server:** `restore-test.sh` restores the newest backup every quarter and records the result; `hand-over-data.sh` packs all records as CSV, JPEG and text for the city.
- **Helper service** (`apps/ai`, Python): photos and predictions. Optional; `setup-server.sh` starts it on servers with at least 3.5 GB of memory (`--helper on|off`).
- Sample files (`npm run demo-files`) and a [walk-through](docs/product/demo.md) to show it.
- **API:** `/api/city`, `/api/trials`, `/api/issues/:id/handover`, `/api/issues/compare-photos`; `sort=urgency`; `lang` and `decision` on notices.

### Changed

- While another agency has an issue it can't be set to `Resolved`; record their confirmation instead.
- Uploads through Caddy may be 410 MB for the city's files, 12 MB as before for everything else.

### Fixed

- Deleting an issue no longer deletes a photo that something else still shows, and `prune-uploads` knows every place that can point to a photo.
- An index on a column that an older database lacks no longer stops the API from starting after an update.

### Operational

- New tables and columns are created on start-up (`DB_SYNC=true`). Nothing is removed, and version 1.2.0 still runs on the updated database. Installed Android apps keep working.
- To update an own server: back up, then `sudo bash deploy/setup-server.sh`. The first start of the helper service looks at all stored photos, newest first, and hides faces and number plates in them for good.
- The AWS and Render set-ups do not start the helper service yet.

## [1.2.0] - 2026-12-25

### Added

- **Repair checks:** every resolved issue is visited again after 30 and 90 days, and a contractor's work once more before the liability ends. Staff record what they find with a photo and their position, on a phone if they like. If the damage is back, the issue opens again and the people who follow it are told.
- **Who must act:** a contractor (with the end of the defect liability period), another agency or the city, with a draft notice or work order to edit, print and record as sent.
- **"Is it really fixed?"** in the app for people who reported or support a repaired issue. A "no" puts a visit at the top of the staff's list.
- New reports show staff the repairs made at the same spot in the past two years.
- The overview shows how many repairs held after 30 and 90 days, what residents say, how many issues were closed with a photo, and the results per contractor.
- **API:** `/api/repair-checks`, `/api/issues/:id/repair-checks`, `/repair-answer` and `/notice`; `responsible_type`, `responsible_name` and `liable_until` on `PUT /api/issues/:id`; `resolved_at`.

### Changed

- Reopening an issue removes its resolution photo from the issue (it stays in the timeline), so an old photo no longer looks like proof of a new repair.
- Two people changing the status at the same moment now produce one timeline entry and one notification.
- The CSV export has columns for the responsible party and the liability date.

### Fixed

- **Android app:** when a report could not be sent, the reason could appear below the edge of the screen. The page now scrolls to it.

### Operational

- New tables `repair_checks` and `repair_answers` and new `issues` columns are created on start-up (`DB_SYNC=true`), and `resolved_at` is filled in from the timeline. Issues resolved before this version get no visits by themselves.

## [1.1.0] - 2026-12-25

Everything since the first test builds (1.0.0).

### Added

- **"I see this too":** citizens support an existing report instead of sending it again. Before sending, the app shows unresolved reports of the same category within 50 m. Lists can be sorted by support.
- **Notifications** under a bell in the app and the portal: a new status, note or photo on a report someone sent or supports, and issues assigned to a staff member. They are not pushed to the phone.
- **Search, sorting and paging** in the app and the portal, done by the server. Filters and search are kept in the portal's address.
- **Download my data** and **Delete my account** in the app.
- **Activity log** for admins: who changed roles, priorities, assignees and due dates, reviewed evidence, deleted issues or exported the list.
- **CSV export** of the filtered issue list.
- **API:** `limit`, `offset`, `q`, `sort` and `unresolved` on `GET /api/issues`; `counts`, `map`, `nearby`, `export.csv` and `:id/support` under `/api/issues`; `/api/notifications`; `/api/account`; `/api/audit`; `?size=thumb` for photos; `client_ref`, so that a report sent twice is saved once.
- A request id in every response and error, and one log line per request without address, search text or user.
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

- Photos are written again as JPEGs of at most 2,048 px, with a small copy for lists, before they are stored. This happens outside the main thread, two at a time: a 12 MP photo used to stop the whole API for about a second, and photos above about 45 MP could not be compared with others.
- With 50,000 reports the issue list opens in 0.1 s instead of 3.9 s and is 8 KB instead of 18.9 MB. Older app versions, which ask for everything at once, get the newest 1,000.
- A restart or deploy finishes the requests in progress first.
- Expired codes, ended sessions and notifications older than 90 days are deleted daily.
- The portal loads each page's code when it is opened, and shows a message instead of a blank page if one fails.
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

- A report whose reply got lost on a bad connection was sent, and saved, a second time.
- Several API instances starting together on a new database could fail.
- A repeated query parameter caused a `500`.
- After one failed address lookup, reports near that spot had no address for a whole day.
- A one-time code sent twice at the same moment could be accepted twice.
- **Android app:** the "Password changed" message covered the **Sign out** button.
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

- Nothing but the picture survives from an uploaded file, and only the four accepted image formats are ever decoded.
- The portal has a Content-Security-Policy: the browser runs only its own scripts and sends data only to the API.
- Each account can send at most 20 reports an hour (`REPORTS_PER_HOUR`).
- Text in the CSV export cannot run as a spreadsheet formula.
- **Account takeover:** someone who registered with another person's email kept access after the real owner signed in with Google. The first link to a citizen account now removes the earlier password and ends its sessions.
- **Photo privacy:** public photos no longer contain GPS, capture time, phone model, serial numbers or owner name. Run `npm run clean-photos -- --apply` once after upgrading to clean existing photos.
- Updated API dependencies: 20 known vulnerabilities (3 critical) down to 2 moderate, both in `uuid` through Sequelize.
- The old `create-officers.js` script, which created admins with a fixed password, was removed earlier; change any accounts it created.

### Operational

- New tables `issue_supports`, `notifications` and `audit_log`, new columns on `issues` and `photos`, and new indexes are created on start-up (`DB_SYNC=true`). Going back to the previous version works with them in place.
- The portal must be rebuilt when the API address changes, because its security policy contains it.
- New optional settings: `REPORTS_PER_HOUR`, `DB_POOL_MAX`, `LOG_REQUESTS`, `SHUTDOWN_TIMEOUT_MS`. The Docker image sets `MALLOC_ARENA_MAX=2`; without it the API could reach its 512 MB limit while many large photos arrive.
- Citizens need a new APK for the new app features. Installed ones keep working.
- New `issues` columns and an index are created on start-up (`DB_SYNC=true`, set in every deployment file here). If you turned it off, turn it on for the first start of this version.
- If you configured Vercel or Render by hand, change the root directory to `apps/admin` (Vercel) and the Dockerfile path to `apps/api/Dockerfile` (Render; `render.yaml` is already updated).
- New optional configuration for email, SMS and Google sign-in ([Sign-in providers](docs/deployment/sign-in-providers.md)). Existing deployments keep working without it.
- New tables `sessions` and `otp_codes`, and new `users` columns, are created automatically on start-up (`DB_SYNC=true`). Existing signed-in users must sign in again once after upgrading.
