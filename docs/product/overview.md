# Product overview

**CivicFix** lets citizens report problems in public infrastructure — potholes, broken streetlights, garbage, drainage — with a photo taken on the spot, and lets municipal staff triage, fix and close those reports in the open.

## Problem

Complaints by phone or paper are hard to verify, easy to lose, and give citizens no visibility into what happens next. Staff cannot tell an old photo from a new one, or whether a report repeats an existing one. And "closed" does not say whether the repair lasted, or who should repair it again.

## Solution

| For | CivicFix provides |
|---|---|
| Citizens | A simple Android app: take a photo, pick a category, submit; follow the report's progress and see the resolution photo |
| Staff | One queue of verified, located reports with filters, a review flag for doubtful evidence, and a public timeline to record progress |
| City engineers | Every repair looked at again after 30 and 90 days, reopened if the damage is back, with the contractor or agency that must act and a draft notice |
| City offices | The city's own closed complaints read from a file: which closing notes do not say that the work was done, which repairs are likely to come back, and who has to act |
| Administrators | Statistics on volumes, backlog and resolution time; control over who has staff access |
| The public | Transparency: every report, status change and staff note is visible |

What makes reports trustworthy: the server checks every photo's embedded date (taken within 24 hours) and GPS position (within 200 m of the reporter), and flags likely duplicates. See [Evidence validation](../architecture/evidence-validation.md).

## Users and roles

| Role | Uses | Can |
|---|---|---|
| Citizen | Android app | Sign up (email, phone or Google); report issues; browse and search all issues; say "I see this too"; follow own and supported reports; download own data; delete the account |
| Staff | Admin portal | Everything above, plus see who reported; assign, prioritise and set due dates; change status and category; add notes and resolution photos; view statistics and the map; export the list |
| Admin | Admin portal | Everything staff can, plus delete issues; add staff; change roles; reset passwords; read the activity log |

## Features

### Android app (citizens)

| Screen | Features |
|---|---|
| Sign in | Email + password; phone number + SMS code; Google; forgot password; change server address |
| Sign up | Name, email, password |
| Home | All issues, loaded page by page; search; filter by status (with counts) and category; sort by newest, oldest or most supported |
| Report | Camera or gallery photo; title, description, category; current location (with map when a Maps key is configured); unresolved reports close by are shown first ("Is it one of these?"); clear messages when evidence is rejected; sending again after a lost connection never makes a second report |
| My Reports | The citizen's own reports with a "Your report" badge |
| Issue detail | Photos: before, and after the repair, status, address, timeline of status changes and staff notes; **I see this too** with the number of supporters; after a repair, **Is it really fixed?** |
| Notifications | A bell with the number of unread; what changed on reports the person sent or supports. Shown in the app, not pushed to the phone |
| Profile | Account details; change or set a password; sign out; sign out everywhere; download my data; delete my account |

### Admin portal (staff and admins)

| Page | Features |
|---|---|
| Sign in | Email + password; Google (existing staff only); forgot password |
| Overview | A sentence and five figures on what needs attention: overdue, unassigned, needs review, repair checks due and assigned to me (each opens the filtered list); the five most urgent issues with the reasons; a map of the unresolved ones; all issues by status, priority and category; workload per person. For the last 7 days, 4 or 12 weeks: reported and resolved, time to resolve, whether repairs held, and whose |
| Issues | Table with status, category, priority, assignee, due date, reporter; filters for status, category, assignee (me / unassigned / person), priority, overdue and needs review; search; sorting; filters and search are kept in the address, so a view can be shared; CSV export; overdue rows highlighted |
| Repair checks | Visits that are due, upcoming and done, with the reason, earlier reports at the spot and who is responsible; record a visit from a phone with camera and position |
| City records | Closed complaints worth a look, with the reason and the words that decided; a draft in English and Kannada to approve or reject; visits; passing on to another agency; wards to inspect first; contractors; files; rules, rain, prediction and backup tests |
| Ward trials | Two sealed lists, visits, a second engineer, a daily log, and a report to sign |
| Map | All issues on OpenStreetMap, coloured by status (urgent ringed in red), filtered by status and category; each dot opens its issue |
| Issue detail | Progress: next state, message to the resident, category and photo of the repair in one save; photo, location map, reporter, timeline; evidence (what the photo proved, why it needs review, possible duplicates) with "Mark as reviewed"; assign (or "Assign to me"), priority and due date (internal); the repair's visits, earlier repairs at the spot, the responsible party and a draft notice or work order; delete (admin) |
| Everywhere | Light and dark mode (remembered per browser); works on tablets and phones; a bell with issues newly assigned to you |
| Staff (admin) | List staff and admins; add with a one-time password; change role; reset password |
| Activity (admin) | Who changed roles, priorities, assignees and due dates, reviewed evidence, deleted issues or exported the list |

## Core journey

```mermaid
journey
  title A pothole, from report to repair
  section Citizen
    Takes a photo at the spot: 5: Citizen
    Picks the Pothole category and submits: 5: Citizen
  section API
    Checks photo date, GPS, duplicates: 4: API
  section Staff
    Sets In Progress and notes the crew date: 4: Staff
    Uploads a photo of the repair, sets Resolved: 5: Staff
  section Citizen
    Sees the note and the repair photo in My Reports: 5: Citizen
```

## Issue lifecycle

`Open` (new report) → `In Progress` (being handled) → `Resolved` (fixed, ideally with a resolution photo). Staff can move an issue between any of these, for example reopening it. Every change appears in the issue's public timeline. A resolved issue is [visited again](../architecture/repair-checks.md) and opens by itself if the damage is back.

## Scope

In scope today:

- Android app (APK distributed through GitHub Releases); the code is Expo/React Native, so an iOS build is possible but not set up or tested.
- One municipality per deployment; English interface. Drafts of letters also in Kannada.
- Categories are fixed in code ([data model](../architecture/data-model.md#issues)).

Not in scope yet (candidates for the roadmap):

- Push or email notifications (the app shows changes when it is opened)
- Live connections to city systems; their files are read instead
- Departments and SLAs per category (issues can be assigned to people, with due dates)
- The app and the portal in other languages
- Public web page for citizens without the app

## Non-functional goals

| Quality | Goal |
|---|---|
| Trust | Evidence checked server-side; every staff action recorded |
| Privacy | Reporter identity visible only to staff; minimal personal data ([Privacy](../security/privacy.md)) |
| Availability | 99.5 % monthly for the API on AWS ([Monitoring](../operations/monitoring.md#service-objectives)) |
| Usability | Reporting takes under a minute; rejection messages say how to fix the problem |
| Cost | Runs on a single small database and 1–2 small containers (~USD 50–70/month on AWS) |
| Operability | Deploys, staff management and maintenance from GitHub Actions; no servers to patch |
