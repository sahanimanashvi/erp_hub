"""Shared state and helpers for the history seed (Green Valley, or the school target.py names).

Every step module exposes ``run(ctx)`` and talks to the others only through the
database, so any step can be re-run on its own (``--only``). Nothing here holds
data between steps except what ``Ctx`` reads back from the tables.

Conventions every step follows:

* **Deterministic.** Randomness comes from ``ctx.rng("<step>:<topic>")``, a
  ``random.Random`` seeded by a string, so a re-run produces the same rows.
* **Idempotent.** Rows are matched on a real unique index or on a natural key the
  step owns; re-running updates in place. A step may delete only rows it can prove
  it created itself (matched on a seed-owned key), never a row a person entered.
* **Back-dated.** ``created_at`` is set to when the thing would really have
  happened, because lists sort on it and several reports filter on it.
* **Nothing after today.** Facts (attendance, payments, marks) stop at
  ``ctx.today``; only plans (an exam datesheet, a holiday) may lie ahead.
"""
from __future__ import annotations

import io
import random
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone

import psycopg
from psycopg.types.json import Jsonb

IST = timezone(timedelta(hours=5, minutes=30))

from target import PRINCIPAL_EMAIL, SCHOOL_NAME, SCHOOL_SLUG  # noqa: E402 - which school (target.py)

# The sessions the school has run on Skolar: it moved its records here in April
# 2024. (name, first calendar year). The last one is the current session.
SESSIONS = [("2024-25", 2024), ("2025-26", 2025), ("2026-27", 2026)]


@dataclass
class Year:
    id: object
    name: str
    start: date
    end: date
    is_current: bool

    @property
    def y(self) -> int:
        return self.start.year

    def last_day(self, today: date) -> date:
        """The last day facts can exist for: the session end, or today if sooner."""
        return min(self.end, today)


@dataclass
class Ctx:
    cur: psycopg.Cursor
    today: date
    school: object = None
    principal: object = None          # users.id of the principal
    years: list[Year] = field(default_factory=list)
    counts: dict[str, int] = field(default_factory=dict)

    # ── lookups ────────────────────────────────────────────────────────────────
    def one(self, sql: str, args: tuple = ()):
        row = self.cur.execute(sql, args).fetchone()
        return row[0] if row else None

    def all(self, sql: str, args: tuple = ()) -> list[tuple]:
        return self.cur.execute(sql, args).fetchall()

    def dicts(self, sql: str, args: tuple = ()) -> list[dict]:
        self.cur.execute(sql, args)
        names = [d.name for d in self.cur.description]
        return [dict(zip(names, r)) for r in self.cur.fetchall()]

    def user_id(self, email: str):
        return self.one("SELECT id FROM users WHERE lower(email)=lower(%s)", (email,))

    def load(self) -> "Ctx":
        self.school = self.one("SELECT id FROM schools WHERE slug=%s", (SCHOOL_SLUG,))
        if self.school is None:
            raise SystemExit(f"school '{SCHOOL_SLUG}' not found - run scripts/seed/seed_login_accounts.py first")
        self.principal = self.user_id(PRINCIPAL_EMAIL)
        self.load_years()
        return self

    def load_years(self) -> None:
        names = [n for n, _ in SESSIONS]
        rows = self.all("""SELECT id, name, start_date, end_date, is_current FROM academic_years
                            WHERE school_id=%s AND name = ANY(%s) ORDER BY start_date""",
                        (self.school, names))
        self.years = [Year(*r) for r in rows]

    @property
    def current(self) -> Year:
        return next(y for y in self.years if y.is_current)

    def year(self, name: str) -> Year:
        return next(y for y in self.years if y.name == name)

    def year_of(self, d: date) -> Year | None:
        return next((y for y in self.years if y.start <= d <= y.end), None)

    # ── randomness ─────────────────────────────────────────────────────────────
    @staticmethod
    def rng(topic: str) -> random.Random:
        """A generator private to one topic: adding a draw in one step never
        shifts the values another step produces."""
        return random.Random(f"green-valley:{topic}")

    # ── time ───────────────────────────────────────────────────────────────────
    @staticmethod
    def at(d: date, hh: int = 10, mm: int = 0) -> datetime:
        """A timestamp on day ``d`` in school time (IST)."""
        return datetime.combine(d, time(hh, mm), tzinfo=IST)

    def not_future(self, d: date) -> date:
        return min(d, self.today)

    # ── writing ────────────────────────────────────────────────────────────────
    def upsert_by(self, table: str, key: dict, values: dict) -> object:
        """Update the row matching ``key`` (a natural key with no unique index), or insert it."""
        where = " AND ".join(f"{k} IS NOT DISTINCT FROM %s" for k in key)
        found = self.one(f"SELECT id FROM {table} WHERE {where} LIMIT 1", tuple(_adapt(v) for v in key.values()))
        if found is not None:
            if values:
                sets = ", ".join(f"{k} = %s" for k in values)
                self.cur.execute(f"UPDATE {table} SET {sets} WHERE id = %s",
                                 (*(_adapt(v) for v in values.values()), found))
            return found
        cols = {**key, **values}
        names, marks = ", ".join(cols), ", ".join(["%s"] * len(cols))
        return self.one(f"INSERT INTO {table} ({names}) VALUES ({marks}) RETURNING id",
                        tuple(_adapt(v) for v in cols.values()))

    def bulk(self, table: str, cols: list[str], rows: list[tuple], conflict: str | None = None,
             update: list[str] | None = None) -> int:
        """Insert many rows fast: COPY into a temp table, then one INSERT ... SELECT.

        ``conflict`` is the ON CONFLICT target (e.g. ``"(paper_id, student_id)"``);
        ``update`` the columns to overwrite on conflict (None = DO NOTHING).
        """
        if not rows:
            return 0
        tmp = f"_bulk_{table}"
        self.cur.execute(f"DROP TABLE IF EXISTS {tmp}")
        self.cur.execute(f"CREATE TEMP TABLE {tmp} (LIKE {table} INCLUDING DEFAULTS) ON COMMIT DROP")
        # LIKE copies NOT NULL; drop them so defaults fill whatever we leave out.
        for (c,) in self.all("""SELECT column_name FROM information_schema.columns
                                 WHERE table_name=%s AND is_nullable='NO' AND table_schema LIKE 'pg_temp%%'""",
                             (tmp,)):
            self.cur.execute(f"ALTER TABLE {tmp} ALTER COLUMN {c} DROP NOT NULL")
        names = ", ".join(cols)
        with self.cur.copy(f"COPY {tmp} ({names}) FROM STDIN") as cp:
            for r in rows:
                cp.write_row(tuple(_adapt(v) for v in r))
        action = "DO NOTHING"
        if update:
            action = "DO UPDATE SET " + ", ".join(f"{c}=EXCLUDED.{c}" for c in update)
        on = f"ON CONFLICT {conflict} {action}" if conflict else ""
        self.cur.execute(f"INSERT INTO {table} ({names}) SELECT {names} FROM {tmp} {on}")
        n = self.cur.rowcount
        self.cur.execute(f"DROP TABLE IF EXISTS {tmp}")
        return n

    # module_records has no unique key: a record is matched on fields inside data.
    def record(self, module: str, match: dict, data: dict, created: datetime | None = None,
               created_by=None) -> object:
        where = " AND ".join("data->>%s = %s" for _ in match)
        args: list = []
        for k, v in match.items():
            args += [k, str(v)]
        found = self.one(f"SELECT id FROM module_records WHERE school_id=%s AND module=%s AND {where} LIMIT 1",
                         (self.school, module, *args))
        payload = {**match, **data}
        if found:
            self.cur.execute("""UPDATE module_records SET data=%s, created_at=coalesce(%s, created_at),
                                       updated_at=coalesce(%s, updated_at) WHERE id=%s""",
                             (Jsonb(payload), created, created, found))
            return found
        return self.one("""INSERT INTO module_records (school_id, module, data, created_by, created_at, updated_at)
                           VALUES (%s,%s,%s,%s,coalesce(%s, now()),coalesce(%s, now())) RETURNING id""",
                        (self.school, module, Jsonb(payload), created_by or self.principal, created, created))

    def setting(self, key: str, value: dict, merge: bool = True) -> None:
        """Write a school_settings document. ``merge`` keeps keys a person saved."""
        if merge:
            self.cur.execute("""INSERT INTO school_settings (school_id, key, value) VALUES (%s,%s,%s)
                                ON CONFLICT (school_id, key) DO UPDATE
                                  SET value = school_settings.value || EXCLUDED.value""",
                             (self.school, key, Jsonb(value)))
        else:
            self.cur.execute("""INSERT INTO school_settings (school_id, key, value) VALUES (%s,%s,%s)
                                ON CONFLICT (school_id, key) DO UPDATE SET value = EXCLUDED.value""",
                             (self.school, key, Jsonb(value)))

    def count(self, label: str, n: int = 1) -> None:
        self.counts[label] = self.counts.get(label, 0) + n


def _adapt(v):
    if isinstance(v, (dict, list)):
        return Jsonb(v)
    return v


def weekdays(start: date, end: date) -> list[date]:
    out, d = [], start
    while d <= end:
        if d.weekday() < 5:
            out.append(d)
        d += timedelta(days=1)
    return out


def months(start: date, end: date) -> list[date]:
    """First day of every month from ``start`` to ``end`` inclusive."""
    out, d = [], date(start.year, start.month, 1)
    while d <= end:
        out.append(d)
        d = date(d.year + (d.month == 12), d.month % 12 + 1, 1)
    return out


__all__ = ["Ctx", "Year", "IST", "SESSIONS", "SCHOOL_SLUG", "SCHOOL_NAME", "PRINCIPAL_EMAIL", "Jsonb", "weekdays", "months", "io"]
