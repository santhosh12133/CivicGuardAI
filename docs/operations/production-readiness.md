# Production readiness

Where CivicFix stands against a production launch checklist. ✅ done and verified by automated tests or the deploy workflow · 🟡 partly done, or needs the operator to act · ⬜ not done yet.

Last reviewed: 2026-12.

## Application

| Area | Status | Evidence / next step |
|---|---|---|
| Authentication: hashed passwords, lockout, rate limits | ✅ | `auth.test.js`, `sessions.test.js` |
| Revocable sessions, refresh rotation, sign-out everywhere | ✅ | `sessions.test.js`, `hardening.test.js`, `apps/mobile/test`, Playwright session tests |
| Password reset, phone and Google sign-in | 🟡 | Implemented and tested; operator must configure SES, SNS (DLT) and Google ([Sign-in providers](../deployment/sign-in-providers.md)) |
| Role-based access for every endpoint | ✅ | `issues.test.js`, `features.test.js` |
| Input validation and upload limits | ✅ | `app.test.js`, `hardening.test.js`, `evidence.test.js` |
| Evidence checks (date, GPS, metadata, duplicates) | ✅ | `evidence.test.js`, Android flow `03-report-issue` |
| Photos survive restarts and redeploys | ✅ | Stored in PostgreSQL ([ADR 0003](../architecture/decisions/0003-store-photos-in-postgresql.md)) |
| Schema upgrades on existing databases | ✅ | `schema.test.js`; additive-only rule |
| Audit log of staff and admin actions | ✅ | `community.test.js`; portal → Activity ([Threat model T20](../security/threat-model.md)) |
| Self-service account deletion and data download | ✅ | `account.test.js`, Android flow `09-nearby-and-delete-account` ([Privacy](../security/privacy.md#requests-from-individuals)) |
| Lists, search and map with tens of thousands of reports | ✅ | Paged in the database, `lists.test.js`; measured with 50,000 ([figures](../architecture/overview.md#scaling-and-performance)) |
| Restarts and deploys don't cut off requests | ✅ | `production.test.js` |
| Large photos don't slow others down | ✅ | `photoProcessing.test.js`; up to 108 MP tried |
| Repairs are checked again, with proof and a responsible party | ✅ | `repairs.test.js`, `repairNotice.test.js`, portal test, Android flow `07-resolution-photo` ([Repair checks](../architecture/repair-checks.md)) |
| The city's files, closing notes, list to check, hand-over to agencies | ✅ | `city.test.js`, `handover.test.js`, `noteReader.test.js`, portal tests; read Bengaluru's 13 lakh public rows ([measured](../architecture/city-records.md#measured)) |
| Kannada rules and letters | 🟡 | 85% of 80 test notes. A native reader must check rules and letters |
| Prediction of repeat complaints | 🟡 | Works on Chicago's data. Needs the city's file **with positions and closing dates**; the portal shows the test before anyone relies on it |
| Contractor scores | 🟡 | Shown from 100 checked repairs on. None exist yet |
| Faces and number plates hidden | ✅ | `apps/ai/tests`, server workflow. Needs the helper service (3.5 GB of memory) |
| Photo comparison | 🟡 | A hint only; measured with simulated repairs, not yet with real ones |
| Ward trial with sealed lists and a report to sign | 🟡 | Software ready (`trial.test.js`). **No trial has been run: until a ward has, CivicFix is a tested prototype (TRL 5 to 6), not TRL 7** |
| Records can be handed over in open formats | ✅ | `openCopy.test.js`, server workflow |
| Push notifications | ⬜ | People see changes when they open the app; push needs a Firebase project |
| Photos re-encoded without metadata before publishing | ✅ | `evidence.test.js`. After upgrading an existing database, run `npm run clean-photos -- --apply` once |

## Infrastructure (AWS)

| Area | Status | Evidence / next step |
|---|---|---|
| Infrastructure as code | ✅ | `infra/aws/*.yml`, linted in CI |
| HTTPS for API and portal | ✅ | ECS Express Mode endpoint, CloudFront |
| Private, encrypted database with TLS | ✅ | `base.yml`; TLS verified against the RDS CA |
| Automated backups and point-in-time restore | ✅ | 7 days by default |
| Backups of an own server restored by a job every quarter | ✅ | `restore-test.sh`, server workflow. Copy the backups to another machine yourself |
| Restore drill performed | ⬜ | Run the [restore drill](backup-and-recovery.md#restore-drill) once and record the time taken |
| Secrets in Secrets Manager, no long-lived AWS keys | ✅ | OIDC deploy role; task role limited to SES/SNS |
| Multi-AZ database | ⬜ | Optional; doubles database cost |
| WAF / shared rate limiting | ⬜ | Before heavy public use ([ADR 0006](../architecture/decisions/0006-in-process-rate-limiting.md)) |
| Helper service on AWS | ⬜ | Runs with Docker Compose. The AWS templates and Render do not start it; CivicFix works there without hiding faces, comparing photos and predicting |
| Custom domain names | ⬜ | Not automated by the templates yet; the default `*.on.aws` and `*.cloudfront.net` HTTPS addresses work |

## Delivery

| Area | Status | Evidence / next step |
|---|---|---|
| CI on every change | ✅ | `ci.yml` |
| End-to-end tests on every PR | ✅ | `e2e.yml` (44 portal tests, 9 Android flows) |
| Automated deploy with health gate | ✅ | `deploy-aws.yml` |
| Signed Android releases | 🟡 | Workflow ready; operator adds the signing secrets |
| Branch protection on `main` | 🟡 | Operator enables it ([CI/CD](../reference/ci-cd.md#recommended-branch-protection-for-main)) |
| Dependency updates | ✅ | Dependabot |
| Versioned releases and changelog | ✅ | [Release process](../deployment/release-process.md), `CHANGELOG.md` |

## Operations

| Area | Status | Evidence / next step |
|---|---|---|
| Centralised logs, with a request id in every response | ✅ | CloudWatch `/civicfix/api`, 30 days ([Monitoring](monitoring.md)) |
| Health endpoint | ✅ | `/health` checks the database |
| Alarms and uptime monitoring | 🟡 | Recommended alarms in [Monitoring](monitoring.md#recommended-alarms); operator creates them |
| Error tracking (e.g. Sentry) | ⬜ | Optional |
| Budget alert | 🟡 | Operator sets it in AWS Billing |
| Incident response and runbooks | ✅ | [Incident response](incident-response.md), [Runbook](runbook.md) |

## Go-live sign-off

Before announcing the service to citizens:

- [ ] All 🟡 items above are done
- [ ] [Launch checklist](../deployment/README.md#launch-checklist) passed on the production deployment
- [ ] Restore drill done
- [ ] A privacy notice is published ([Privacy](../security/privacy.md))
- [ ] Named people for on-call and for admin account approvals
