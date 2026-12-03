"""Communication models — announcements, direct messages, notifications.

Tenant-scoped (RLS). User references are plain UUIDs (cross-service, no DB FK).
FKs within the service (message -> conversation) are enforced.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from skolar_common.models import TenantModel
from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship


class Announcement(TenantModel):
    """A broadcast message. Pull-based: recipients query what targets them."""

    __tablename__ = "announcements"

    author_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    # audience_type: school (everyone) | role (a single role)
    audience_type: Mapped[str] = mapped_column(String(12), default="school", nullable=False)
    audience_value: Mapped[str | None] = mapped_column(String(32))  # role name when type=role
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Display window. NULL at either end means "no bound" — the announcement is
    # visible from the start / for ever, which is how every notice behaved before
    # the Notice Board's dates were given somewhere to live.
    starts_on: Mapped[date | None] = mapped_column(Date)
    ends_on: Mapped[date | None] = mapped_column(Date)


class Conversation(TenantModel):
    """A 1:1 thread. participant_a/participant_b are stored sorted so a pair maps
    to exactly one conversation."""

    __tablename__ = "conversations"
    __table_args__ = (
        UniqueConstraint("participant_a", "participant_b", name="uq_conversation_pair"),
    )

    participant_a: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    participant_b: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    last_message_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Each participant's own view of the thread (migration 0011): _a is
    # participant_a's, _b participant_b's. Archived hides it from their list until
    # the other side writes again; muted rings no bell; unread is "mark as unread".
    archived_a: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    archived_b: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    muted_a: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    muted_b: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    unread_a: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    unread_b: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # blocked_a: participant_a has blocked participant_b (migration 0013). While
    # either is set nobody can send in the thread; the history stays readable.
    blocked_a: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    blocked_b: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    messages: Mapped[list[Message]] = relationship(
        back_populates="conversation", cascade="all, delete-orphan"
    )


class Message(TenantModel):
    __tablename__ = "messages"

    conversation_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    sender_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Files sent with it: [{name, type, size, ref}] (migration 0011).
    attachments: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    conversation: Mapped[Conversation] = relationship(back_populates="messages")


class MessageReport(TenantModel):
    """Someone in a 1:1 thread reports the other person to the principal (0013).

    ``evidence`` is a copy of the reported message(s) taken at report time —
    [{message_id, sender_id, body, created_at}] — so an edit or delete afterwards
    does not take it out of the principal's view. ``status`` moves
    open -> reviewed | dismissed by a person, who is recorded.
    """

    __tablename__ = "message_reports"

    conversation_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False,
    )
    message_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    reporter_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    reported_user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    reason: Mapped[str] = mapped_column(String(24), nullable=False)
    note: Mapped[str | None] = mapped_column(Text)
    evidence: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    status: Mapped[str] = mapped_column(String(12), default="open", nullable=False)
    resolution_note: Mapped[str | None] = mapped_column(Text)
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Notification(TenantModel):
    """A personal feed item for one user (e.g. 'new message')."""

    __tablename__ = "notifications"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(24), default="info", nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str | None] = mapped_column(Text)
    reference_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class TeacherFeedback(TenantModel):
    """Feedback a parent or student leaves about a teacher.

    ``teacher_id`` and ``submitted_by`` are plain UUIDs: staff live in
    erp-service and users in auth-service, so there is no FK to enforce here.

    Kept deliberately small — a rating, an optional comment, and whether the
    school has dealt with it. Feedback about a person is sensitive, so there is
    no free-form "score" beyond the 1-5 rating and nothing is auto-published:
    ``status`` moves new -> reviewed | dismissed by a human.
    """

    __tablename__ = "teacher_feedback"

    teacher_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    submitted_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # Who is speaking — shapes how staff should read the comment.
    submitter_role: Mapped[str] = mapped_column(String(16), default="parent", nullable=False)
    # 1-5. Validated in the schema; stored as a plain int.
    rating: Mapped[int] = mapped_column(Integer, nullable=False)
    category: Mapped[str] = mapped_column(String(32), default="general", nullable=False)
    comment: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(12), default="new", nullable=False)
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OutboundMessage(TenantModel):
    """One row per send from the portal's communication screens.

    The delivery itself is a notification per recipient (see
    ``skolar_common.notify``); this is the ledger that says it happened — the
    channel, who it was addressed to, how many people it reached, and what the
    outbound provider did with it. A school that cannot answer "was the fee
    reminder actually sent?" has no communication module, only a compose box.
    """

    __tablename__ = "outbound_messages"

    sent_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # sms | email | app | whatsapp | diary
    channel: Mapped[str] = mapped_column(String(16), nullable=False)
    # school | role | section — the same vocabulary announcements use, plus a
    # section for anything addressed to one class.
    audience_type: Mapped[str] = mapped_column(String(16), default="school", nullable=False)
    audience_value: Mapped[str | None] = mapped_column(String(64))
    audience_label: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    template: Mapped[str | None] = mapped_column(String(120))
    subject: Mapped[str | None] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text, nullable=False)
    recipient_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    delivered_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # not_configured | sent | partial | failed — recorded, never inferred.
    provider_status: Mapped[str] = mapped_column(String(24), default="not_configured", nullable=False)
    provider_detail: Mapped[str | None] = mapped_column(Text)
