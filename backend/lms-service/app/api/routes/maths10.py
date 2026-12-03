"""Skolar Maths 10 progress — the NCERT Class 10 maths book at /maths-10/.

The app keeps a student's whole progress record in the browser. Signed in with
their school account (the website's own sign-in: the app is on the same origin
and uses the student portal's session), it keeps a copy here, so the progress
follows the student to another device and their teacher can see it. The client
is the app's ``js/tools/sync.js``.

  GET  /api/maths10/progress/status          no sign-in: is this API here (the app asks first)
  GET  /api/maths10/progress/me              the stored record and its version
  PUT  /api/maths10/progress/me              the whole record; If-Match: "<version>"
  GET  /api/maths10/progress/students        staff: a class (or the school) at a glance
  GET  /api/maths10/progress/students/{id}   staff: one student's summary

The record is merged on the client, not here. Two devices can both have done
work since they last synced, and only the app knows how to put two copies
together (per lesson the higher mastery, every question solved on either, and
so on: ``mergeStates`` in its js/store.js). So this is a versioned store: a PUT
names the version it was based on (If-Match), one based on an older version is
refused with 412, and the app fetches the newer copy, merges and sends again.
Nothing is lost and nothing is overwritten. Last-write-wins per chapter was the
alternative; it loses the work of whichever device wrote second whenever both
touched the same chapter — the usual case for a phone and a laptop.

As with Skolar Kids (kids.py), the student is always whoever the token says,
students send their own (SUBMISSION_WRITE) and read their own (LMS_READ), and
staff read with SUBMISSION_READ. Staff get a digest worked out from the record
on each write — mastery per chapter, study days, quiz scores — never the record.
"""

from __future__ import annotations

import json
import re
import uuid
from datetime import UTC, date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import ValidationError as PydanticValidationError
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.api.scope import my_student_row
from app.schemas import (
    MATHS10_CHAPTER,
    MATHS10_MAX_BYTES,
    Maths10Chapter,
    Maths10Lesson,
    Maths10Mistake,
    Maths10Put,
    Maths10Quiz,
    Maths10Saved,
    Maths10Stored,
    Maths10StudentDetail,
    Maths10StudentRow,
)

router = APIRouter(prefix="/api/maths10/progress", tags=["maths10"])

_send = require(Permission.SUBMISSION_WRITE)
_mine = require(Permission.LMS_READ)
_staff = require(Permission.SUBMISSION_READ)

NOT_A_STUDENT = "Only a student's own progress is kept. Sign in with a student account."
CHAPTERS = 14
# The app's own thresholds (js/engine.js): a study day is 5 minutes of activity
# or 3 questions; mastery is shown from the lesson's p with P0 as zero.
STUDY_MS, STUDY_Q, P0 = 5 * 60_000, 3, 0.1
# Days are the student's local dates; the product is used in India.
IST = timezone(timedelta(hours=5, minutes=30))


class PayloadTooLarge(AppError):
    status_code = 413
    code = "payload_too_large"


class VersionConflict(AppError):
    status_code = 412
    code = "version_conflict"


class VersionRequired(AppError):
    status_code = 428
    code = "version_required"


# ---------------------------------------------------------------- pure parts
def parse_if_match(value: str | None) -> int | None:
    """The version an If-Match header names: '"3"', 'W/"3"' or '3'.

    None when absent or unreadable."""
    if not value:
        return None
    m = re.fullmatch(r'\s*(?:W/)?"?(\d{1,9})"?\s*', value)
    return int(m.group(1)) if m else None


def _int(x, lo: int = 0, hi: int = 1_000_000) -> int:
    try:
        v = int(round(float(x)))
    except (TypeError, ValueError):
        return lo
    return max(lo, min(hi, v))


def _ms(x) -> int:
    return _int(x, 0, 10**14)


def is_study_day(d) -> bool:
    return isinstance(d, dict) and (
        _int(d.get("ms"), 0, 10**9) >= STUDY_MS or _int(d.get("q")) >= STUDY_Q
    )


def digest(state: dict) -> dict:
    """What staff see of a record, from the summaries the app keeps per chapter
    (engine.chapterSummary), its day log and its Sunday quizzes. Every value is
    coerced and capped: the record is the student's own and is not trusted."""
    summary = state.get("summary") if isinstance(state.get("summary"), dict) else {}
    chapters: dict[str, dict] = {}
    lessons: dict[str, list] = {}
    mistakes: list[dict] = []
    last = _ms(state.get("updatedAt"))
    for ch in sorted(summary):
        s = summary[ch]
        if not isinstance(s, dict) or not re.match(MATHS10_CHAPTER, ch) or not s.get("started"):
            continue
        test = s.get("test") if isinstance(s.get("test"), dict) else None
        chapters[ch] = {
            "m": _int(s.get("m"), 0, 100),
            "mastered": _int(s.get("mastered"), 0, 100),
            "lessons": _int(s.get("lessons"), 0, 100),
            "solved": _int(s.get("solved"), 0, 1000),
            "questions": _int(s.get("questions"), 0, 1000),
            "test": [_int(test.get("score"), 0, 1000), _int(test.get("total"), 0, 1000)]
            if test
            else None,
        }
        last = max(last, _ms(s.get("at")))
        rows = []
        for row in (s.get("ls") if isinstance(s.get("ls"), list) else [])[:60]:
            if not isinstance(row, dict):
                continue
            try:
                p = float(row.get("p", P0))
            except (TypeError, ValueError):
                p = P0
            mk = row.get("mk") if isinstance(row.get("mk"), dict) else {}
            seen = _ms(row.get("seen"))
            last = max(last, seen)
            rows.append(
                {
                    "id": str(row.get("id", ""))[:64],
                    "t": str(row.get("t", ""))[:200],
                    "m": _int(max(0.0, (p - P0) / (1 - P0)) * 100, 0, 100),
                    "u": bool(mk.get("u")),
                    "p": bool(mk.get("p")),
                    "r": bool(mk.get("r")),
                    "seen": seen,
                }
            )
        lessons[ch] = rows
        for m in (s.get("mis") if isinstance(s.get("mis"), list) else [])[:20]:
            if isinstance(m, dict) and m.get("name"):
                mistakes.append(
                    {"ch": ch, "name": str(m["name"])[:120], "n": _int(m.get("n"), 0, 10_000)}
                )
    days = state.get("days") if isinstance(state.get("days"), dict) else {}
    study = sorted(k for k, d in days.items() if isinstance(k, str) and is_study_day(d))[-120:]
    quiz = state.get("quiz") if isinstance(state.get("quiz"), dict) else {}
    quizzes = [
        {
            "week": wk,
            "score": _int(q.get("score"), 0, 1000),
            "total": len(q["ids"]) if isinstance(q.get("ids"), list) else 0,
        }
        for wk, q in sorted(quiz.items())
        if isinstance(q, dict) and q.get("doneAt")
    ][-26:]
    session = state.get("session") if isinstance(state.get("session"), dict) else {}
    last = max(last, _ms(session.get("last")))
    mistakes.sort(key=lambda m: -m["n"])
    return {
        "v": 1,
        "chapters": chapters,
        "lessons": lessons,
        "mistakes": mistakes[:12],
        "study_days": study,
        "quizzes": quizzes,
        "last_active": last,
    }


def _today() -> date:
    return datetime.now(IST).date()


def _at(ms: int) -> datetime | None:
    return datetime.fromtimestamp(ms / 1000, tz=UTC) if ms else None


def student_view(d: dict | None, *, today: date) -> dict:
    """A digest as the class list shows it, on `today` (the student's date)."""
    d = d if isinstance(d, dict) else {}
    chapters = d.get("chapters") or {}
    rows = [
        Maths10Chapter(
            chapter=ch,
            mastery=c["m"],
            lessons_mastered=c["mastered"],
            lessons=c["lessons"],
            solved=c["solved"],
            questions=c["questions"],
            test_score=c["test"][0] if c.get("test") else None,
            test_total=c["test"][1] if c.get("test") else None,
        )
        for ch, c in sorted(chapters.items())
    ]
    since = (today - timedelta(days=27)).isoformat()
    week_since = (
        today - timedelta(days=today.weekday() + 21)
    ).isoformat()  # this week and the 3 before
    quizzes = [
        Maths10Quiz(**q) for q in reversed(d.get("quizzes") or []) if q["week"] >= week_since
    ]
    return {
        "started": bool(d),
        "chapters_started": len(rows),
        "mastery": round(sum(c.mastery for c in rows) / CHAPTERS),
        "chapters": rows,
        "study_days_4w": sum(
            1 for k in d.get("study_days") or [] if since <= k <= today.isoformat()
        ),
        "quizzes": quizzes,
        "last_active_at": _at(d.get("last_active") or 0),
    }


def student_detail(d: dict | None, *, today: date) -> dict:
    d = d if isinstance(d, dict) else {}
    since = (today - timedelta(days=55)).isoformat()
    return {
        "lessons": {
            ch: [
                Maths10Lesson(
                    lesson=r["id"],
                    title=r["t"],
                    mastery=r["m"],
                    understood=r["u"],
                    practised=r["p"],
                    remembered=r["r"],
                    last_seen_at=_at(r["seen"]),
                )
                for r in rows
            ]
            for ch, rows in (d.get("lessons") or {}).items()
        },
        "mistakes": [
            Maths10Mistake(chapter=m["ch"], name=m["name"], times=m["n"])
            for m in d.get("mistakes") or []
        ],
        "study_days": [k for k in d.get("study_days") or [] if k >= since],
        "all_quizzes": [Maths10Quiz(**q) for q in reversed(d.get("quizzes") or [])],
    }


async def read_body(request: Request) -> tuple[Maths10Put, dict]:
    """The PUT body, checked, and its record exactly as the app sent it (the
    model is only the check). Refused with 413 past the cap before parsing."""
    length = request.headers.get("content-length")
    if length and length.isdigit() and int(length) > MATHS10_MAX_BYTES:
        raise PayloadTooLarge(f"Progress is limited to {MATHS10_MAX_BYTES // 1024} KB.")
    raw = await request.body()
    if len(raw) > MATHS10_MAX_BYTES:
        raise PayloadTooLarge(f"Progress is limited to {MATHS10_MAX_BYTES // 1024} KB.")
    try:
        body = json.loads(raw)
        put = Maths10Put.model_validate(body)
    except (ValueError, PydanticValidationError) as err:
        first = (
            err.errors()[0]
            if isinstance(err, PydanticValidationError)
            else {"loc": (), "msg": "not JSON"}
        )
        where = ".".join(str(x) for x in first.get("loc", ())) or "body"
        raise ValidationError(f"{where}: {first.get('msg', 'invalid')}"[:200]) from None
    return put, body["state"]


# ---------------------------------------------------------------- the student
@router.get("/status")
async def status() -> dict:
    """Is this API here? Asked by the app, without a sign-in, before it offers
    one: an ERP without it answers 404 and the app stays as it was. No token, no
    database, nothing about anyone."""
    return {"available": True, "max_bytes": MATHS10_MAX_BYTES}


async def _me(principal: Principal, db: AsyncSession):
    student = await my_student_row(principal, db)
    if student is None:
        raise ForbiddenError(NOT_A_STUDENT)
    return student


@router.get("/me", response_model=Maths10Stored)
async def my_progress(
    response: Response,
    principal: Principal = Depends(_mine),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Maths10Stored:
    """The signed-in student's stored record — what a new device starts from."""
    student = await _me(principal, db)
    row = (
        await db.execute(
            text("SELECT version, state, updated_at FROM maths10_progress WHERE student_id = :s"),
            {"s": str(student.id)},
        )
    ).first()
    response.headers["Cache-Control"] = "no-store"
    if row is None:
        response.headers["ETag"] = '"0"'
        return Maths10Stored(version=0, state=None)
    response.headers["ETag"] = f'"{row.version}"'
    return Maths10Stored(version=row.version, state=row.state, updated_at=row.updated_at)


_INSERT = """
    INSERT INTO maths10_progress (school_id, student_id, version, state, digest, size_bytes,
                                  client_updated_at, last_active_at, app_version)
    VALUES (:school, :student, 1, CAST(:state AS jsonb), CAST(:digest AS jsonb), :size,
            :client_at, :active_at, :app)
    ON CONFLICT (school_id, student_id) DO NOTHING
    RETURNING version, updated_at
"""
_UPDATE = """
    UPDATE maths10_progress
       SET state = CAST(:state AS jsonb), digest = CAST(:digest AS jsonb), size_bytes = :size,
           client_updated_at = :client_at, last_active_at = :active_at, app_version = :app,
           version = version + 1, updated_at = now()
     WHERE school_id = :school AND student_id = :student AND version = :expected
    RETURNING version, updated_at
"""


def write_params(
    put: Maths10Put, state: dict, *, school_id: str, student_id: str, expected: int
) -> dict:
    """The row a PUT writes. Apart from the route so it can be tested."""
    d = digest(state)
    blob = json.dumps(state, separators=(",", ":"))
    return {
        "school": school_id,
        "student": student_id,
        "expected": expected,
        "state": blob,
        "digest": json.dumps(d, separators=(",", ":")),
        "size": len(blob.encode()),
        "client_at": _ms(state.get("updatedAt")),
        "active_at": _at(d["last_active"]),
        "app": put.app_version,
    }


@router.put("/me", response_model=Maths10Saved)
async def save_my_progress(
    request: Request,
    response: Response,
    principal: Principal = Depends(_send),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Maths10Saved:
    """Store the student's whole record, if it was based on the version held.

    If-Match: "0" creates the first copy. A version that has moved on is
    refused with 412 (details.version names the current one): fetch, merge,
    send again. No If-Match at all is 428, so that no client can overwrite
    without having read."""
    expected = parse_if_match(request.headers.get("if-match"))
    if expected is None:
        raise VersionRequired(
            'Send If-Match: "<version>" with the version this progress was based on ("0" for none).'
        )
    put, state = await read_body(request)
    student = await _me(principal, db)
    params = write_params(
        put,
        state,
        school_id=active_school_id(principal),
        student_id=str(student.id),
        expected=expected,
    )
    row = (await db.execute(text(_INSERT if expected == 0 else _UPDATE), params)).first()
    if row is None:
        current = (
            await db.execute(
                text("SELECT version FROM maths10_progress WHERE student_id = :s"),
                {"s": str(student.id)},
            )
        ).scalar()
        raise VersionConflict(
            "Your progress has changed on another device. Fetch it, merge and send again.",
            details={"version": current or 0},
        )
    response.headers["ETag"] = f'"{row.version}"'
    return Maths10Saved(version=row.version, updated_at=row.updated_at)


# ---------------------------------------------------------------- staff
_LIST_SQL = """
    SELECT s.id AS student_id,
           trim(concat_ws(' ', s.first_name, s.last_name)) AS name,
           s.admission_no, s.roll_no, s.section_id,
           p.digest, p.updated_at AS synced_at
    FROM students s
    {join} maths10_progress p ON p.student_id = s.id
    {where}
    ORDER BY {order}
    LIMIT :limit
"""


def _row(r, today: date) -> dict:
    return {
        "student_id": str(r["student_id"]),
        "name": r["name"],
        "admission_no": r["admission_no"],
        "roll_no": r["roll_no"],
        "section_id": str(r["section_id"]) if r["section_id"] else None,
        "synced_at": r["synced_at"],
        **student_view(r["digest"], today=today),
    }


@router.get("/students", response_model=list[Maths10StudentRow])
async def class_progress(
    section_id: uuid.UUID | None = Query(
        default=None, description="One class section; omit for every student with progress"
    ),
    limit: int = Query(default=200, ge=1, le=1000),
    _: Principal = Depends(_staff),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[Maths10StudentRow]:
    """Each student's mastery per chapter, last activity, study days in the last
    4 weeks and recent Sunday quizzes. With a section, every pupil in it is
    listed, those who have not started too."""
    if section_id is not None:
        sql = _LIST_SQL.format(
            join="LEFT JOIN",
            where="WHERE s.section_id = :section",
            order="s.roll_no NULLS LAST, name",
        )
        params = {"section": str(section_id), "limit": limit}
    else:
        sql = _LIST_SQL.format(
            join="JOIN", where="", order="p.last_active_at DESC NULLS LAST, name"
        )
        params = {"limit": limit}
    rows = (await db.execute(text(sql), params)).mappings().all()
    today = _today()
    return [Maths10StudentRow(**_row(r, today)) for r in rows]


@router.get("/students/{student_id}", response_model=Maths10StudentDetail)
async def student_progress(
    student_id: uuid.UUID,
    _: Principal = Depends(_staff),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Maths10StudentDetail:
    sql = _LIST_SQL.format(join="LEFT JOIN", where="WHERE s.id = :id", order="name")
    r = (await db.execute(text(sql), {"id": str(student_id), "limit": 1})).mappings().first()
    if r is None:
        raise NotFoundError("Student not found")
    today = _today()
    return Maths10StudentDetail(**_row(r, today), **student_detail(r["digest"], today=today))
