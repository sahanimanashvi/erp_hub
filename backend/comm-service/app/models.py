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

# ---------------------------------------------------------------------------
# Marketing — the public website's demo requests and its visit log.
#
# Platform-level, not tenant-scoped: a school that fills in the demo form is
# not a tenant yet, and a visit to skolarbot.com belongs to no school. Both
# tables are therefore plain ``Base`` (no RLS) and are read only by the
# super-admin's Marketing page.
# ---------------------------------------------------------------------------
from skolar_common.database import Base  # noqa: E402  (grouped with its tables)
from sqlalchemy import BigInteger, func  # noqa: E402
from sqlalchemy.dialects.postgresql import JSONB  # noqa: E402


class MarketingLead(Base):
    """One demo request from the website — until now this only existed as an
    email, so "how many demo requests this month" had no answer."""

    __tablename__ = "marketing_leads"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(254), nullable=False)
    school: Mapped[str] = mapped_column(String(200), nullable=False)
    phone: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    whatsapp_consent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Where the request came from — the page, the referring site and the campaign
    # tags the visitor first arrived with. All optional; the old form sends none.
    source_path: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    referrer: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    utm_source: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    utm_medium: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    utm_campaign: Mapped[str] = mapped_column(String(150), nullable=False, default="")
    utm_content: Mapped[str] = mapped_column(String(150), nullable=False, default="")
    fbclid: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    visitor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="", index=True)
    emailed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    inbox: Mapped[str] = mapped_column(String(300), nullable=False, default="")


class SiteEvent(Base):
    """One thing a visitor did on skolarbot.com: a page view, a demo request, an
    APK download… Sent by the site's own tracker alongside the GTM push, so the
    marketing page can answer "how many visitors" without a Google API key."""

    __tablename__ = "site_events"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
    event: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    path: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    referrer_host: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    utm_source: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    utm_medium: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    utm_campaign: Mapped[str] = mapped_column(String(150), nullable=False, default="")
    # A random id the browser keeps in localStorage. Not a person, not a cookie
    # the server sets — enough to count "visitors" and "sessions", nothing more.
    visitor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="", index=True)
    session_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    device: Mapped[str] = mapped_column(String(16), nullable=False, default="")
    props: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)


from sqlalchemy import LargeBinary  # noqa: E402


class BlogSection(Base):
    """A section of the skolarbot.com blog ("Product updates", "For principals"…).
    Platform content, not a tenant's: no school_id, no RLS."""

    __tablename__ = "blog_sections"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class BlogPost(Base):
    """One blog article. The body is Markdown, rendered by the website."""

    __tablename__ = "blog_posts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    excerpt: Mapped[str] = mapped_column(String(400), nullable=False, default="")
    body: Mapped[str] = mapped_column(Text, nullable=False, default="")
    section_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("blog_sections.id", ondelete="SET NULL"), nullable=True, index=True)
    cover_image: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    author_name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    author_role: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    tags: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="draft", index=True)  # draft | published
    featured: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    # Which signed-in writer created the post and who saved it last. The byline is
    # author_name; these say who actually did it. The email is kept beside the id
    # so the editor can name them even after the writer has been removed.
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    created_by_email: Mapped[str] = mapped_column(String(320), nullable=False, default="")
    updated_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    updated_by_email: Mapped[str] = mapped_column(String(320), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)


class BlogImage(Base):
    """An image uploaded from the blog editor (cover or inline), served at
    /api/blog/images/{id}. Kept in the database so the blog needs no file store."""

    __tablename__ = "blog_images"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    content_type: Mapped[str] = mapped_column(String(40), nullable=False)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class BlogWriter(Base):
    """A login allowed into the blog editor (/blog-admin) and nothing else it does
    not already have. The super admin adds and removes writers; removing one takes
    effect on their next request, because the editor checks this table every time.
    Their posts stay."""

    __tablename__ = "blog_writers"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    added_by: Mapped[str] = mapped_column(String(320), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class BlogSubscriber(Base):
    """An email address left in the blog's "Stay updated" box. Platform content,
    no school_id, no RLS. Stored lower-cased, once per address. Nothing mails
    these yet: the super admin sees and exports them from the blog editor."""

    __tablename__ = "blog_subscribers"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(320), nullable=False, unique=True)
    source_path: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class PortalVisitor(Base):
    """Who a visitor said they are in the "who's visiting?" pop-up on a portal page
    (/app, /staff, /student, /parent, /super-admin). Platform-level like the
    leads: the visitor may have no account, so no school_id and no RLS. One row
    per answer, read only by the marketing page behind its access key."""

    __tablename__ = "portal_visitors"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    # One of email or phone is given; the other stays empty.
    email: Mapped[str] = mapped_column(String(254), nullable=False, default="")
    phone: Mapped[str] = mapped_column(String(20), nullable=False, default="")
    # principal | teacher | parent | other
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="")
    portal: Mapped[str] = mapped_column(String(20), nullable=False)
    path: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    visitor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")


class BlogExitFeedback(Base):
    """Why a reader left a blog post: the reason picked in the form that opens
    when they go back from /blog/{slug}, and anything they typed. Platform
    content like the rest of the blog — no school_id, no RLS."""

    __tablename__ = "blog_exit_feedback"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
    post_slug: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    reason: Mapped[str] = mapped_column(String(32), nullable=False)
    detail: Mapped[str] = mapped_column(Text, nullable=False, default="")
    visitor_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
