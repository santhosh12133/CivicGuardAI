<div align="center">

# CivicFix

**Report a civic problem with one photo. Watch it get fixed.**

Citizens report potholes, broken streetlights, garbage and drainage problems from an Android app. Every photo is checked on the server: it must have been taken in the last 24 hours, and its GPS position, when it has one, must match the reported spot. Municipal staff triage and resolve reports in a web portal, and citizens follow each report through a public timeline.

[![CI](https://github.com/santhosh12133/CivicGuardAI/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/santhosh12133/CivicGuardAI/actions/workflows/ci.yml)
[![End-to-end](https://github.com/santhosh12133/CivicGuardAI/actions/workflows/e2e.yml/badge.svg)](https://github.com/santhosh12133/CivicGuardAI/actions/workflows/e2e.yml)
![Node.js](https://img.shields.io/badge/node-24%20%7C%2020-339933?logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![Expo](https://img.shields.io/badge/Expo-SDK%2054-000020?logo=expo)

[Documentation](docs/README.md) · [Deploy](docs/deployment/README.md) · [API](docs/api/reference.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

</div>

---

## Features

| Citizens (Android app) | Staff and admins (web portal) |
|---|---|
| Sign in with email, phone number + SMS code, or Google | Queue of reports with status, category, reporter, search and filters |
| Report an issue: photo, category, location | Change status and category, post notes, upload a resolution photo |
| See what is already reported nearby and tap **I see this too** | Assign, prioritise and set due dates; map of the city; CSV export |
| Follow **My Reports**, their timeline and notifications | Overview: backlog, overdue, needs review, average time to resolve |
| After a repair, answer **Is it really fixed?** | Visit every repair again after 30 and 90 days; draft a notice to the contractor or agency that must act |
| Get faces and number plates in photos hidden | Read the city's own complaint files: doubtful closing notes (English and Kannada), repairs likely to come back, wards to inspect first |
| Browse and search all issues | Add staff, change roles, reset passwords, read the activity log (admins) |
| Download my data, delete my account | Notified when an issue is assigned to them |

**Under the hood**

- **Evidence checks** — embedded capture date ≤ 24 h, photo GPS ≤ 200 m from the reporter, camera metadata required, perceptual-hash duplicate detection. Staff see what each photo proved and which reports may be the same problem; the public sees photos without their metadata ([details](docs/architecture/evidence-validation.md)).
- **Secure sessions** — 15-minute access tokens, rotating refresh tokens with reuse detection, real sign-out and "sign out everywhere", account lockout ([details](docs/architecture/authentication.md)).
- **"Resolved" is checked** — every repair is visited again with a photo; if the damage is back the issue opens again, with who is liable and until when ([details](docs/architecture/repair-checks.md)).
- **Works beside the city's system** — it reads a CSV file, marks the words in each closing note that decided, drafts the message, passes cases to other agencies and proves its use in a ward trial with sealed lists ([details, measured results and limits](docs/architecture/city-records.md)).
- **Built for a whole city** — lists, search and map are paged in the database (0.1 s with 50,000 reports), photos are shrunk in native threads, a lost connection never makes a second report, and deploys finish the requests in progress ([figures](docs/architecture/overview.md#scaling-and-performance)).
- **One-click AWS deployment** — CloudFormation + GitHub Actions with OpenID Connect: no AWS keys anywhere ([guide](docs/deployment/aws.md)).
- **Tested end to end** — API integration tests on PostgreSQL, Playwright for the portal and Maestro on an Android emulator on every pull request.

## Architecture

```mermaid
flowchart LR
  app["Android app<br/>Expo / React Native"] -- HTTPS --> api
  portal["Admin portal<br/>React + Vite"] -- HTTPS --> api
  api["CivicFix API<br/>Node.js + Express"] --> db[("PostgreSQL<br/>data + photos")]
  api -. optional .-> ai["Helper service<br/>Python: photos, prediction"]
  api -. optional .-> ext["SES · SNS · Google · Nominatim"]
```

| Part | Stack | Folder |
|---|---|---|
| API | Node.js 24, Express, Sequelize, ExifTool, sharp | [`apps/api/`](apps/api) |
| Admin portal | React 19, Vite, MUI | [`apps/admin/`](apps/admin) |
| Android app | Expo SDK 54, React Native 0.81, React Native Paper | [`apps/mobile/`](apps/mobile) |
| Helper service | Python 3.13, FastAPI, OpenCV, LightGBM | [`apps/ai/`](apps/ai) |
| Infrastructure | AWS CloudFormation (ECS Express Mode, RDS, CloudFront) | [`infra/aws/`](infra/aws) |
| End-to-end tests | Playwright, Maestro | [`e2e/`](e2e) |

More: [Architecture overview](docs/architecture/overview.md) · [Project structure](docs/getting-started/project-structure.md).

## Quick start (local)

Requires Node.js 24.15+ (24.x) for the API, Node.js 20 for the admin portal and mobile app, and Docker.

```bash
git clone https://github.com/santhosh12133/CivicGuardAI.git && cd CivicGuardAI
npm run install:all

docker run --name civicfix-db -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=civicfix postgres:17

cp apps/api/.env.example apps/api/.env     # set DATABASE_URL and JWT_SECRET
cp apps/admin/.env.example apps/admin/.env
npm run dev:api                        # http://localhost:5000
npm run dev:admin                      # http://localhost:5173
```

Create an admin account with `npm run create-staff --prefix apps/api -- --email you@example.com --name "You" --role admin`. To run the app on a phone, see [Local development](docs/getting-started/local-development.md).

## Deploy

| Option | For | Guide |
|---|---|---|
| **AWS** | Production: private database with backups, HTTPS, automatic deploys | [Deploy on AWS](docs/deployment/aws.md) |
| **Own server** | Oracle Cloud's free VM or any Ubuntu server, with Docker Compose | [Oracle Cloud](docs/deployment/oracle-cloud.md) |
| Render + Vercel | Free trial (database deleted after ~6 weeks) | [Deploy on Render + Vercel](docs/deployment/render-vercel.md) |

The Android APK is built, tested on an emulator and published to **Releases** by GitHub Actions ([Android app releases](docs/deployment/android-app.md)).

## Testing

```bash
npm run test:unit                                                    # no database
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/civicguard_test npm test
```

Integration tests **erase** the `TEST_DATABASE_URL` database. End-to-end suites run in CI on every pull request; see [Testing](docs/testing/strategy.md).

## Documentation

All documentation is in [`docs/`](docs/README.md):

- **Understand** — [Product](docs/product/overview.md) · [Architecture](docs/architecture/overview.md) · [Data model](docs/architecture/data-model.md) · [Decisions](docs/architecture/decisions/README.md)
- **Build** — [Local development](docs/getting-started/local-development.md) · [API reference](docs/api/reference.md) · [Configuration](docs/reference/configuration.md) · [Testing](docs/testing/strategy.md)
- **Run** — [Deployment](docs/deployment/README.md) · [Runbook](docs/operations/runbook.md) · [Monitoring](docs/operations/monitoring.md) · [Incident response](docs/operations/incident-response.md) · [Backup and recovery](docs/operations/backup-and-recovery.md)
- **Secure** — [Security overview](docs/security/overview.md) · [Threat model](docs/security/threat-model.md) · [Privacy](docs/security/privacy.md)

## Project status

The platform is feature-complete for a first municipal pilot, tested on public city data but **not yet used by a ward** ([what was measured](docs/architecture/city-records.md#measured)). What remains before a public launch — operator setup such as branch protection, alarms and a restore drill, plus a few planned improvements — is tracked in [Production readiness](docs/operations/production-readiness.md). Changes are recorded in the [changelog](CHANGELOG.md).

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow and standards, and the [Code of Conduct](CODE_OF_CONDUCT.md). Report security issues privately as described in [SECURITY.md](SECURITY.md).

## License

No license has been chosen yet, so all rights are reserved by the author. Add a `LICENSE` file before accepting outside contributions or reuse.

---

Portfolio: [CivicFix engineering case study](https://santhoshkumarn.vercel.app/#civicfix).
