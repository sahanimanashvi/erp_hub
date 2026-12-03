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

From the repo root:

```bash
bash scripts/local.sh setup    # once: venvs + node packages
bash scripts/local.sh start    # website http://localhost:3000, backend :8000
```

The backend uses the database its `.env` names: if that is production, local runs
change production data.

## Tests

```bash
cd backend/<service> && pytest       # each service's suite
cd libs/py-common && pytest          # the shared library
```

`tests/portals/` holds live tests against running portals (see its README).

## Docs

- Repo-root `CLAUDE.md`: ports, running, deploying, rules.
- `../docs/` (index in `../docs/README.md`); deploying in `../docs/DEPLOYMENT.md`
  (a push to `main` runs `.github/workflows/deploy.yml` → `scripts/deploy.sh`).
- `docs/` here: live classroom, multi-server, smart-board API, data-flow diagram.
