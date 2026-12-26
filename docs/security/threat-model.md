# Threat model

What CivicFix protects, from whom, how, and which risks remain. Review this when adding an endpoint, a data field, an external service or a new kind of user. Controls are described in the [security overview](overview.md).

## Assets

| Asset | Why it matters |
|---|---|
| Accounts and sessions | Taking over a staff/admin account changes or deletes civic records |
| Personal data | Names, emails, phone numbers of citizens and staff |
| Report locations and photos | Reveal where people were; photos may show people, homes, number plates |
| Integrity of reports | Fake or manipulated reports waste crews' time and erode trust |
| Issue status history | Public accountability for what was fixed and when |
| Availability | Citizens must be able to report; staff must be able to triage |
| Infrastructure credentials | Database password, JWT secret, AWS deploy role, Android signing key |

## Actors

| Actor | Capability |
|---|---|
| Anonymous internet user | Calls public endpoints, tries sign-in, scrapes public issues |
| Malicious citizen | Has a valid citizen account; can modify the app and craft requests and photos |
| Compromised staff account | Valid staff session |
| Network attacker | Observes or tampers with traffic on public Wi-Fi |
| Supply-chain attacker | Publishes a malicious npm package or GitHub Action |
| Insider with repository write access | Can change code and workflows |

## Trust boundaries

```mermaid
flowchart LR
  subgraph untrusted["Untrusted"]
    app["Android app<br/>(can be modified)"]
    browser["Browser"]
    photo["Photo + EXIF<br/>(attacker-controlled)"]
  end
  subgraph api["API boundary: auth · validation · limits"]
    srv["CivicFix API"]
  end
  subgraph private["Private network"]
    db[("PostgreSQL")]
    helper["Helper service"]
  end
  subgraph third["Third parties"]
    g["Google"]
    aws["SES / SNS"]
    osm["Nominatim"]
  end
  app -- HTTPS --> srv
  browser -- HTTPS --> srv
  photo --> app
  srv --> db & helper
  srv --> g & aws & osm
  gh["GitHub Actions (OIDC)"] -- deploys --> srv
```

Everything arriving at the API — headers, bodies, files, EXIF, OAuth redirects, provider responses — is treated as untrusted.

## Threats (STRIDE)

| # | Threat | Category | Mitigation | Residual risk |
|---|---|---|---|---|
| T1 | Password guessing / credential stuffing | Spoofing | bcrypt; lockout after 5 failures, also when they are sent at once (`hardening.test.js`); per-IP auth rate limit; generic errors | Lockout can be triggered deliberately against a known email (15-minute denial); limits are per instance |
| T2 | Stolen access token | Spoofing | 15-minute lifetime; session check on every request; HTTPS | Portal tokens are in `localStorage`, readable by any script injected into the portal. No XSS is known, React escapes output, and the Content-Security-Policy blocks foreign scripts and sending data elsewhere |
| T3 | Stolen refresh token | Spoofing | Rotation with reuse detection revokes all sessions; hashed at rest | A thief who uses it *before* the owner does keeps access until the owner's next refresh fails and they sign in again. The same holds within two minutes after the owner's refresh ([ADR 0010](../architecture/decisions/0010-retry-time-for-refresh-tokens.md)) |
| T4 | Guessing email/SMS codes | Spoofing | 6 digits, 5 tries per code (counted before comparing), 10–15 min expiry, cooldown, 5 per hour | ~5 × 5 = 25 guesses/hour per target: 1 in 40,000 per hour |
| T5 | SMS pumping (sending many SMS for cost) | DoS / cost | Per-number cooldown and hourly limit, also for requests sent at once; auth rate limit per IP | Many numbers from many IPs; set SNS spend limits and alarms |
| T6 | Forged Google sign-in | Spoofing | ID token signature, issuer, audience, expiry, nonce, verified email; signed `state`; the first link to a citizen account drops a password set before the email was proven and ends its sessions (`signin-methods.test.js`) | Depends on Google; linking by verified email means whoever controls the Google account for an email controls the CivicFix account with that email |
| T7 | Citizen escalates to staff | Elevation | Role from database; public sign-up only creates citizens; role routes enforced server-side | — |
| T8 | Accessing another citizen's data | Information disclosure | Reporter fields only for staff/admin; `mine` filter uses the session's user | Issue content (description, photo, location) is public by design |
| T9 | Fake report with old or remote photo | Tampering | EXIF date ≤ 24 h, GPS ≤ 200 m, metadata required, duplicate detection; reports with nothing to check are flagged for review with the reason; staff see whether the photo itself confirmed the location | EXIF can be forged; photos without GPS are accepted and shown as "Location unconfirmed" ([evidence limitations](../architecture/evidence-validation.md#known-limitations)) |
| T10 | Malicious file upload | Tampering / Elevation | MIME allow-list, 10 MB, only four decoders enabled, pixel limit, every photo written again as a new JPEG, random names, strict serve pattern, `nosniff`, ExifTool timeout | A flaw in ExifTool or the image library; Dependabot keeps both current and the container runs as a non-root user |
| T11 | Request flooding | DoS | Global and auth rate limits; reports per account per hour; lists paged; photos processed two at a time outside the main thread; body limits; ECS scaling | Limits are per instance and per IP; no WAF in front of the API |
| T12 | SQL injection | Tampering | Sequelize parameters; validated inputs | — |
| T13 | Open redirect via Google flow | Spoofing | Redirect targets fixed by configuration (`ADMIN_URL`, `APP_REDIRECT_URI`), not request parameters | — |
| T14 | Secret leakage | Information disclosure | Secrets Manager; `.gitignore`; no secrets in logs | Developers' local `.env` files |
| T15 | Malicious dependency or action | Tampering | Lock files, `npm ci`, Dependabot, actions pinned to major versions | Major-version pins can move; pin to SHAs for stricter control |
| T16 | Malicious change merged to `main` deploys | Elevation | OIDC role limited to `main`; CI and review | Requires branch protection to be enabled by the owner |
| T17 | Database exposure | Information disclosure | Private RDS (no public access), security group limited to the VPC, TLS, encryption at rest | Anything else running in the same VPC can reach the database port; single-AZ; backups in the same account |
| T18 | Loss of Android signing key | Availability | Backed up outside GitHub | If lost, every citizen must uninstall before updating |
| T19 | Personal data in logs | Information disclosure | No passwords, tokens, codes, addresses or query strings logged (`production.test.js`); database errors are logged without the values of the statement (`errorHandler.test.js`) | Paths contain issue ids; logs kept 30 days |
| T20 | Repudiation of staff actions | Repudiation | Every status change and note recorded in `issue_updates` with author; account management, triage, reviews, deletions and exports in `audit_log`, in the same transaction | Someone with direct database access can edit both |
| T21 | Formulas in a citizen's text run in a staff member's spreadsheet | Tampering / Elevation | The CSV export puts an apostrophe before such text (`csv.test.js`) | — |
| T22 | Someone else opens a "my data" link | Information disclosure | 192-bit random code, works once, 2 minutes, stored hashed | The link is in the phone's browser history, but no longer works |
| T23 | Someone with an unlocked phone deletes the account | Denial of service | Password asked again; staff accounts refused | Accounts without a password confirm by typing DELETE |
| T24 | Fake accounts inflate "I see this too" | Tampering | One per account, not on one's own report; the number never changes status or priority by itself | Many accounts can still push a report up the *Most supported* list |
| T25 | A repair is reported as holding, or as failed, without anyone looking | Tampering | Photo required; position stored with its distance; visitor's name and time recorded; the finding is public, so residents can contradict it | The photo may be of another place; compare it with the earlier ones |
| T26 | A notice accuses the wrong contractor | Tampering | Names are visible to staff only; the draft contains only what is on record and must be sent by a person; changes of the responsible party are in the activity log | Depends on what staff enter |
| T27 | A trial is steered towards a good result | Tampering | Both lists are sealed when it starts (SHA-256 with a secret number, shown from the first day); pass marks fixed in the code; details of its places closed until the end; the visitor and the log are not told which list a place is from; a second engineer repeats visits | Someone with direct database access can read the lists early. The seal shows a later change, not a leak |
| T28 | A photo or file attacks the helper service | Tampering / DoS | Only photos the API has already written again; key required; internal network, no published port; read-only container without privileges, 1.5 GB limit; models fixed by SHA-256 | A flaw in OpenCV; it holds no data and no other secret |
| T29 | A city file is wrong or hostile | Tampering / DoS | Admins only; 400 MB, cell and row limits; dates, places and numbers checked; everything bound as parameters; formulas made harmless on export | A plausible but false row is believed |
| T30 | A prediction treats areas unfairly | Tampering | It never sees names, wards or contractors; one closure in ten is checked at random; reasons shown; staff decide | Areas that complain less are predicted less |
| T31 | Another site shows the portal in a hidden frame and collects a staff member's clicks | Tampering | `X-Frame-Options` from Caddy, Vercel and CloudFront | A host of your own in front of the portal must send it too |

## Prioritised improvements

1. **Enable branch protection on `main`** (T16) — configuration only.
2. **HttpOnly cookie sessions for the portal** (T2), with CSRF protection.
3. **Shared rate-limit store and a WAF** (AWS WAF on the API endpoint) before heavy public use (T1, T5, T11).
4. **Pin GitHub Actions to commit SHAs** (T15).
