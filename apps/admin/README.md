# CivicFix admin portal

React 19 + Vite + MUI web app (charts: MUI X Charts; map: Leaflet with OpenStreetMap tiles, no API key) for municipal staff and administrators: triage reports, update status and category, post notes and resolution photos, see statistics, and manage staff accounts.

## Quick start

```bash
cp .env.example .env        # VITE_API_URL=http://localhost:5000/api
npm ci
npm run dev                 # http://localhost:5173
```

Sign in with a staff or admin account (`npm run create-staff` in `apps/api/`). Citizen accounts are refused.

## Commands

| Command | Does |
|---|---|
| `npm run dev` | Development server with hot reload |
| `npm run build` | Production build into `dist/` (requires `VITE_API_URL` ending in `/api`) |
| `npm run preview` | Serve `dist/` locally |
| `npm run lint` | ESLint |

## Layout

```text
src/
├── api/api.js        axios client: token storage, silent refresh, sign-out on expiry
├── pages/            Login, Overview (stats + charts), Dashboard (issue list), MapView, RepairChecks, IssueDetails, Staff, Activity
├── components/       Sidebar, Topbar, NotificationBell, ErrorBoundary, IssueMap (Leaflet + OpenStreetMap)
├── theme/            Brand theme, light/dark mode
├── categories.js     category labels
├── repairs.js        words for repair checks
└── App.jsx           routes and the protected layout
```

| Route | Page | Access |
|---|---|---|
| `/login` | Sign in, forgot password, Google | Public |
| `/` | Overview: counts, trend charts, workload | Staff, admin |
| `/issues` | Issue list with filters (status, category, assignee, priority, overdue), search, sorting and CSV export; filters and search are kept in the address | Staff, admin |
| `/checks` | Repair checks: visits due, upcoming and done | Staff, admin |
| `/map` | All issues on a map | Staff, admin |
| `/issue/:id` | Issue detail and updates | Staff, admin |
| `/staff` | Staff management | Admin |
| `/activity` | Activity log | Admin |

## Deployment

A static site: on AWS it is built and uploaded to S3 + CloudFront by the deploy workflow; on Vercel set the root directory to `apps/admin` and `VITE_API_URL`. See [Deployment](../../docs/deployment/README.md). The portal's origin must be in the API's `CORS_ORIGINS`. The build adds a Content-Security-Policy that only allows the API address in `VITE_API_URL`, so rebuild when that changes.

End-to-end tests: [`e2e/admin`](../../e2e/README.md).
