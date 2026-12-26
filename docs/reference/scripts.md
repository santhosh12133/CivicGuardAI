# Scripts reference

## Repository root

Convenience wrappers; each app keeps its own `package.json` and lock file.

| Command | Does |
|---|---|
| `npm run install:all` | `npm ci` in `apps/api/`, `apps/admin/` and `apps/mobile/` |
| `npm run dev:api` | API with auto-reload on <http://localhost:5000> |
| `npm run dev:admin` | Admin portal on <http://localhost:5173> |
| `npm run dev:mobile` | Expo dev server for the Android app |
| `npm test` | Backend unit + integration tests (needs `TEST_DATABASE_URL`) |
| `npm run test:unit` | Backend unit tests only (no database) |
| `npm run lint` | ESLint on the admin portal |
| `npm run build:admin` | Production build of the admin portal (needs `VITE_API_URL`) |
| `npm run e2e:admin` | Playwright suite (needs a running API and built portal, see [Testing](../testing/strategy.md#running-end-to-end-tests-locally)) |

## API (`apps/api/`)

| Command | Does |
|---|---|
| `npm start` | Start the API (`node server.js`) |
| `npm run dev` | Start with `nodemon` (restarts on file changes) |
| `npm test` | Unit + integration tests |
| `npm run test:unit` / `test:integration` | One suite |
| `npm run format` | Prettier on `src/` and `server.js` |
| `npm run create-staff -- --email <e> --name "<n>" --role staff\|admin` | Create a staff/admin account, or reset its password and role if the email exists. Prints a generated password once (or uses `STAFF_PASSWORD`). On AWS use the **AWS admin task** workflow instead |
| `npm run view-users` | List accounts (id, name, email, role, dates) |
| `npm run prune-uploads` | List photos nothing references (dry run) |
| `npm run prune-uploads -- --delete` | Delete them. Files changed in the last hour are skipped, so it is safe while the API runs |
| `npm run clean-photos` | Count stored photos that still have metadata (dry run). Needed once, after upgrading from a version that published photos with it |
| `npm run clean-photos -- --apply` | Remove it, after recording what it showed in `issues.evidence`. Their size and format stay as they are. Back up the database first. With Docker Compose: `docker compose exec civicfix-api node scripts/clean-photo-metadata.js --apply` |
| `npm run hand-over-data -- <empty folder>` | Write all records as CSV, JPEG and text ([what is in it](../operations/backup-and-recovery.md#handing-over-the-records)) |
| `npm run demo-data` | Say whether invented reports are there (dry run) |
| `npm run demo-data -- --apply` / `-- --remove` | Fill CivicFix with invented reports to [show it](../product/demo.md), or take them out. Real reports are not touched. With Docker Compose: `docker compose exec civicfix-api node scripts/demo-data.js --apply` |
| `npm run demo-files -- <folder>` | Invented city files to [show CivicFix](../product/demo.md) with |
| `npm run check:connection [-- <API URL>]` | Call `/health` and an API route on a running server and print what it finds (default `http://localhost:5000`) |
| `npm run check:geocoding` | Try reverse geocoding a few coordinates and show cache behaviour |

All database scripts use the same settings as the API (`DATABASE_URL` or `DB_*`, `DATABASE_SSL`). To run one against a hosted database from your computer, prefix the command, e.g.

```bash
DATABASE_URL="<external URL>" DATABASE_SSL=true npm run view-users
```

## Own server (`deploy/`)

| Command | Does |
|---|---|
| `sudo bash deploy/setup-server.sh` | Install or update ([Oracle Cloud](../deployment/oracle-cloud.md)); `--helper on\|off` for the helper service |
| `sudo deploy/backup.sh` | Back up now |
| `sudo deploy/restore-test.sh [dump]` | Restore a backup into a temporary copy and check it |
| `sudo deploy/hand-over-data.sh [folder]` | Pack all records in open formats |

## Admin portal (`apps/admin/`)

| Command | Does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the built `dist/` locally |
| `npm run lint` | ESLint |

## Android app (`apps/mobile/`)

| Command | Does |
|---|---|
| `npm start` | Expo dev server (scan the QR code with Expo Go, or press `a` for an emulator) |
| `npm run android` | Start and open on a connected device/emulator |
| `npx expo config --type public` | Print the resolved app configuration (what CI validates) |

Release APKs are built by the **Android APK** workflow, not locally; see [Android app releases](../deployment/android-app.md).
