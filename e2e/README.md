# End-to-end tests

Tests that drive the real admin portal and Android app against a real API and PostgreSQL database. They run on every pull request in [`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml).

| Suite | Tool | Location | Covers |
|---|---|---|---|
| Admin portal | [Playwright](https://playwright.dev) (Chromium) | [`e2e/admin/`](admin) | Sign-in rules, statistics, issue list and filters, issue updates and resolution photos, search, sorting, paging and CSV export, notifications, activity log, staff management, forgot password, session renewal and sign-out, lockout |
| Android app | [Maestro](https://maestro.mobile.dev) on an API 34 emulator | [`e2e/mobile/`](mobile) | Sign-up and browsing, My Reports and timeline, reporting with a real photo, password change, server address, phone sign-in, supports and notifications, nearby reports, account deletion |

Test data is created through the public API by [`apps/api/test/e2e/seed.js`](../apps/api/test/e2e/seed.js): two citizens (Asha, Ravi), three issues in different categories (one with a real camera-stamped photo) and a staff note. It writes the accounts to a JSON file the suites read (`SEED_FILE`).

Running locally and adding tests: [Testing → End-to-end tests](../docs/testing/strategy.md#end-to-end-tests).

## Conventions

- Select elements by role and accessible name (Playwright) or `testID` (Maestro), not by layout.
- Each Playwright test may depend on earlier ones in the file (they run in order, sharing one seeded database); keep that order meaningful.
- Maestro flows run in file-name order (`01-…`, `02-…`); shared steps live in files starting with `_`.
- Never use real personal data; use `example.com` addresses and the `+91 99999 0000x` test numbers.
