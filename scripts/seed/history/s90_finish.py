"""Last touches that depend on everything above.

* The demo sign-ins were made by seed_login_accounts.py on the day the database
  was built, which would make a 2024 notification belong to an account opened
  in 2026. They date from go-live, like the school's records.
* A login linked to a record shows that record's name (the portals greet a
  user by users.full_name): the staff member, the pupil, or the parent.
* The ledger is derived from payments, refunds, payslips and Finance records
  (ledger.py:_sync); s60_finance posts it, and this re-runs the sync so it also
  covers anything a later step touched. It is a no-op when nothing changed.
"""
from __future__ import annotations

from datetime import date

from ctx import Ctx

GO_LIVE = date(2024, 3, 18)


def run(ctx: Ctx) -> None:
    at = ctx.at(GO_LIVE, 10)
    ctx.cur.execute("""UPDATE memberships SET created_at=%s WHERE school_id=%s AND created_at > %s""",
                    (at, ctx.school, at))
    ctx.count("memberships dated to go-live", ctx.cur.rowcount)
    ctx.cur.execute("""UPDATE users u SET created_at=%s
                        WHERE u.created_at > %s AND NOT u.is_superadmin
                          AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.school_id=%s)
                          AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.school_id<>%s)""",
                    (at, at, ctx.school, ctx.school))
    ctx.count("logins dated to go-live", ctx.cur.rowcount)
    n = 0
    for table in ("staff", "students", "guardians"):
        ctx.cur.execute(f"""
            UPDATE users u SET full_name = trim(r.first_name || ' ' || coalesce(r.last_name, ''))
              FROM {table} r
             WHERE r.user_id = u.id AND r.school_id = %s AND NOT u.is_superadmin
               AND u.full_name IS DISTINCT FROM trim(r.first_name || ' ' || coalesce(r.last_name, ''))
               AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.school_id<>%s)""",
                        (ctx.school, ctx.school))
        n += ctx.cur.rowcount
    ctx.count("login names from their records", n)
    from s60_finance import sync_ledger
    counts = sync_ledger(ctx)
    ctx.count("ledger re-sync", sum(v for v in counts.values() if isinstance(v, int)) if isinstance(counts, dict) else 0)
