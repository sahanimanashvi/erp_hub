"""Phase 2/3 — the Student-360 feature view.

A single joined picture of a learner, composed from the modules that each hold
one slice of the signal (identity + attendance from ERP, grades from exams, fee
status from payments). v1 pulls on-demand over HTTP — the same token-forwarding,
degrade-gracefully pattern the dashboards use — so it needs no new infra.

A later phase materialises this from the event stream and caches it (so it's
cheap at scale); the RETURNED SHAPE stays the contract every AI feature reads,
so that swap is invisible to callers.
"""
from __future__ import annotations

import asyncio

import httpx

from app.aggregator import _get
from app.settings import AnalyticsSettings

# Attendance statuses that count as "present" for the percentage.
_PRESENT = {"present", "p", "late", "l"}


def _as_list(data) -> list[dict]:
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        return data.get("items") or []
    return []


def _attendance_pct(records: list[dict]) -> float | None:
    if not records:
        return None
    present = sum(1 for r in records if str(r.get("status", "")).lower() in _PRESENT)
    return round(present / len(records) * 100, 1)


def _average_pct(results) -> float | None:
    """Overall percentage across a student's results, the way the report card
    (``buildMarksheet``) computes it: total obtained / total max. An absentee's
    null mark counts as 0 of that paper's max, exactly as on the marksheet.

    This used to read ``/api/erp/exams/summary``, which is a school-wide exam
    *schedule* summary that ignores ``student_id`` and has no per-student average,
    so ``avg_score`` was always null and no learner was ever flagged for grades.
    """
    rows = _as_list(results)
    obtained = 0.0
    maximum = 0.0
    for r in rows:
        try:
            obtained += float(r.get("marks_obtained") or 0)
            maximum += float(r.get("max_marks") or 0)
        except (TypeError, ValueError):
            continue
    if maximum <= 0:
        return None
    return round(obtained / maximum * 100, 1)


async def build_student_360(
    client: httpx.AsyncClient,
    s: AnalyticsSettings,
    token: str,
    student_id: str,
    *,
    student: dict | None = None,
    section_cache: dict[str | None, "asyncio.Future"] | None = None,
) -> dict:
    """Compose the 360 for one student. Every downstream call degrades to empty
    on failure, so a missing module never breaks the profile.

    `student` and `section_cache` exist for the scan in earlywarning.py, which
    builds hundreds of these at once. Both are optional and change nothing about
    the returned shape:

      * `student` skips the identity fetch. The scan has already listed the
        roster and holds the full row, so re-reading each student by id was one
        wasted round trip per student — the single largest cost in the scan.
      * `section_cache` shares the homework summary, which is scoped to a
        SECTION, not a student. Every student in a class was separately asking
        the same question and getting the same answer; this school has 391
        students across 49 sections.

        It caches the in-flight FUTURE, not the result. Caching the result does
        nothing here: the scan starts every profile at once, so all of them
        check the cache before any of them has filled it, and they all miss.
        Storing the future on first ask means the other students in that section
        await the request already running instead of starting their own.
    """
    erp = s.erp_service_url

    # Identity first — the student's section scopes the section-level signals below.
    if student is None:
        student = await _get(client, f"{erp}/api/erp/students/{student_id}", token)
    if not student:
        return {"student_id": student_id, "found": False}
    section_id = student.get("section_id")

    def _homework():
        return _get(
            client, f"{erp}/api/erp/homework/summary", token, {"section_id": section_id}
        )

    if section_cache is None:
        homework_awaitable = _homework()
    else:
        pending = section_cache.get(section_id)
        if pending is None:
            pending = asyncio.ensure_future(_homework())
            section_cache[section_id] = pending
        homework_awaitable = pending

    attendance, exams, fees, homework = await asyncio.gather(
        _get(client, f"{erp}/api/erp/attendance", token, {"student_id": student_id, "limit": 200}),
        _get(client, f"{s.lms_service_url}/api/lms/results/by-student/{student_id}", token),
        _get(client, f"{s.payment_service_url}/api/payments/summary", token, {"student_id": student_id}),
        homework_awaitable,
    )

    name = " ".join(x for x in (student.get("first_name"), student.get("last_name")) if x).strip()
    att_pct = _attendance_pct(_as_list(attendance))
    avg_score = _average_pct(exams)
    fee_due = (fees or {}).get("outstanding") or (fees or {}).get("due") or 0

    # Homework module — section-scoped (the student's class), the granularity the
    # endpoint offers. Joined here as "academic load" context, honestly labelled.
    hw = homework if isinstance(homework, dict) else None
    homework_block = None
    if hw is not None:
        homework_block = {
            "section_scoped": bool(section_id),
            "overdue_tasks": hw.get("overdue_tasks"),
            "pending": hw.get("pending"),
            "submitted": hw.get("submitted"),
            "active": (hw.get("active_homework") or 0) + (hw.get("active_assignments") or 0),
        }

    # ── Risk heuristic (Phase 4 preview): cheap rules over the joined signal ──
    # Per-student signals only (attendance/grade/fees). Section homework is shown
    # as context, not a per-student flag — it would over-flag a whole class.
    flags: list[str] = []
    if att_pct is not None and att_pct < 75:
        flags.append("Low attendance (<75%)")
    if isinstance(avg_score, (int, float)) and avg_score < 40:
        flags.append("Failing average (<40%)")
    try:
        if float(fee_due) > 0:
            flags.append("Fees outstanding")
    except (TypeError, ValueError):
        pass
    risk = "high" if len(flags) >= 2 else "watch" if flags else "ok"

    return {
        "student_id": student_id,
        "found": True,
        "identity": {
            "name": name or student.get("admission_no"),
            "admission_no": student.get("admission_no"),
            "roll_no": student.get("roll_no"),
            "section_id": section_id,
            "status": student.get("status"),
        },
        "attendance": {"percent": att_pct, "records_seen": len(_as_list(attendance))},
        "academics": {"avg_score": avg_score, "homework": homework_block},
        "finance": {"outstanding": fee_due},
        "flags": flags,
        "risk": risk,
        # Provenance: which modules answered, so callers know what's real vs missing.
        "sources": {
            "erp_student": bool(student),
            "attendance": attendance is not None,
            "exams": exams is not None,
            "payments": fees is not None,
            "homework": homework is not None,
        },
    }
