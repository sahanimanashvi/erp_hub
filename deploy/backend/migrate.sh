#!/bin/sh
# Every service's database migrations, in dependency order: users (auth) and
# schools (tenancy) first, since the rest reference them. Runs as the database
# owner (OWNER_DATABASE_URL); the app itself connects as skolar_app, which
# row-level security holds to one school at a time. Safe to repeat: alembic
# applies only what is missing. The `migrate` service in compose.yaml runs this
# before the backend starts, on every start.
set -eu
: "${OWNER_DATABASE_URL:?}"
for s in auth-service tenancy-service erp-service lms-service ai-service tutor-service \
         comm-service payment-service analytics-service tablet-service control-plane; do
  echo "▶ $s"
  (cd "/app/backend/$s" && DATABASE_URL="$OWNER_DATABASE_URL" python -m alembic upgrade head)
done
echo "✓ migrations done"
