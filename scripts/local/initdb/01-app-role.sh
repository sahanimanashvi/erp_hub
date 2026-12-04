#!/bin/sh
# The app connects as a non-superuser, so row-level security applies to it
# (a superuser bypasses it). Migrations run as POSTGRES_USER, which owns the
# tables; these default privileges give the app role what it needs on them.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE skolar_app LOGIN PASSWORD '${POSTGRES_APP_PASSWORD}';
GRANT CONNECT ON DATABASE ${POSTGRES_DB} TO skolar_app;
GRANT USAGE ON SCHEMA public TO skolar_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO skolar_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO skolar_app;
SQL
