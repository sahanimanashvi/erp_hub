"""AI Engine models — knowledge corpus (RAG), tutor conversations, reports.

All tenant-scoped (RLS). References to ERP/LMS entities (course_id, student_id)
are plain UUIDs — cross-service, no DB FK. FKs WITHIN the AI service are enforced.

``AiDocumentChunk.search_vector`` is a Postgres GENERATED column (see the
migration) and is intentionally NOT mapped here: it is maintained by the database
and read via raw SQL in the retriever, never written by the ORM.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from skolar_common.database import Base
from skolar_common.models import TenantModel
from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship


class AiDocument(TenantModel):
    """A unit of knowledge (syllabus, lesson notes, reference) fed to the tutor."""

    __tablename__ = "ai_documents"

    title: Mapped[str] = mapped_column(String(300), nullable=False)
    # source_type: text | syllabus | lesson | note
    source_type: Mapped[str] = mapped_column(String(16), default="text", nullable=False)
    course_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    # A teacher note from the ERP: which note, class section and subject it is.
    material_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    section_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    subject_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    chunk_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))

    chunks: Mapped[list[AiDocumentChunk]] = relationship(
        back_populates="document", cascade="all, delete-orphan"
    )


class AiDocumentChunk(TenantModel):
    """A retrievable slice of a document. ``search_vector`` lives in the DB only."""

    __tablename__ = "ai_document_chunks"

    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ai_documents.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    ordinal: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)

    document: Mapped[AiDocument] = relationship(back_populates="chunks")


class AiConversation(TenantModel):
    """A tutor chat thread, owned by the asking user."""

    __tablename__ = "ai_conversations"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    course_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))

    messages: Mapped[list[AiMessage]] = relationship(
        back_populates="conversation", cascade="all, delete-orphan"
    )


class AiMessage(TenantModel):
    __tablename__ = "ai_messages"

    conversation_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("ai_conversations.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)  # user | assistant
    content: Mapped[str] = mapped_column(Text, nullable=False)
    # For assistant turns: list of {title, document_id} the answer was grounded in.
    sources: Mapped[list | None] = mapped_column(JSONB)

    conversation: Mapped[AiConversation] = relationship(back_populates="messages")


class AiReport(TenantModel):
    __tablename__ = "ai_reports"

    student_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    student_name: Mapped[str] = mapped_column(String(200), nullable=False)
    kind: Mapped[str] = mapped_column(String(24), default="performance", nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # §11 sign-off: AI output is a draft until a named person approves it.
    # 'draft' is the default so a path that forgets to ask cannot silently
    # publish unreviewed text onto a child's record.
    status: Mapped[str] = mapped_column(String(16), default="draft", nullable=False)
    approved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# Rows the Skolar AI app reports (api/routes/internal_usage.py). That app meters
# and limits its own spend, so these cost nothing here and count against no
# allowance of this server's; they are in the ledger to be seen.
EXTERNAL_PROVIDER = "skolar-ai"


class AiUsage(Base):
    """One row per AI request — the ledger behind cost-per-feature reporting.

    Deliberately NOT a TenantModel: this is an append-only ledger, so an
    ``updated_at`` column would imply rows are edited. Nothing in the service
    updates or deletes a usage row.
    """

    __tablename__ = "ai_usage"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    school_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    feature: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(80), nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    tokens_in: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    tokens_out: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Millionths of a currency unit: per-call cost is far below one paisa, and
    # money in floats drifts once you sum a month of rows.
    cost_micros: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    cached: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    degraded: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # ok | refused | error. A refusal is a row on purpose: "why did AI stop for
    # this school" is answered from here, and only ``ok`` rows count as spend.
    status: Mapped[str] = mapped_column(String(12), default="ok", nullable=False)
    # The refusal's code and message, or the provider error — for the teacher who
    # asks why, and for support.
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_id: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AiChatTrial(Base):
    """How many assistant chats one PERSON has spent in one portal.

    The free trial is four chats per portal, counted for the life of the
    account rather than per day — the fifth question is the upgrade prompt, and
    a limit that reset overnight would never produce one.

    ``identity`` is deliberately not ``user_id``. Every phone that installs the
    demo APK signs into the SAME seeded portal account (student@demo…), so the
    portal's user id is one value shared by everybody and useless as a meter.
    It is instead the subject of the identity token minted when the person
    signed in with their own Google account at the gate — unique per human, and
    verified server-side, so it cannot be spoofed by editing a header. Web
    portals, where people sign in as themselves, fall back to the portal user
    id; see ``app.trial.identity_of``.

    NOT a TenantModel: rows are keyed by an identity that exists ABOVE any one
    school, and are written on a path that must work before a school is chosen.
    RLS still applies on ``school_id`` — see the migration.
    """

    __tablename__ = "ai_chat_trials"
    __table_args__ = (
        UniqueConstraint("school_id", "identity", "persona", name="uq_ai_trial_identity"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    school_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    # The person, not the login. See the class docstring.
    identity: Mapped[str] = mapped_column(String(200), nullable=False)
    # Which portal's assistant — student | teacher | principal | parent | admin.
    # The trial is per portal, so a teacher trying the student view gets its own
    # four rather than spending the ones they used as a teacher.
    persona: Mapped[str] = mapped_column(String(16), nullable=False)
    used: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # "free" until someone converts. Anything else lifts the cap; the value is
    # the plan they are on, so a later paid tier needs no new column.
    plan: Mapped[str] = mapped_column(String(24), default="free", nullable=False)
    # What the person signed in as, for following up on a lead. Never used as
    # the meter key: an email is editable by its owner, the token subject isn't.
    email: Mapped[str | None] = mapped_column(String(320))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class AiUpgradeLead(Base):
    """Someone who hit the trial wall and asked to carry on.

    Both buttons on the paywall land here — ``intent`` says which — so "how many
    people wanted a demo this week" is a query rather than an inbox. Deliberately
    plain contact capture: no payment is taken at this gate yet, and a lead that
    is never followed up is worth more than a checkout that is never finished.
    """

    __tablename__ = "ai_upgrade_leads"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    school_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    identity: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    persona: Mapped[str] = mapped_column(String(16), nullable=False)
    # "demo" | "plus" — which button they pressed.
    intent: Mapped[str] = mapped_column(String(16), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    phone: Mapped[str] = mapped_column(String(32), nullable=False)
    email: Mapped[str | None] = mapped_column(String(320))
    school_name: Mapped[str | None] = mapped_column(String(200))
    note: Mapped[str | None] = mapped_column(Text)
    # new | contacted | converted | dropped
    status: Mapped[str] = mapped_column(String(16), default="new", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AiTutorFile(TenantModel):
    """A student's own page or photo for the AI teacher (migration 0006).

    Private to the student who uploaded it: never shared, never indexed.
    ``file_ref`` is whatever ``skolar_common.storage.store_upload`` returned.
    """

    __tablename__ = "ai_tutor_files"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    file_type: Mapped[str] = mapped_column(String(100), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    file_ref: Mapped[str] = mapped_column(Text, nullable=False)
