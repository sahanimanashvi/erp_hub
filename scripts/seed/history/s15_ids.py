"""Stable ids for rows that have no natural unique key (shared by s15, s20, s40).

transport_assignments, library_loans, hostel passes, student_records, PTM
meetings and the like have no unique index the seed could upsert on. Each row
the seed writes gets ``sid(<what it is>)`` - a UUID5 of a description of the row
- as its primary key, and is written ``ON CONFLICT (id) DO UPDATE``. A re-run
hits the same ids, and a row with such an id is provably the seed's own.
"""
from __future__ import annotations

import uuid

_NS = uuid.uuid5(uuid.NAMESPACE_URL, "skolar:seed:green-valley-history")


def sid(*parts) -> uuid.UUID:
    return uuid.uuid5(_NS, ":".join(str(p) for p in parts))


def put(ctx, table: str, row_id, values: dict) -> object:
    """Insert or update one row by its seed id."""
    cols = {"id": row_id, "school_id": ctx.school, **values}
    names = ", ".join(cols)
    marks = ", ".join(["%s"] * len(cols))
    sets = ", ".join(f"{k}=EXCLUDED.{k}" for k in cols if k not in ("id", "school_id"))
    from ctx import _adapt
    ctx.cur.execute(f"INSERT INTO {table} ({names}) VALUES ({marks}) ON CONFLICT (id) DO UPDATE SET {sets}",
                    tuple(_adapt(v) for v in cols.values()))
    return row_id


def put_many(ctx, table: str, cols: list[str], rows: list[tuple]) -> int:
    """Bulk insert-or-update by seed id. ``cols`` starts with "id"; school_id is added."""
    full = ["id", "school_id", *cols[1:]]
    data = [(r[0], ctx.school, *r[1:]) for r in rows]
    return ctx.bulk(table, full, data, conflict="(id)", update=[c for c in full if c not in ("id", "school_id")])


def numbering(ctx, doc_type: str, prefix: str, issued: list[str]) -> None:
    """Leave the school's numbering series past every number the seed issued this
    calendar year, so the next live number cannot collide (numbering.py resets
    the counter when period_key - the calendar year - changes)."""
    year = str(ctx.today.year)
    seqs = [int(n.rsplit("-", 1)[1]) for n in issued if n.startswith(f"{prefix}-{year}-")]
    nxt = max(seqs, default=0) + 1
    ctx.cur.execute("""
        INSERT INTO numbering_rules (school_id, doc_type, prefix, separator, include_year, padding, next_seq,
                                     reset_rule, period_key, active)
        VALUES (%s,%s,%s,'-',true,5,%s,'yearly',%s,true)
        ON CONFLICT (school_id, doc_type) DO UPDATE
          SET next_seq = GREATEST(numbering_rules.next_seq, EXCLUDED.next_seq),
              period_key = EXCLUDED.period_key
        WHERE numbering_rules.period_key IN ('', EXCLUDED.period_key)""",
        (ctx.school, doc_type, prefix, nxt, year))


class Series:
    """PREFIX-YYYY-NNNNN numbers by calendar year, handed out in date order."""

    def __init__(self, prefix: str):
        self.prefix, self.seq, self.issued = prefix, {}, []

    def next(self, on) -> str:
        self.seq[on.year] = self.seq.get(on.year, 0) + 1
        n = f"{self.prefix}-{on.year}-{self.seq[on.year]:05d}"
        self.issued.append(n)
        return n


def free_numbers(ctx, table: str, col: str, ids: list) -> None:
    """Before re-writing numbered rows of the seed's own, move their numbers out of
    the way, so a re-run that hands the same numbers out in a different order does
    not trip the unique index on the number while the rows swap."""
    ctx.cur.execute(f"UPDATE {table} SET {col} = {col} || '~' || left(id::text, 8) "
                    f"WHERE school_id=%s AND id = ANY(%s)", (ctx.school, list(ids)))


def drop_stale(ctx, table: str, keep: list, where: str, params: tuple) -> int:
    """Delete rows the seed wrote on an earlier run and no longer writes: seed ids
    are UUID version 5 (the app makes version 4), inside the scope ``where``."""
    ctx.cur.execute(f"DELETE FROM {table} WHERE school_id=%s AND substr(id::text, 15, 1) = '5' "
                    f"AND id <> ALL(%s) AND ({where})", (ctx.school, list(keep), *params))
    return ctx.cur.rowcount
