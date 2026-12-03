#!/bin/sh
# First start of an empty data directory only (the postgres image runs
# /docker-entrypoint-initdb.d once). The app connects as skolar_app, a role
# without superuser or BYPASSRLS, so row-level security keeps every school's
# rows to that school. The migrations (run as the owner) grant it each table.
set -eu
psql -v ON_ERROR_STOP=1 -v app_password="$POSTGRES_APP_PASSWORD" \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE skolar_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'app_password';
GRANT CONNECT ON DATABASE :"DBNAME" TO skolar_app;
GRANT USAGE ON SCHEMA public TO skolar_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO skolar_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO skolar_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
