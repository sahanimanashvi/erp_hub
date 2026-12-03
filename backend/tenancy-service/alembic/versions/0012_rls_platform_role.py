"""Cross-school access by a database role, not a setting; index-friendly policies.

Every tenant policy read

    school_id = <app.current_school_id>  OR  current_setting('app.bypass_rls') = 'on'

Two problems with that:

* Speed. Postgres cannot turn an OR whose other side does not mention the table
  into an index condition, so ``school_id`` was only ever a filter: a query that
  relied on row-level security to keep to one school read every school's rows
  and threw the others away (measured locally: the (school_id, date) index was
  scanned for every school's attendance on a date, 2.2 ms instead of 0.18 ms
  for one school; the gap grows with each school added).
* The way round it was a plain setting the app role could switch on for itself.

Now:

* ``skolar_platform`` — NOLOGIN, BYPASSRLS. The app role is a member and
  switches to it for one transaction (``SET LOCAL ROLE``) for cross-school
  work: skolar_common.database.enter_platform_scope / tenant_session(bypass_rls=True).
* Every policy in ``public`` loses its ``app.bypass_rls`` clause; nothing else
  in it changes (the few that also show a user their own rows keep that).
* ``tenant_rls_policy()`` makes OR-free policies from now on and grants the
  platform role access to each table it protects.

Needs a superuser once: only a superuser can create a BYPASSRLS role. If this
runs as anything else and the role is missing, it stops with the SQL to run.

The role name follows DB_PLATFORM_ROLE (default skolar_platform), the same
variable the code reads. The app role(s) to make members: DB_APP_ROLES
(comma-separated, default skolar_app), plus the role running this migration if
it is not a superuser (then it is the app's own login).

Revision ID: 0012_rls_platform_role
Revises: 0011_school_board
"""
from __future__ import annotations

import os
import re

from alembic import op

revision = "0012_rls_platform_role"
down_revision = "0011_school_board"
branch_labels = None
depends_on = None

_NAME = re.compile(r"[a-z_][a-z0-9_]{0,62}")


def _role(name: str) -> str:
    if not _NAME.fullmatch(name):
        raise RuntimeError(f"not a plain lowercase role name: {name!r}")
    return name


PLATFORM = _role(os.getenv("DB_PLATFORM_ROLE", "skolar_platform"))
APP_ROLES = [_role(r.strip()) for r in os.getenv("DB_APP_ROLES", "skolar_app").split(",") if r.strip()]

# The bypass disjunct exactly as pg_get_expr prints it in pg_policies.
_NEEDLE = " OR (current_setting('app.bypass_rls'::text, true) = 'on'::text)"

ENSURE_ROLE = f"""
DO $$
DECLARE
    me_super boolean := (SELECT rolsuper FROM pg_roles WHERE rolname = current_user);
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{PLATFORM}') THEN
        IF NOT me_super THEN
            RAISE EXCEPTION USING
                MESSAGE = 'The {PLATFORM} role is missing and only a superuser can create it.',
                HINT = 'Run once as the database superuser, then deploy again: '
                       'CREATE ROLE {PLATFORM} NOLOGIN BYPASSRLS; '
                       'GRANT {PLATFORM} TO <the app''s login role>;';
        END IF;
        CREATE ROLE {PLATFORM} NOLOGIN BYPASSRLS;
    ELSIF NOT (SELECT rolbypassrls FROM pg_roles WHERE rolname = '{PLATFORM}') THEN
        IF NOT me_super THEN
            RAISE EXCEPTION 'The {PLATFORM} role exists without BYPASSRLS; a superuser must run: ALTER ROLE {PLATFORM} BYPASSRLS;';
        END IF;
        ALTER ROLE {PLATFORM} BYPASSRLS;
    END IF;
    -- Whoever runs this, if not a superuser, is the app's own login.
    IF NOT me_super AND NOT pg_has_role(current_user, '{PLATFORM}', 'MEMBER') THEN
        EXECUTE format('GRANT %I TO %I', '{PLATFORM}', current_user);
    END IF;
END $$;
"""

GRANTS = f"""
DO $$
DECLARE
    t record;
    o record;
    failed text := '';
BEGIN
    EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', '{PLATFORM}');
    FOR t IN
        SELECT c.oid::regclass AS rel, c.relkind
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
    LOOP
        BEGIN
            IF t.relkind = 'S' THEN
                EXECUTE format('GRANT USAGE, SELECT, UPDATE ON SEQUENCE %s TO %I', t.rel, '{PLATFORM}');
            ELSE
                EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %s TO %I', t.rel, '{PLATFORM}');
            END IF;
        EXCEPTION WHEN insufficient_privilege THEN
            failed := failed || ' ' || t.rel::text;
        END;
    END LOOP;
    IF failed <> '' THEN
        RAISE EXCEPTION 'Could not grant {PLATFORM} access to:%  (run this migration as the tables'' owner or a superuser)', failed;
    END IF;
    -- Tables made later by any role that owns tables here.
    FOR o IN
        SELECT DISTINCT tableowner AS owner FROM pg_tables WHERE schemaname = 'public'
        UNION SELECT current_user
    LOOP
        BEGIN
            EXECUTE format(
                'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
                'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', o.owner, '{PLATFORM}');
            EXECUTE format(
                'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
                'GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO %I', o.owner, '{PLATFORM}');
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'default privileges for tables % creates were not set', o.owner;
        END;
    END LOOP;
END $$;
"""

POLICY_FN = f"""
CREATE OR REPLACE FUNCTION tenant_rls_policy(target regclass) RETURNS void AS $$
DECLARE
    tbl text := target::text;
BEGIN
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', tbl);
    -- One school's rows. No OR: Postgres can use school_id as an index
    -- condition. Cross-school work runs as {PLATFORM} (BYPASSRLS) instead.
    EXECUTE format($f$
        CREATE POLICY tenant_isolation ON %s
        USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
        WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
    $f$, tbl);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{PLATFORM}') THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %s TO %I', tbl, '{PLATFORM}');
    END IF;
END;
$$ LANGUAGE plpgsql;
"""

# The function as erp-service 0049_rls_gaps last defined it, for downgrade.
POLICY_FN_PREVIOUS = """
CREATE OR REPLACE FUNCTION tenant_rls_policy(target regclass) RETURNS void AS $$
DECLARE
    tbl text := target::text;
BEGIN
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', tbl);
    EXECUTE format($f$
        CREATE POLICY tenant_isolation ON %s
        USING (
            school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
        WITH CHECK (
            school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
    $f$, tbl);
END;
$$ LANGUAGE plpgsql;
"""

STRIP_BYPASS = """
DO $$
DECLARE
    r record;
    q text;
    c text;
    needle text := __NEEDLE__;
    n int := 0;
BEGIN
    FOR r IN
        SELECT schemaname, tablename, policyname, qual, with_check
          FROM pg_policies
         WHERE schemaname = 'public'
           AND (qual LIKE '%app.bypass_rls%' OR coalesce(with_check, '') LIKE '%app.bypass_rls%')
    LOOP
        q := replace(r.qual, needle, '');
        c := replace(r.with_check, needle, '');
        IF q LIKE '%bypass_rls%' OR coalesce(c, '') LIKE '%bypass_rls%' THEN
            RAISE EXCEPTION 'policy % on % has a bypass clause in an unexpected form: %',
                r.policyname, r.tablename, r.qual;
        END IF;
        IF c IS NULL THEN
            EXECUTE format('ALTER POLICY %I ON %I.%I USING (%s)',
                           r.policyname, r.schemaname, r.tablename, q);
        ELSE
            EXECUTE format('ALTER POLICY %I ON %I.%I USING (%s) WITH CHECK (%s)',
                           r.policyname, r.schemaname, r.tablename, q, c);
        END IF;
        n := n + 1;
    END LOOP;
    RAISE NOTICE 'row-level security: % policies no longer read app.bypass_rls', n;
END $$;
"""

ADD_BYPASS = """
DO $$
DECLARE
    r record;
    bypass text := 'current_setting(''app.bypass_rls'', true) = ''on''';
BEGIN
    FOR r IN
        SELECT schemaname, tablename, policyname, qual, with_check
          FROM pg_policies
         WHERE schemaname = 'public' AND policyname = 'tenant_isolation'
           AND qual NOT LIKE '%app.bypass_rls%'
    LOOP
        IF r.with_check IS NULL THEN
            EXECUTE format('ALTER POLICY %I ON %I.%I USING ((%s) OR %s)',
                           r.policyname, r.schemaname, r.tablename, r.qual, bypass);
        ELSE
            EXECUTE format('ALTER POLICY %I ON %I.%I USING ((%s) OR %s) WITH CHECK ((%s) OR %s)',
                           r.policyname, r.schemaname, r.tablename, r.qual, bypass,
                           r.with_check, bypass);
        END IF;
    END LOOP;
END $$;
"""


def _quote(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def upgrade() -> None:
    op.execute(ENSURE_ROLE)
    for app_role in APP_ROLES:
        op.execute(f"""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{app_role}')
               AND NOT pg_has_role('{app_role}', '{PLATFORM}', 'MEMBER') THEN
                GRANT {PLATFORM} TO {app_role};
            END IF;
        END $$;
        """)
    op.execute(GRANTS)
    op.execute(POLICY_FN)
    op.execute(STRIP_BYPASS.replace("__NEEDLE__", _quote(_NEEDLE)))


def downgrade() -> None:
    # The role and its grants stay: harmless without the code that uses it, and
    # dropping a role other objects may reference is not a migration's call.
    op.execute(POLICY_FN_PREVIOUS)
    op.execute(ADD_BYPASS)
