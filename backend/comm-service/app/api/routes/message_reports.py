"""Report a message to the principal, and the principal's queue of reports.

Apple's App Review guideline 1.2 (user-generated content) asks an app where
people message each other for three things: a way to report offensive content,
a way to block abusive users, and someone who acts on the reports. Blocking is
a per-participant flag on the thread (message_actions.set_prefs,
message_view.send_problem); this module is the other two.

* Either person in a 1:1 thread may report the other: one message of theirs, or
  the chat as a whole. The report keeps a copy of the messages it is about, so
  an edit or a delete afterwards cannot take them out of the principal's view.
  It can block the person in the same step.
* The school's principals get a bell notification, and only principals (and the
  platform admin) can read or close reports. Not COMM_ANNOUNCE: teachers hold
  that, and a teacher must not read reports made about them.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query, status
from skolar_common.exceptions import AppError, ForbiddenError, NotFoundError
from skolar_common.notify import members_of_school, notify_users
from skolar_common.pagination import Page, PaginationParams
from skolar_common.rbac import Permission, Principal, Role
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import presence
from app.api.deps import active_school_id, get_tenant_db, require, require_roles
from app.api.routes.messages import _load_conversation, _names_for
from app.message_view import side
from app.models import Message, MessageReport
from app.repositories import ConversationRepository, MessageReportRepository
from app.schemas import MessageReportCreate, MessageReportOut, MessageReportUpdate, ReportedMessage

_msg = require(Permission.COMM_MESSAGE)
_review = require_roles(Role.PRINCIPAL, Role.SUPERADMIN)

router = APIRouter(prefix="/api/comm", tags=["message-reports"])

#: How many of the thread's latest messages a report about the whole chat keeps.
CHAT_EVIDENCE = 10

REASON_LABELS = {
    "harassment": "Bullying or harassment",
    "inappropriate": "Inappropriate content",
    "spam": "Spam",
    "other": "Something else",
}


def _evidence(rows) -> list[dict]:
    """The copy a report keeps: oldest first, deleted messages left out (their
    text is already gone)."""
    out = []
    for m in sorted(rows, key=lambda r: r.created_at):
        if m.deleted_at is not None:
            continue
        out.append({
            "message_id": str(m.id), "sender_id": str(m.sender_id), "body": m.body or "",
            "created_at": m.created_at.isoformat() if m.created_at else None,
        })
    return out


@router.post("/conversations/{conversation_id}/report", response_model=MessageReportOut,
             status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(presence.touching(_msg))])
async def report_conversation(
    conversation_id: str,
    body: MessageReportCreate,
    principal: Principal = Depends(_msg),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageReportOut:
    """Report the other person in this thread to the school's principal."""
    me = str(principal.user_id)
    conv = await _load_conversation(db, conversation_id, me)
    them = str(conv.participant_b if str(conv.participant_a) == me else conv.participant_a)

    if body.message_id:
        try:
            mid = uuid.UUID(body.message_id)
        except ValueError as exc:
            raise NotFoundError("Message not found") from exc
        msg = await db.get(Message, mid)
        if msg is None or msg.conversation_id != conv.id:
            raise NotFoundError("Message not found")
        if str(msg.sender_id) != them:
            raise ForbiddenError("You can only report a message the other person sent.")
        if msg.deleted_at is not None:
            raise AppError("That message was deleted, so there is nothing left to report.")
        rows = [msg]
    else:
        rows = list((await db.execute(
            select(Message).where(Message.conversation_id == conv.id)
            .order_by(Message.created_at.desc()).limit(CHAT_EVIDENCE)
        )).scalars())
        if not any(str(m.sender_id) == them and m.deleted_at is None for m in rows):
            raise AppError("They have not sent you anything to report yet.")

    school_id = active_school_id(principal)
    report = await MessageReportRepository(db).create(
        school_id=school_id, conversation_id=conv.id,
        message_id=uuid.UUID(body.message_id) if body.message_id else None,
        reporter_id=me, reported_user_id=them, reason=body.reason,
        note=(body.note or "").strip() or None, evidence=_evidence(rows), status="open",
    )
    if body.block:
        await ConversationRepository(db).update(conv, **{f"blocked_{side(conv, me)}": True})

    names = await _names_for(db, {me, them})
    reported = (names.get(them) or (None, None))[0] or "a school member"
    principals = await members_of_school(db, school_id, Role.PRINCIPAL.value)
    await notify_users(
        db, school_id=school_id, user_ids=principals, kind="message_report",
        title="A message was reported",
        body=f"{REASON_LABELS.get(body.reason, body.reason)}: a message from {reported}.",
        reference_id=report.id, exclude=me, email_sms=False,
    )
    return _out(report, names, prior=0)


def _out(r: MessageReport, names: dict[str, tuple[str, str]], prior: int) -> MessageReportOut:
    rep_name, rep_role = names.get(str(r.reporter_id), (None, None))
    who_name, who_role = names.get(str(r.reported_user_id), (None, None))
    return MessageReportOut(
        id=str(r.id), conversation_id=str(r.conversation_id),
        message_id=str(r.message_id) if r.message_id else None,
        reporter_id=str(r.reporter_id), reporter_name=rep_name, reporter_role=rep_role,
        reported_user_id=str(r.reported_user_id), reported_name=who_name, reported_role=who_role,
        reason=r.reason, note=r.note,
        evidence=[ReportedMessage(**e) for e in (r.evidence or [])],
        status=r.status, resolution_note=r.resolution_note,
        resolved_by=str(r.resolved_by) if r.resolved_by else None, resolved_at=r.resolved_at,
        created_at=r.created_at, prior_reports=prior,
    )


async def _priors(db: AsyncSession, rows: list[MessageReport]) -> dict[str, int]:
    """How many reports each reported person has had before each report."""
    ids = list({r.reported_user_id for r in rows})
    if not ids:
        return {}
    all_reports = (await db.execute(
        select(MessageReport.id, MessageReport.reported_user_id, MessageReport.created_at)
        .where(MessageReport.reported_user_id.in_(ids))
    )).all()
    out: dict[str, int] = {}
    for r in rows:
        out[str(r.id)] = sum(
            1 for x in all_reports
            if x.reported_user_id == r.reported_user_id and x.created_at < r.created_at
        )
    return out


@router.get("/message-reports", response_model=Page[MessageReportOut])
async def list_reports(
    pg: PaginationParams = Depends(),
    status_filter: str | None = Query(None, alias="status"),
    _: Principal = Depends(_review),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> Page[MessageReportOut]:
    """The school's reports, newest first. ``?status=open`` is the queue."""
    stmt = select(MessageReport)
    if status_filter:
        stmt = stmt.where(MessageReport.status == status_filter)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = list((await db.scalars(
        stmt.order_by(MessageReport.created_at.desc()).limit(pg.limit).offset(pg.offset)
    )).all())
    people = {str(r.reporter_id) for r in rows} | {str(r.reported_user_id) for r in rows}
    for r in rows:
        people |= {str(e.get("sender_id")) for e in (r.evidence or []) if e.get("sender_id")}
    names = await _names_for(db, people)
    priors = await _priors(db, rows)
    items = [_out(r, names, priors.get(str(r.id), 0)) for r in rows]
    return Page.create(items, total=total, params=pg)


@router.get("/message-reports/open-count")
async def open_count(
    _: Principal = Depends(_review),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    n = await db.scalar(
        select(func.count()).select_from(MessageReport).where(MessageReport.status == "open")
    )
    return {"open": int(n or 0)}


@router.patch("/message-reports/{report_id}", response_model=MessageReportOut)
async def resolve_report(
    report_id: str,
    body: MessageReportUpdate,
    principal: Principal = Depends(_review),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageReportOut:
    """Mark a report reviewed or dismissed (or open it again), with a note."""
    repo = MessageReportRepository(db)
    row = await repo.get(report_id)
    if row is None:
        raise NotFoundError("Report not found")
    closing = body.status != "open"
    row = await repo.update(
        row, status=body.status,
        resolution_note=(body.resolution_note or "").strip() or None,
        resolved_by=principal.user_id if closing else None,
        resolved_at=datetime.now(UTC) if closing else None,
    )
    names = await _names_for(db, {str(row.reporter_id), str(row.reported_user_id)})
    priors = await _priors(db, [row])
    return _out(row, names, priors.get(str(row.id), 0))
