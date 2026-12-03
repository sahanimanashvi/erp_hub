"""Phase 2 (materialise) — the feature store behind the Student-360.

A `student_profiles` table holding one materialised row per learner, folded from
the event stream so the read is a single indexed lookup (not an HTTP fan-out).
The consumer (`app/consumer.py`) calls `apply_event` on every bus event; the
serving endpoint reads via `get_profile`.

Incremental + idempotent: attendance is stored as a {date: status} map, so a
restated day overwrites rather than double-counts. Uses a sync engine because the
MQTT consumer's callbacks run on a background thread.
"""
from __future__ import annotations

import logging
import re
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, Integer, String, create_engine, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

from skolar_common.database import PLATFORM_ROLE
from skolar_common.events import EventEnvelope, EventType

from .settings import get_settings

log = logging.getLogger("skolar.analytics.store")

_PRESENT = {"present", "p", "late", "l"}


class Base(DeclarativeBase):
    pass


class StudentProfile(Base):
    __tablename__ = "student_profiles"

    student_id: Mapped[str] = mapped_column(String, primary_key=True)
    # uuid to match the platform-wide RLS convention (policies cast to uuid).
    school_id: Mapped[str] = mapped_column(UUID(as_uuid=False), index=True)
    name: Mapped[str | None] = mapped_column(String, nullable=True)
    attendance: Mapped[dict] = mapped_column(JSONB, default=dict)  # {date: status}
    attendance_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    scores: Mapped[dict] = mapped_column(JSONB, default=dict)  # {exam_id: score_pct}
    avg_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    fee_outstanding: Mapped[float | None] = mapped_column(Float, nullable=True)
    flags: Mapped[list] = mapped_column(JSONB, default=list)
    risk: Mapped[str] = mapped_column(String, default="ok")
    event_count: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class EventLog(Base):
    """Append-only record of every event the consumer sees.

    `student_profiles` is a lossy projection — it keeps the current attendance
    percentage, not who marked which day. This keeps the evidence: who did it,
    when, and what changed. Only ever INSERTed (see ``record_event``).
    """

    __tablename__ = "event_log"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    school_id: Mapped[str] = mapped_column(UUID(as_uuid=False), index=True)
    type: Mapped[str] = mapped_column(String(64))
    student_id: Mapped[str | None] = mapped_column(String, nullable=True)
    actor_id: Mapped[str | None] = mapped_column(String, nullable=True)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    payload: Mapped[dict] = mapped_column(JSONB, default=dict)
    recorded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


_engine = None
_Session = None


def _to_sync_url(url: str) -> str:
    """Rewrite the async DATABASE_URL for the sync psycopg driver.

    Swapping the driver alone is not enough: the query string is written for
    asyncpg, which spells the TLS switch ``ssl=``. psycopg passes options
    straight to libpq, which only knows ``sslmode=`` and rejects the URL
    outright otherwise. The mode words themselves already match libpq, except
    asyncpg's boolean spellings.
    """
    url = url.replace("+asyncpg", "+psycopg")
    url = re.sub(r"([?&])ssl=", r"\1sslmode=", url)
    return re.sub(
        r"([?&]sslmode=)(true|false)\b",
        lambda m: m.group(1) + ("require" if m.group(2) == "true" else "disable"),
        url,
    )


def _init() -> None:
    global _engine, _Session
    if _engine is None:
        # Read through settings, not os.environ: the consumer runs as a bare
        # `python -m app.consumer` worker with no shell-exported vars, so only
        # the pydantic-settings .env load supplies DATABASE_URL there.
        sync_url = _to_sync_url(get_settings().database_url)
        _engine = create_engine(sync_url, pool_pre_ping=True, future=True)
        _Session = sessionmaker(bind=_engine, expire_on_commit=False)


def init_db() -> None:
    """Create the store table if it doesn't exist (dev-friendly; use Alembic in prod).

    Prod path is ``alembic/versions/0002_student_profiles_rls.py``, which owns the
    uuid column type, the RLS enable and the tenant_isolation policy. This stays
    for local dev where the table may not exist yet.
    """
    _init()
    Base.metadata.create_all(_engine)
    # Additively add columns introduced after the table was first created, so a
    # running store picks them up without a drop (idempotent). Only when one is
    # missing: ALTER TABLE needs the table's owner even with IF NOT EXISTS, and
    # a deployment connects as the app role (skolar_app), which is not; there
    # the migrations (0002_student_profiles_rls) made the column already.
    with _engine.begin() as c:  # type: ignore[union-attr]
        has_scores = c.execute(text(
            "SELECT 1 FROM information_schema.columns"
            " WHERE table_name = 'student_profiles' AND column_name = 'scores'"
            " AND table_schema = current_schema()"
        )).first()
        if has_scores is None:
            c.execute(text("ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS scores JSONB DEFAULT '{}'::jsonb"))


@contextmanager
def _scoped(school_id: str | None = None, *, bypass: bool = False):
    """A session whose transaction carries the RLS context.

    ``student_profiles`` has FORCE ROW LEVEL SECURITY, so a plain session sees
    zero rows and cannot insert. Every caller must declare its scope:

    * ``bypass=True``  — trusted system process (the event consumer), which folds
      events for every school and so cannot be pinned to one.
    * ``school_id=...`` — a request on behalf of one school; RLS then enforces
      that only that school's rows are visible.

    ``SET LOCAL`` is transaction-scoped, so the setting cannot leak to the next
    checkout of a pooled connection.
    """
    _init()
    with _Session() as s:  # type: ignore[misc]
        with s.begin():
            if bypass:
                # Every school\'s rows: run as the platform role (BYPASSRLS).
                s.execute(text(f"SET LOCAL ROLE {PLATFORM_ROLE}"))
            else:
                # set_config(..., true) = local to this transaction.
                s.execute(
                    text("SELECT set_config('app.current_school_id', :sid, true)"),
                    {"sid": str(school_id or "")},
                )
            yield s


def _recompute(p: StudentProfile) -> None:
    """Derive the risk flags and level from the student's folded signals.

    EQUITY: risk is computed from the learner's OWN engagement — attendance and
    marks — and never from fee status. Unpaid fees measure a family's income, not
    a child's need for support, so letting arrears raise a risk level means
    systematically flagging poorer children: the model would look accurate while
    really just detecting poverty. Fee balance is still carried on the profile
    (``fee_outstanding``) so staff see the full picture, but it cannot create a
    flag on its own or escalate one.

    Keep this rule when adding signals: a new input belongs here only if it
    describes the student's own learning, not their household's circumstances.
    """
    flags: list[str] = []
    if p.attendance_pct is not None and p.attendance_pct < 75:
        flags.append("Low attendance (<75%)")
    if p.avg_score is not None and p.avg_score < 40:
        flags.append("Failing average (<40%)")
    p.flags = flags
    p.risk = "high" if len(flags) >= 2 else "watch" if flags else "ok"


_STUDENT_OF_SCHOOL = text("SELECT 1 FROM students WHERE id = :st AND school_id = :sc")


def _student_of_school(s, env: EventEnvelope) -> bool:
    """Whether the event's student is a student of the event's school.

    The consumer runs as the platform role and writes whatever the bus says
    into that school's rows. Nothing checked the pair, so an event naming one
    school's student under another school's id (from any publisher on the
    broker) created a profile and history for that child in the wrong school,
    where its at-risk list and Student 360 would show them, or folded another
    school's marks into an existing profile.
    """
    try:
        student, school = uuid.UUID(str(env.student_id)), uuid.UUID(str(env.school_id))
    except ValueError:  # missing or not an id: no student of any school
        return False
    return s.execute(_STUDENT_OF_SCHOOL, {"st": student, "sc": school}).first() is not None


def apply_event(env: EventEnvelope) -> None:
    """Fold one event into the student's materialised profile.

    Runs with RLS bypassed: the consumer is a trusted system process folding the
    whole bus, so it is not scoped to a single school.
    """
    if not env.student_id:
        return
    with _scoped(bypass=True) as s:
        if not _student_of_school(s, env):
            log.warning("event %s dropped: student %s is not a student of school %s",
                        env.id, env.student_id, env.school_id)
            return
        p = s.get(StudentProfile, env.student_id)
        if p is not None and str(p.school_id) != str(env.school_id):
            log.warning("event %s dropped: profile %s belongs to another school",
                        env.id, env.student_id)
            return
        if p is None:
            p = StudentProfile(student_id=env.student_id, school_id=env.school_id, attendance={}, flags=[])
            s.add(p)

        if env.type == EventType.ATTENDANCE_MARKED:
            att = dict(p.attendance or {})
            day = str(env.payload.get("date") or "")
            if day:
                att[day] = str(env.payload.get("status", "")).lower()
            p.attendance = att
            if att:
                present = sum(1 for v in att.values() if v in _PRESENT)
                p.attendance_pct = round(present / len(att) * 100, 1)
        elif env.type == EventType.EXAM_GRADED:
            pct = env.payload.get("score_pct")
            exam_id = str(env.payload.get("exam_id") or "")
            if isinstance(pct, (int, float)) and exam_id:
                sc = dict(p.scores or {})
                sc[exam_id] = round(float(pct), 1)  # re-grade overwrites, no double-count
                p.scores = sc
                p.avg_score = round(sum(sc.values()) / len(sc), 1)
        elif env.type in (EventType.FEE_PAID, EventType.FEE_OVERDUE):
            out = env.payload.get("outstanding")
            if isinstance(out, (int, float)):
                p.fee_outstanding = float(out)  # current balance is authoritative

        p.event_count = (p.event_count or 0) + 1
        _recompute(p)
        p.updated_at = datetime.now(timezone.utc)
        # `s.begin()` in _scoped commits on clean exit.


_RISK_ORDER = {"high": 0, "watch": 1, "ok": 2}


def list_at_risk(
    limit: int = 100, *, school_id: str | None = None, bypass: bool = False
) -> list[dict]:
    """Phase 4-cost: the at-risk list as ONE indexed query over the materialised
    store — replaces the HTTP fan-out over the whole roster.

    Scoped by RLS to ``school_id`` unless the caller is a platform super admin
    (``bypass``).
    """
    from sqlalchemy import select

    with _scoped(school_id, bypass=bypass) as s:
        rows = list(
            s.scalars(
                select(StudentProfile).where(StudentProfile.risk.in_(("high", "watch"))).limit(limit)
            )
        )
        rows.sort(key=lambda p: (_RISK_ORDER.get(p.risk, 9), -len(p.flags or [])))
        return [
            {
                "student_id": p.student_id,
                "name": p.name,
                "risk": p.risk,
                "flags": p.flags or [],
                "attendance_pct": p.attendance_pct,
                "avg_score": p.avg_score,
                "fee_outstanding": p.fee_outstanding,
            }
            for p in rows
        ]


def save_names(names: dict[str, str], *, school_id: str | None = None, bypass: bool = False) -> int:
    """Remember what each student is called, on the rows we already hold.

    Nothing on the bus carries a name: an attendance or exam event identifies
    the learner by id, so a profile folded from events has `name` NULL and the
    at-risk list could only offer the uuid. The roster is the place that knows,
    so whoever has just read it writes the answer back here — once per student,
    not once per request.

    Only fills blanks and only for rows that exist: this is a cache of someone
    else's fact, never a second source of truth for it, and a rename reaches it
    the next time the roster is read. Returns how many rows it filled.
    """
    if not names:
        return 0
    filled = 0
    with _scoped(school_id, bypass=bypass) as s:
        for student_id, name in names.items():
            name = (name or "").strip()
            if not name:
                continue
            p = s.get(StudentProfile, str(student_id))
            if p is not None and not (p.name or "").strip():
                p.name = name[:160]
                filled += 1
    return filled


def record_event(env: EventEnvelope) -> None:
    """Append one event to the audit log. Never updates or deletes.

    Deliberately separate from ``apply_event``: the log must capture what
    happened even for events the projection ignores (an unknown type, or one
    with no student_id), so an audit trail is not silently narrowed by whatever
    the risk model currently happens to use.

    Duplicates are dropped on the primary key — the broker may redeliver, and
    replaying the same event must not append a second audit row.
    """
    from sqlalchemy.dialects.postgresql import insert

    with _scoped(bypass=True) as s:
        # An event about a student is filed under that student's own school
        # only (see _student_of_school): a mismatched pair would put a line in
        # another school's history of that child.
        if env.student_id and not _student_of_school(s, env):
            log.warning("event %s not recorded: student %s is not a student of school %s",
                        env.id, env.student_id, env.school_id)
            return
        s.execute(
            insert(EventLog)
            .values(
                id=env.id,
                school_id=env.school_id,
                type=str(getattr(env.type, "value", env.type)),
                student_id=env.student_id,
                actor_id=env.actor_id,
                ts=env.ts,
                payload=env.payload or {},
                recorded_at=datetime.now(timezone.utc),
            )
            .on_conflict_do_nothing(index_elements=["id"])
        )


def student_history(
    student_id: str, *, school_id: str | None = None, bypass: bool = False, limit: int = 50
) -> list[dict]:
    """The evidence behind a learner's profile, newest first — RLS-scoped."""
    from sqlalchemy import select

    with _scoped(school_id, bypass=bypass) as s:
        rows = s.scalars(
            select(EventLog)
            .where(EventLog.student_id == student_id)
            .order_by(EventLog.ts.desc())
            .limit(limit)
        )
        return [
            {
                "id": e.id,
                "type": e.type,
                "actor_id": e.actor_id,
                "ts": e.ts.isoformat() if e.ts else None,
                "payload": e.payload,
            }
            for e in rows
        ]


def recompute_all(*, school_id: str | None = None) -> dict:
    """Re-derive flags/risk for every stored profile under the current rules.

    Folded profiles only re-evaluate when a new event arrives, so a change to
    ``_recompute`` (e.g. dropping fee arrears as a risk driver) leaves existing
    rows showing stale flags indefinitely. Run this after any such change.
    """
    from sqlalchemy import select

    changed = 0
    with _scoped(school_id, bypass=school_id is None) as s:
        stmt = select(StudentProfile)
        if school_id:
            stmt = stmt.where(StudentProfile.school_id == school_id)
        rows = list(s.scalars(stmt))
        for p in rows:
            before = (list(p.flags or []), p.risk)
            _recompute(p)
            if before != (list(p.flags or []), p.risk):
                changed += 1
    return {"scanned": len(rows), "changed": changed}


def get_profile(
    student_id: str, *, school_id: str | None = None, bypass: bool = False
) -> dict | None:
    """Fast read of the materialised profile — one indexed lookup.

    RLS-scoped: a caller from school A asking for a school-B student gets None,
    the same as a student who has no folded events yet.
    """
    with _scoped(school_id, bypass=bypass) as s:
        p = s.get(StudentProfile, student_id)
        if p is None:
            return None
        return {
            "student_id": p.student_id,
            "school_id": p.school_id,
            "name": p.name,
            "attendance_pct": p.attendance_pct,
            "avg_score": p.avg_score,
            "fee_outstanding": p.fee_outstanding,
            "flags": p.flags,
            "risk": p.risk,
            "event_count": p.event_count,
            "updated_at": p.updated_at.isoformat() if p.updated_at else None,
            "materialized": True,
        }
