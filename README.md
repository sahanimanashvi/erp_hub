# Skolar ERP (ERP_SMS)

The school ERP: admissions, classes, staff, attendance, timetable, fees, LMS,
communication, analytics and the AI features, for many schools on one platform.
Python/FastAPI on the back, one Next.js app on the front.

- **Multi-tenancy:** shared PostgreSQL schema with Row-Level Security on
  `school_id`; the services connect as the app role `skolar_app`.
- **Auth:** one identity, many memberships (different roles in different schools);
  JWT access + refresh, OTP, Google/Microsoft OAuth, RBAC by role + permissions.
- Architecture decisions: [ADR-0001](../docs/architecture/ADR-0001-foundation-decisions.md)
  (decisions 2 and 3 are superseded by the single process and single web app below).

## Layout

```
ERP_SMS/
├── backend/
│   ├── server.py          # loads every service and serves them all on :8000
│   ├── gateway/           # only settings that server.py reads
│   ├── auth-service/      # identity, JWT, OTP, OAuth
│   ├── tenancy-service/   # schools, memberships, context switch
│   ├── erp-service/       # years, classes, staff, students, guardians, timetable
│   ├── lms-service/       # courses, assignments, exams, results
│   ├── ai-service/        # AI tutor, reports, assistant, teacher AI tools
│   ├── tutor-service/     # home-tutor marketplace
│   ├── comm-service/      # announcements, messages, notifications
│   ├── payment-service/   # fees, invoices, payments
│   ├── analytics-service/ # cross-domain insights (no database of its own)
│   ├── content-service/   # LMS-Content bank (its own database)
│   ├── tablet-service/    # Skolar Bot tablets: QR enrolment, health, app list
│   └── control-plane/     # central server: school servers, sign-in routing, AI gateway
├── libs/py-common/        # skolar_common: config, db, RLS, security, rbac, logging
├── packages/              # @skolar/ui, @skolar/api, @skolar/classroom, @skolar/config
├── frontend/
│   ├── website/           # the site and every portal (:3000)
│   └── school-site/       # schools' public sites (:3006)
├── scripts/               # seeds (scripts/seed/), qa scripts, one-off repairs
├── tests/portals/         # live UI/API tests against running portals
├── docs/                  # ERP runbooks: live classroom, multi-server, DFD
└── mobile/                # older Expo app, unmaintained (the app is /mobile/skolar_app)
```

Each service is a FastAPI package named `app` with its own `alembic/`.

## How it runs

- **One backend process.** `backend/server.py` imports every service in isolation
  and serves their `/api/*` and `/internal/*` routes on **:8000**.
- **One web app.** `frontend/website` serves the marketing site and each portal by
  path: `/student`, `/staff` (teacher), `/parent`, `/app` (principal),
  `/super-admin`. Pages live in `app/(student)/student/…`, `app/(staff)/staff/…`,
  `app/(parent)/parent/…`, `app/(principal)/app/…`,
  `app/(super-admin)/super-admin/…`; portal code in
  `portals/<student|staff|parent|principal|super-admin>/`, imported as `@<name>/`.
  Portal code takes `Link` and `next/navigation` from `@<name>/link` and
  `@<name>/navigation`, which add the portal's path.

## Run locally

Needs Docker, Python 3.13, Node 24 (pnpm 9.12 is fetched if missing). From the
repo root; on Windows, in Git Bash:

```bash
bash scripts/local.sh setup      # once: local settings, .venv, node packages
bash scripts/local.sh up         # Postgres, Redis, MQTT in Docker (scripts/local/compose.yaml)
bash scripts/local.sh migrate    # every service's tables
bash scripts/local.sh seed       # a made-up school, Green Valley, with test logins
bash scripts/local.sh backend    # API on http://127.0.0.1:8000 (one terminal)
bash scripts/local.sh web        # website on http://localhost:3000 (another terminal)
```

`bash scripts/local.sh` alone lists every command (`web-dev` for hot reload,
`status`, `down`, ...). `setup` writes `scripts/local/.env` and `backend/.env`
(git-ignored) with new random local passwords and secrets; other ports go to
setup, e.g. `BACKEND_PORT=8010 WEB_PORT=3001 bash scripts/local.sh setup`.

Each school has its own address, and browsers send every `*.localhost` name to
your machine:

| Address | Sign in as (password `skolar123`, local only) |
|---|---|
| `http://green-valley.localhost:3000/login` | `principal@greenvalley.edu`, `teacher@demo.skolarbot.com`, `parent@demo.skolarbot.com`, `student@demo.skolarbot.com` |
| `http://superadmin.localhost:3000/login` | `superadmin@skolarbot.com` (asks you to set up an authenticator app) |

Mail is off unless you put Microsoft Graph settings (`GRAPH_*`) in a `.env` at the
repo root; with them, local runs send real e-mail. Never point a local backend at
the production database.

## Tests

```bash
bash scripts/ci/test-backend.sh               # every backend suite, as CI runs them
bash scripts/ci/test-backend.sh erp-service   # one service
pnpm --dir frontend/website exec tsc --noEmit # the website's type check
```

`tests/portals/` holds live tests against running portals (see its README).

## CI/CD

`.github/workflows/ci.yml` checks every push (Ruff, the backend suites, the
website's type check, a secret scan). Every push to `main` that passes is
deployed to production automatically, so work on a branch and merge a pull
request. How production runs: `deploy/README.md`.

## Docs

- `deploy/README.md`: production on one server (Docker), backups, updates.
- `docs/`: school subdomains, live classroom, multi-server, smart-board API, data-flow diagram.
