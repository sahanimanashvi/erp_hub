"""Pydantic contracts for comm-service."""

from __future__ import annotations

import base64
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator, model_validator
from skolar_common.storage import decode_upload

from app import notice_html


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---- Announcements ----
def _check_window(model):
    """A display window that ends before it starts is never what was meant.

    The API used to take it (201) and the notice then matched no day at all, so
    it was filed and invisible with nothing to say why. Rejecting it is the only
    reading that can be acted on.
    """
    starts, ends = model.starts_on, model.ends_on
    if starts and ends and ends < starts:
        raise ValueError("End date must be on or after the start date")
    return model


def _clean_body(v: str | None) -> str | None:
    """A rich notice body keeps only the allowed tags (app/notice_html.py), and
    one with no words in it - the editor's empty paragraph - is not a notice
    (Principal BUG-359)."""
    if v is None or not notice_html.is_html(v):
        return v
    cleaned = notice_html.sanitize(v)
    if not notice_html.has_content(cleaned):
        raise ValueError("The notice has no text")
    return cleaned


class AnnouncementCreate(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    body: str = Field(min_length=1)
    audience_type: str = Field(default="school", pattern=r"^(school|role)$")
    audience_value: str | None = Field(default=None, max_length=32)
    is_pinned: bool = False
    # Optional display window. Omit either end for "no bound".
    starts_on: date | None = None
    ends_on: date | None = None

    clean_body = field_validator("body")(_clean_body)

    @model_validator(mode="after")
    def _window_is_ordered(self) -> "AnnouncementCreate":
        return _check_window(self)


class AnnouncementUpdate(BaseModel):
    """Partial edit. Every field is optional; only what is sent is changed.

    `audience_value` is nullable on purpose — clearing it is meaningful when the
    audience switches back to school-wide — so "not sent" is distinguished from
    "sent as null" by model_dump(exclude_unset=True) at the route.
    """

    title: str | None = Field(default=None, min_length=2, max_length=200)
    body: str | None = Field(default=None, min_length=1)
    audience_type: str | None = Field(default=None, pattern=r"^(school|role)$")
    audience_value: str | None = Field(default=None, max_length=32)
    is_pinned: bool | None = None
    starts_on: date | None = None
    ends_on: date | None = None

    clean_body = field_validator("body")(_clean_body)

    @model_validator(mode="after")
    def _window_is_ordered(self) -> "AnnouncementUpdate":
        return _check_window(self)


class AnnouncementOut(ORMModel):
    id: str
    author_id: str
    title: str
    body: str
    audience_type: str
    audience_value: str | None
    is_pinned: bool
    starts_on: date | None = None
    ends_on: date | None = None
    created_at: datetime

    @computed_field  # type: ignore[prop-decorator]
    @property
    def body_text(self) -> str:
        """The notice's words without its formatting, for a client that shows
        text only (the Android app, a text message)."""
        return notice_html.plain_text(self.body)


# ---- Conversations & messages ----
class ConversationStart(BaseModel):
    recipient_user_id: str


class ConversationOut(ORMModel):
    id: str
    participant_a: str
    participant_b: str
    last_message_at: datetime | None
    created_at: datetime

    # Who the OTHER person in this thread is, for the list and the header.
    # A conversation stores two user_ids and nothing else, so every portal
    # looked the name up in its contact list — the list of people you may
    # START a thread with. A teacher's does not include students (deliberately:
    # it is also the authorisation rule), so a student who wrote to their
    # teacher appeared as "School member", and two of them were two identical
    # rows with no way to tell who had written (COM-091). Resolved here
    # instead: you can always be told the name of someone you are already
    # talking to, whoever may start the conversation.
    other_name: str | None = None
    other_role: str | None = None
    # The list's preview and badges (Parent BUG-060, 063, 065, 067, 068): the
    # last message as a line of text, whose it was, how many of theirs are
    # unread, and the caller's own archive / mute / marked-unread flags.
    last_message: str | None = None
    last_sender_id: str | None = None
    unread: int = 0
    archived: bool = False
    muted: bool = False
    # When the other person was last on Skolar, if known (Teacher BUG-022);
    # the portals read "Online" inside presence.ONLINE_WINDOW.
    other_last_seen: datetime | None = None
    marked_unread: bool = False
    # Block (migration 0013): ``blocked`` is "I blocked them"; ``can_send`` is
    # False while either side has blocked the other, so the composer can say so
    # instead of failing on send.
    blocked: bool = False
    can_send: bool = True


#: What a message may carry: photos and PDFs, a few at a time, each kept small.
ATTACHMENT_TYPES = {"image/jpeg", "image/png", "image/webp", "application/pdf"}
ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024
ATTACHMENTS_PER_MESSAGE = 3
#: The first bytes each allowed type starts with. Checked so a file is the type
#: it says it is: the declared type is what the other side's browser is told.
_MAGIC = {
    "image/jpeg": bytes.fromhex("ffd8ff"),
    "image/png": bytes.fromhex("89504e470d0a1a0a"),
}


def _matches_type(data: bytes, content_type: str) -> bool:
    if content_type == "image/webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if content_type == "application/pdf":
        # A PDF may carry a few junk bytes before its header; readers allow 1 KB.
        return b"%PDF-" in data[:1024]
    magic = _MAGIC.get(content_type)
    return magic is not None and data.startswith(magic)


class AttachmentIn(BaseModel):
    file_name: str = Field(min_length=1, max_length=200)
    content_type: str
    # A 5 MB file is ~6.7 M base64 characters; the cap refuses a body far past
    # that before anything decodes it.
    data_b64: str = Field(min_length=1, max_length=(ATTACHMENT_MAX_BYTES // 3 + 1) * 4 + 128)

    @field_validator("content_type")
    @classmethod
    def _type(cls, v: str) -> str:
        v = (v or "").strip().lower()
        if v not in ATTACHMENT_TYPES:
            raise ValueError("Only photos (JPG, PNG, WebP) and PDFs can be sent.")
        return v

    @field_validator("data_b64")
    @classmethod
    def _size(cls, v: str) -> str:
        # Strictly base64, non-empty, within 5 MB. This used to check only the
        # length, so a URL sent as "data_b64" was stored as the attachment's
        # reference and fetched by the server when the file was opened (SSRF).
        try:
            raw, _data = decode_upload(v, max_bytes=ATTACHMENT_MAX_BYTES)
        except ValueError as exc:
            if "larger" in str(exc):
                raise ValueError("A file can be at most 5 MB.") from exc
            raise ValueError("The file did not arrive whole. Try attaching it again.") from exc
        return raw

    @model_validator(mode="after")
    def _is_what_it_says(self) -> AttachmentIn:
        head = base64.b64decode(self.data_b64[:2048])
        if not _matches_type(head, self.content_type):
            raise ValueError("That file is not the photo or PDF it says it is.")
        return self


class MessageCreate(BaseModel):
    body: str = Field(default="", max_length=4000)
    attachments: list[AttachmentIn] = Field(default_factory=list, max_length=ATTACHMENTS_PER_MESSAGE)

    @model_validator(mode="after")
    def _something(self) -> MessageCreate:
        if not self.body.strip() and not self.attachments:
            raise ValueError("Write a message or attach a file.")
        return self


class MessageEdit(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


class ConversationPrefs(BaseModel):
    archived: bool | None = None
    muted: bool | None = None
    unread: bool | None = None
    blocked: bool | None = None


#: Why a message is reported. Short keys; the portals and the app word them.
REPORT_REASONS = ("harassment", "inappropriate", "spam", "other")


class MessageReportCreate(BaseModel):
    """Report the other person in a thread to the school's principal.

    ``message_id`` names one message of theirs; without it the report is about
    the chat, and its most recent messages are kept as the evidence. ``block``
    blocks them in the same step."""

    reason: str = Field(pattern="^(" + "|".join(REPORT_REASONS) + ")$")
    note: str | None = Field(default=None, max_length=1000)
    message_id: str | None = None
    block: bool = False


class ReportedMessage(BaseModel):
    message_id: str
    sender_id: str
    body: str
    created_at: datetime | None = None


class MessageReportOut(BaseModel):
    id: str
    conversation_id: str
    message_id: str | None = None
    reporter_id: str
    reporter_name: str | None = None
    reporter_role: str | None = None
    reported_user_id: str
    reported_name: str | None = None
    reported_role: str | None = None
    reason: str
    note: str | None = None
    evidence: list[ReportedMessage] = Field(default_factory=list)
    status: str
    resolution_note: str | None = None
    resolved_by: str | None = None
    resolved_at: datetime | None = None
    created_at: datetime
    # Earlier reports about the same person, for "is this a pattern".
    prior_reports: int = 0


class MessageReportUpdate(BaseModel):
    status: str = Field(pattern="^(open|reviewed|dismissed)$")
    resolution_note: str | None = Field(default=None, max_length=1000)


class AttachmentOut(BaseModel):
    index: int
    name: str
    type: str
    size: int


class MessageOut(ORMModel):
    id: str
    conversation_id: str
    sender_id: str
    body: str
    read_at: datetime | None
    created_at: datetime
    attachments: list[AttachmentOut] = Field(default_factory=list)
    edited_at: datetime | None = None
    deleted_at: datetime | None = None


# ---- Notifications ----
class NotificationOut(ORMModel):
    id: str
    kind: str
    title: str
    body: str | None
    reference_id: str | None
    read_at: datetime | None
    created_at: datetime


class UnreadCount(BaseModel):
    unread: int


class Ok(BaseModel):
    ok: bool = True


# ---- Teacher feedback ----
class TeacherFeedbackCreate(BaseModel):
    teacher_id: str
    rating: int = Field(ge=1, le=5)
    # Who is speaking — shapes how staff read the comment.
    submitter_role: str = Field(default="parent", pattern="^(parent|student)$")
    category: str = Field(default="general", pattern="^(general|teaching|communication|fairness|support)$")
    comment: str | None = Field(default=None, max_length=2000)


class TeacherFeedbackUpdate(BaseModel):
    """Only the review state is editable — the feedback itself is not rewritten."""

    status: str = Field(pattern="^(new|reviewed|dismissed)$")


class TeacherFeedbackOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    teacher_id: str
    submitted_by: str | None
    submitter_role: str
    rating: int
    category: str
    comment: str | None
    status: str
    reviewed_by: str | None
    reviewed_at: datetime | None
    created_at: datetime


class TeacherRating(BaseModel):
    teacher_id: str
    count: int
    average: float


class TeacherFeedbackSummary(BaseModel):
    total: int
    new_count: int
    reviewed_count: int
    dismissed_count: int
    average_rating: float
    by_teacher: list[TeacherRating]


# ---- Outbound messages (the portal's send screens) ----
#: The longest message a send may carry. A send goes to every address on file
#: for its audience, so an unbounded body was an unbounded bill: an SMS is
#: charged per 160-character part and a WhatsApp text stops at 4,096. This is
#: room for a long e-mail; a body past it is refused, not cut.
OUTBOUND_BODY_MAX = 5000


class OutboundSend(BaseModel):
    """A send from one of the communication screens.

    ``body`` is ``min_length=1`` after stripping: an empty message still costs
    the school an SMS and tells the reader nothing, so it is refused here rather
    than fanned out to 361 people. The screens block it too — this is the half
    that cannot be bypassed from a console. It is capped at
    ``OUTBOUND_BODY_MAX`` for the same reason.
    """

    channel: str = Field(pattern=r"^(sms|email|app|whatsapp|diary)$")
    # Which automatic notification this send IS, when it is one. Names a row in
    # Configuration > Enable/Disable Auto Notification; absent for a message a
    # person composed, which no switch may silence.
    event: str | None = Field(default=None, max_length=32)
    # students: these students and their guardians; staff: these employees.
    audience_type: str = Field(default="school", pattern=r"^(school|role|section|students|staff)$")
    audience_value: str | None = Field(default=None, max_length=64)
    # Record ids for the ``students`` / ``staff`` audiences (student or staff ids, not logins).
    ids: list[str] = Field(default_factory=list, max_length=5000)
    audience_label: str = Field(default="", max_length=160)
    template: str | None = Field(default=None, max_length=120)
    subject: str | None = Field(default=None, max_length=200)
    body: str = Field(min_length=1)
    # E-mail / SMS only: refuse the send, rather than deliver it to the app
    # alone, when this server has no provider for the channel. Employee
    # Communication sends with it: an e-mail there that "went" with no mail
    # server was a send that pretended (sheet round 11, BUG-158). Off by
    # default, so every other screen behaves as before.
    require_channel: bool = False

    @model_validator(mode="after")
    def _body_has_content(self) -> "OutboundSend":
        if not (self.body or "").strip():
            raise ValueError("Message body is required")
        if len(self.body) > OUTBOUND_BODY_MAX:
            raise ValueError(f"The message is too long: keep it under {OUTBOUND_BODY_MAX:,} characters.")
        if self.audience_type in ("role", "section") and not (self.audience_value or "").strip():
            raise ValueError("Select who this message is for")
        if self.audience_type in ("students", "staff") and not self.ids:
            raise ValueError("Select who this message is for")
        return self


class OutboundMessageOut(ORMModel):
    id: str
    sent_by: str | None
    channel: str
    audience_type: str
    audience_value: str | None
    audience_label: str
    template: str | None
    subject: str | None
    body: str
    recipient_count: int
    delivered_count: int
    provider_status: str
    provider_detail: str | None
    created_at: datetime
