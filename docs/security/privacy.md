# Privacy and personal data

What personal data CivicFix collects, why, who can see it, where it goes, and how long it is kept. Operators deploying CivicFix are the data controller and must publish a privacy notice for citizens that matches their deployment; this page is the technical basis for it. It is not legal advice — check obligations under applicable law, such as India's Digital Personal Data Protection Act, 2023.

## Data inventory

| Data | Source | Purpose | Stored in | Visible to |
|---|---|---|---|---|
| Name | Sign-up, Google profile | Identify reporter to staff; greet user | `users.name` | Staff, admins; the user |
| Email | Sign-up, Google | Sign-in, password reset | `users.email` | Staff, admins; the user |
| Phone number | Phone sign-in | Sign-in | `users.phone` | Admins (account list); the user |
| Password | Sign-up | Sign-in | `users.password` (bcrypt hash only) | Nobody |
| Google account ID | Google sign-in | Link account | `users.google_id` | Nobody (internal) |
| Report text, category | Citizen | The report | `issues` | **Public** |
| Report location (coordinates, address) | Device GPS | Locate the problem | `issues.latitude/longitude/address` | **Public** |
| Photo, without its EXIF metadata | Camera / gallery | Evidence | `photos.data` | **Public** (anyone with the URL; listed with public issues) |
| Reports a person supports ("I see this too") | Citizen | Show how many people are affected; notify them | `issue_supports` | Only the **number** is public; the person sees their own |
| Answer to "Is it really fixed?" | Citizen | Decide where to look again | `repair_answers` | Staff see only the numbers; the person sees their own |
| Complaints from the city's files: number, place, dates, closing note | The city | Find repairs to check | `city_records` | Staff, admins. **Names, phone numbers and other columns of the files are not stored**, and phone numbers in notes are removed |
| A resident's answer to the city's helpline (yes or no, day) | The city | Decide where to look again | `city_records.resident_*` | Staff, admins. CivicFix never learns who answered |
| Contractor or agency responsible for a repair | Staff | Ask the right party to act | `issues.responsible_*`, `repair_checks` | Staff, admins |
| Notifications | Generated | Tell people what changed | `notifications` | The person |
| Who did what in the portal | Staff actions | Accountability | `audit_log` (staff name, action, issue title) | Admins |
| Photo capture time and distance from the reported spot | Photo metadata | Evidence | `issues.evidence` | Staff, admin |
| Who reported an issue | Session | Follow-up, accountability | `issues.user_id` | Staff, admins; the reporter |
| Staff notes, status changes, findings of repair checks | Staff | Public accountability | `issue_updates` | **Public** (staff names shown; citizen names hidden) |
| Device / sign-in info: IP, user agent, times | Requests | Security (sessions, investigation) | `sessions` | Operators; the person, in their data file |
| Email/SMS codes | Generated | Verification | `otp_codes` (hashes only) | Nobody |

CivicFix does not use analytics, advertising or tracking SDKs, and does not sell or share data beyond the processors below.

## Public by design

Issue reports are public: anyone can list issues and see their description, category, location, photos and timeline. Citizens' **identities** are not public (reporter name/email and citizen timeline-author names are only returned to staff and admins). The app should make clear that a report and its photo are public before submission.

**Photos are published without their metadata.** GPS position, capture time, phone model, serial numbers and owner name do not survive: after the [evidence checks](../architecture/evidence-validation.md#6-metadata-is-removed-before-the-photo-is-stored) the photo is written again as a new, smaller picture, and only that is stored. **Faces and number plates are hidden** before a photo is stored, when the [helper service](../../apps/ai/README.md) runs. If it is away, the photo is stored and looked at as soon as it is back; photos from before are done too, newest first. It can miss small, turned or half-covered ones ([measured](../architecture/city-records.md#photos)), so staff should delete a photo that still shows somebody. Backups made before then contain the originals.

Photos stored by versions before this still have their metadata until you run `npm run clean-photos -- --apply` once ([scripts](../reference/scripts.md)). Database backups made before then still contain the originals.

## Third parties (processors)

| Service | Receives | When |
|---|---|---|
| AWS (RDS, ECS, S3, CloudWatch) | All stored data and logs | Hosting on AWS; region set by `AWS_REGION` (default Mumbai, `ap-south-1`) |
| Amazon SES | Email address, reset code | "Forgot password" |
| Amazon SNS and mobile carriers | Phone number, sign-in code | Phone sign-in |
| Google | That the user signs in to CivicFix (OAuth) | Google sign-in |
| A weather service (`RAIN_URL`) | The middle of the city, once a day | Only if configured |
| OpenStreetMap Nominatim | Report coordinates (no user identity) | Each new report, unless `GEOCODING_ENABLED=false` |
| Render / Vercel | All stored data / static portal | Only on the trial hosting option |
| GitHub | Source code, CI logs, APK releases (no user data) | Always |

## Retention

| Data | Default retention | How to change |
|---|---|---|
| Issues, photos, timeline | Until an admin deletes the issue | Define a policy (e.g. delete resolved issues after N years) and run it as a scheduled job |
| Accounts | Until the person deletes theirs, or an operator does | See "Requests from individuals" |
| Sessions | Active up to 30 days after last use; rows deleted 30 days after they end | `apps/api/src/services/maintenance.js` |
| One-time codes | Valid 2–15 minutes; rows deleted a day later | Same file |
| Notifications | 90 days | Same file |
| City records, visits, trials | For good | Agree on a policy with the city; hand everything over with `deploy/hand-over-data.sh` before deleting |
| Audit log | For good; names only staff, never the citizen who deleted an account | Define a policy and delete old rows with a scheduled job |
| API logs (CloudWatch) | 30 days. One line per request without address, query or user | `RetentionInDays` in `infra/aws/base.yml`; `LOG_REQUESTS=false` turns request lines off |
| Database backups | 7 days (+ final snapshot on stack deletion) | `DB_BACKUP_DAYS`; delete old snapshots in RDS |

## Requests from individuals

Citizens can do the first two themselves in the app, under **Profile**:

| Request | How |
|---|---|
| Access: "what do you have about me?" | App → Profile → **Download my data**: a JSON file with everything linked to the account |
| Deletion of an account | App → Profile → **Delete my account**. Sign-ins, notifications, supports and codes go with it. Reports stay without a name, because the city works on them; the person can choose to delete those nobody has started on or supported |
| Deletion for someone who can't use the app | `DELETE FROM users WHERE id = …` after checking who is asking. Delete their issues first (admin portal) if the reports should go too |
| Staff accounts | An admin changes the role to `citizen` first; then as above |
| Correction | Update the `users` row |
| Deletion of a report | Admin portal → issue → Delete (removes timeline and photos) |

Backups still contain deleted data until they expire (7 days by default).

## Engineering rules

- Collect only what a feature needs; document any new personal field in this inventory before merging.
- Never log passwords, tokens, codes, full request bodies or `Authorization` headers.
- Personal data must not appear in test fixtures, screenshots in issues, or CI artifacts; use `example.com` addresses and the `+9199999…` test number.
- New third-party services must be added to the processors table.
