#!/usr/bin/env bash
#
# Seed the demo school into a database, in dependency order:
#   1. login accounts  — the school and every portal's demo sign-in   [seed_login_accounts.py]
#                        (never resets or promotes a platform admin; see its docstring)
#   2. demo school     — Green Valley's current session: classes,
#                        roster, staff, timetable, demo logins          [demo_school.py]
#   3. history         — everything dated, 2024-25 to today: student
#                        histories and families, attendance, exams,
#                        fees, payroll, leave, admissions, transport,
#                        library, notices, website ...                  [history/]
#   4. student profiles— backfill the analytics feature store          [../backfill_student_profiles.py]
#
# All are idempotent and deterministic: re-running updates in place. The only
# rows ever removed are ones these seeds can prove they made themselves.
# A full run writes several hundred thousand rows; allow a few minutes.
#
# The database is named explicitly, never guessed from a .env: ERP_SMS/.env is
# the production server's file, and seeding production by accident writes a
# demo school into it. Connect as the database superuser (POSTGRES_USER), not
# the app role, which row-level security holds back.
#
#   DATABASE_URL=postgresql://skolar:<password>@127.0.0.1:5535/skolar bash ERP_SMS/scripts/seed/seed_all.sh
#
# deploy.sh runs step 1 alone on every deploy (SKIP_SEED=1 to skip).
set -euo pipefail

SEED_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ERP_ROOT="$(cd "$SEED_DIR/../.." && pwd)"
# PYTHON: an interpreter that already has the backend's packages (the server's
# backend image, deploy/README.md), instead of the local venv.
PY="${PYTHON:-$ERP_ROOT/.venv/bin/python}"
[ -n "${PYTHON:-}" ] || [ -x "$PY" ] || PY="$ERP_ROOT/.venv/Scripts/python.exe"      # Windows venv
[ -n "${PYTHON:-}" ] || [ -x "$PY" ] || { echo "✗ no Python venv at ERP_SMS/.venv — run: bash scripts/local.sh setup" >&2; exit 1; }

: "${DATABASE_URL:?set DATABASE_URL to the database superuser URL, see the top of this script}"
SYNC_URL="${DATABASE_URL/+asyncpg/}"
# The analytics backfill builds a SQLAlchemy engine; the +asyncpg form makes it
# pick psycopg 3, which analytics-service already depends on.
ASYNC_URL="${SYNC_URL/postgresql:/postgresql+asyncpg:}"
export PYTHONPATH="$ERP_ROOT/libs/py-common${PYTHONPATH:+:$PYTHONPATH}"

echo "→ seeding ${SYNC_URL##*@}"
echo "▶ 1/4 login accounts";   DATABASE_URL="$SYNC_URL"  "$PY" "$SEED_DIR/seed_login_accounts.py"
echo "▶ 2/4 demo school";      DATABASE_URL="$SYNC_URL"  "$PY" "$SEED_DIR/demo_school.py"
echo "▶ 3/4 history";          DATABASE_URL="$SYNC_URL"  "$PY" "$SEED_DIR/history"
# The backfill loads analytics-service settings, which insist on a JWT secret it never uses.
echo "▶ 4/4 student profiles"; DATABASE_URL="$ASYNC_URL" JWT_SECRET_KEY="${JWT_SECRET_KEY:-seed-backfill-does-not-sign-anything-0123}" \
  "$PY" "$ERP_ROOT/scripts/backfill_student_profiles.py"
echo "✓ demo school seeded"
