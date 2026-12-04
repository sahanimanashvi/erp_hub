#!/usr/bin/env bash
# Skolar ERP on your own machine: Postgres, Redis and MQTT in Docker
# (scripts/local/compose.yaml), the backend and the website run natively.
# From the repository root; on Windows, in Git Bash.
#
#   bash scripts/local.sh setup      once: local settings, Python venv, node packages
#   bash scripts/local.sh up         start Postgres, Redis and MQTT (data is kept between runs)
#   bash scripts/local.sh migrate    create or update every service's tables
#   bash scripts/local.sh seed       fill a made-up school, Green Valley (logins in the README)
#   bash scripts/local.sh backend    the API, http://127.0.0.1:$BACKEND_PORT (stays in the foreground)
#   bash scripts/local.sh web        the website and portals, http://localhost:$WEB_PORT: a
#                                    production build (made on first run; --rebuild after changes)
#   bash scripts/local.sh web-dev    the same with hot reload (`next dev`: each page compiles on
#                                    its first visit, so pages are slower)
#   bash scripts/local.sh consumer   the analytics event consumer (optional)
#   bash scripts/local.sh status     what is running
#   bash scripts/local.sh down       stop the Docker services (data kept)
#
# Settings: scripts/local/.env (ports, local passwords) and backend/.env, both
# written by `setup` with fresh random secrets, both git-ignored. To use other
# ports, give them to setup, e.g. `BACKEND_PORT=8010 WEB_PORT=3001 bash scripts/local.sh setup`.
# Nothing here reaches production: every address is 127.0.0.1 / localhost.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL="$ROOT/scripts/local"
STACK_ENV="$LOCAL/.env"
BACKEND_ENV="$ROOT/backend/.env"

say() { printf '\033[1m▶ %s\033[0m\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }
rand() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

# Dependency order: users (auth) and schools (tenancy) are referenced by the
# rest. The same list as production (deploy/backend/migrate.sh).
SERVICES=(auth-service tenancy-service erp-service lms-service ai-service tutor-service
          comm-service payment-service analytics-service tablet-service control-plane)

load_stack_env() {
  [ -f "$STACK_ENV" ] || die "no $STACK_ENV: run  bash scripts/local.sh setup  first"
  set -a; . "$STACK_ENV"; set +a
  : "${PG_PORT:=5535}" "${REDIS_PORT:=6390}" "${MQTT_PORT:=1885}" "${BACKEND_PORT:=8000}" "${WEB_PORT:=3000}"
}
load_backend_env() {
  [ -f "$BACKEND_ENV" ] || die "no $BACKEND_ENV: run  bash scripts/local.sh setup  first"
  set -a; . "$BACKEND_ENV"; set +a
}
venv_python() {
  if [ -x "$ROOT/.venv/Scripts/python.exe" ]; then echo "$ROOT/.venv/Scripts/python.exe"
  elif [ -x "$ROOT/.venv/bin/python" ]; then echo "$ROOT/.venv/bin/python"
  else die "no Python venv at .venv: run  bash scripts/local.sh setup  first"; fi
}
compose() { docker compose --project-directory "$LOCAL" -f "$LOCAL/compose.yaml" "$@"; }
pnpm_cmd() { if command -v pnpm >/dev/null 2>&1; then pnpm "$@"; else npx --yes pnpm@9.12.0 "$@"; fi; }
superuser_url() { echo "postgresql${1:-}://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:${PG_PORT}/${POSTGRES_DB}"; }

setup() {
  command -v docker >/dev/null || die "Docker is needed (Docker Desktop on Windows/macOS)"
  command -v node >/dev/null || die "Node.js 24 is needed"

  if [ -f "$STACK_ENV" ]; then
    say "keeping $STACK_ENV"
  else
    say "writing $STACK_ENV (new local passwords)"
    cat > "$STACK_ENV" <<EOF
# Local development only (git-ignored). Made by: bash scripts/local.sh setup
LOCAL_STACK_NAME=${LOCAL_STACK_NAME:-skolar-local}
POSTGRES_USER=skolar
POSTGRES_DB=skolar
POSTGRES_PASSWORD=$(rand)
POSTGRES_APP_PASSWORD=$(rand)
REDIS_PASSWORD=$(rand)
PG_PORT=${PG_PORT:-5535}
REDIS_PORT=${REDIS_PORT:-6390}
MQTT_PORT=${MQTT_PORT:-1885}
BACKEND_PORT=${BACKEND_PORT:-8000}
WEB_PORT=${WEB_PORT:-3000}
EOF
  fi
  load_stack_env

  if [ -f "$BACKEND_ENV" ]; then
    say "keeping $BACKEND_ENV"
  else
    say "writing $BACKEND_ENV"
    local api="http://127.0.0.1:$BACKEND_PORT"
    cat > "$BACKEND_ENV" <<EOF
# Local development only (git-ignored). Made by: bash scripts/local.sh setup
ENVIRONMENT=development
LOG_LEVEL=INFO
# The app's own role, not the superuser, so row-level security applies.
DATABASE_URL=postgresql+asyncpg://skolar_app:${POSTGRES_APP_PASSWORD}@127.0.0.1:${PG_PORT}/${POSTGRES_DB}
REDIS_URL=redis://:${REDIS_PASSWORD}@127.0.0.1:${REDIS_PORT}/0
JWT_SECRET_KEY=$(rand)
JWT_ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=15
REFRESH_TOKEN_EXPIRE_DAYS=7
INTERNAL_SERVICE_TOKEN=$(rand)
# backend/server.py serves every service in one process, on one port.
SELF_API_URL=$api
AUTH_SERVICE_URL=$api
TENANCY_SERVICE_URL=$api
ERP_SERVICE_URL=$api
LMS_SERVICE_URL=$api
AI_SERVICE_URL=$api
TUTOR_SERVICE_URL=$api
COMM_SERVICE_URL=$api
PAYMENT_SERVICE_URL=$api
ANALYTICS_SERVICE_URL=$api
CONTENT_SERVICE_URL=$api
CORS_ORIGINS=http://localhost:${WEB_PORT},http://127.0.0.1:${WEB_PORT},http://localhost:3006
MQTT_BROKER_HOST=127.0.0.1
MQTT_BROKER_PORT=${MQTT_PORT}
AI_PROVIDER=auto
CP_ENABLED=true
AI_ASSISTANT_ENGINE=provider
CELL_SECRET=$(rand)
CP_SECRET_KEY=$(rand)
# Every school at <slug>.localhost:${WEB_PORT}, the super admin at superadmin.localhost:${WEB_PORT}.
PORTAL_DOMAIN=localhost:${WEB_PORT}
SCHOOL_SUBDOMAINS=1
ADMIN_SUBDOMAIN=superadmin
ADMIN_REQUIRE_2FA=1
# Fees can be "paid" without a payment gateway.
PAYMENTS_ALLOW_SIMULATED=1
EOF
  fi

  if [ -d "$ROOT/.venv" ]; then
    say "keeping .venv"
  else
    local py=""
    if command -v py >/dev/null 2>&1 && py -3.13 -c "" 2>/dev/null; then py="py -3.13"
    elif command -v python3.13 >/dev/null 2>&1; then py=python3.13
    elif command -v python3 >/dev/null 2>&1; then py=python3
    elif command -v python >/dev/null 2>&1; then py=python
    else die "Python 3.13 is needed"; fi
    say "creating .venv with $($py --version 2>&1)"
    $py -c 'import sys; sys.exit(sys.version_info[:2] != (3, 13))' \
      || echo "  (production runs Python 3.13; another version may behave differently)"
    $py -m venv "$ROOT/.venv"
  fi
  local vpy; vpy="$(venv_python)"
  say "Python packages (the production backend's, plus the test tools)"
  "$vpy" -m pip install -q --upgrade pip
  "$vpy" -m pip install -q -r "$ROOT/deploy/backend/requirements.txt" \
    -c "$ROOT/deploy/backend/constraints.txt" -r "$ROOT/scripts/ci/requirements-test.txt"

  say "node packages"
  (cd "$ROOT" && pnpm_cmd install --frozen-lockfile)

  cat <<EOF

✓ set up. Next:
    bash scripts/local.sh up && bash scripts/local.sh migrate && bash scripts/local.sh seed
    bash scripts/local.sh backend      # one terminal
    bash scripts/local.sh web          # another terminal
  then open http://green-valley.localhost:${WEB_PORT}/login
EOF
}

case "${1:-}" in
  setup) setup ;;
  up)
    load_stack_env
    compose up -d --wait
    ;;
  down)
    load_stack_env
    compose down
    ;;
  status)
    load_stack_env
    compose ps
    for p in "$BACKEND_PORT:backend" "$WEB_PORT:website"; do
      if curl -s -o /dev/null -m 3 "http://127.0.0.1:${p%%:*}/"; then echo "${p#*:}: up on :${p%%:*}"
      else echo "${p#*:}: not running (:${p%%:*})"; fi
    done
    ;;
  migrate)
    load_stack_env; load_backend_env
    url="$(superuser_url +asyncpg)"
    py="$(venv_python)"
    export PYTHONPATH="$ROOT/libs/py-common" PYTHONIOENCODING=utf-8
    for s in "${SERVICES[@]}"; do
      say "$s"
      (cd "$ROOT/backend/$s" && DATABASE_URL="$url" "$py" -m alembic upgrade head)
    done
    ;;
  seed)
    load_stack_env; load_backend_env
    PYTHON="$(venv_python)" PYTHONIOENCODING=utf-8 DATABASE_URL="$(superuser_url)" \
      bash "$ROOT/scripts/seed/seed_all.sh"
    ;;
  backend)
    load_stack_env
    py="$(venv_python)"
    cd "$ROOT/backend"
    PYTHONIOENCODING=utf-8 exec "$py" -m uvicorn server:app --host 127.0.0.1 --port "$BACKEND_PORT"
    ;;
  consumer)
    load_stack_env; load_backend_env
    py="$(venv_python)"
    cd "$ROOT/backend/analytics-service"
    PYTHONPATH="$ROOT/libs/py-common" PYTHONIOENCODING=utf-8 exec "$py" -m app.consumer
    ;;
  web|web-dev)
    load_stack_env
    cd "$ROOT/frontend/website"
    [ -x node_modules/.bin/next ] || die "no node packages: run  bash scripts/local.sh setup  first"
    # Git Bash turns an environment value that looks like a path into a Windows
    # one when it starts node: /app would reach the build as C:/Program Files/Git/app
    # and sign-in would send the browser there. The portals' addresses go as written.
    export MSYS2_ENV_CONV_EXCL="NEXT_PUBLIC_${MSYS2_ENV_CONV_EXCL:+;$MSYS2_ENV_CONV_EXCL}"
    # NEXT_PUBLIC_* values and the /api rewrite target are fixed at build time,
    # so the build and the server must see the same values.
    export GATEWAY_URL="http://127.0.0.1:$BACKEND_PORT" NEXT_PUBLIC_API_URL="" NEXT_PUBLIC_DEV_AUTOLOGIN=0 \
      NEXT_PUBLIC_STUDENT_URL=/student NEXT_PUBLIC_TEACHER_URL=/staff NEXT_PUBLIC_PARENT_URL=/parent \
      NEXT_PUBLIC_PRINCIPAL_URL=/app NEXT_PUBLIC_SUPER_ADMIN_URL=/super-admin NEXT_PUBLIC_WEBSITE_URL="" \
      NEXT_PUBLIC_SCHOOL_SUBDOMAINS=1 NEXT_PUBLIC_PORTAL_DOMAIN="localhost:$WEB_PORT" \
      NEXT_PUBLIC_ADMIN_SUBDOMAIN=superadmin SCHOOL_SITE_PROXY=off
    if [ "$1" = web-dev ]; then exec node_modules/.bin/next dev --turbopack -p "$WEB_PORT"; fi
    # `next dev` also writes into .next; only a production build has BUILD_ID.
    # No standalone bundle: Windows refuses its symlinks, and `next start` does not use it.
    export NODE_ENV=production NEXT_STANDALONE=0
    if [ "${2:-}" = --rebuild ] || [ ! -f .next/BUILD_ID ]; then
      # Retried, as in deploy/web.Dockerfile: next/font downloads Google Fonts
      # during the build, and Google now and then gives an answer it cannot read.
      built=""
      for try in 1 2 3; do
        node_modules/.bin/next build && { built=1; break; }
        [ "$try" = 3 ] || { echo "build failed; trying again ($try/3)"; sleep 10; }
      done
      [ -n "$built" ] || die "the website did not build (above)"
    fi
    exec node_modules/.bin/next start -p "$WEB_PORT"
    ;;
  *) sed -n '2,24p' "$0"; exit 1 ;;
esac
