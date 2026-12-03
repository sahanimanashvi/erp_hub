"""Pydantic contracts for ai-service."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class AssistantAsk(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    persona: str = "student"
    conversation_id: str | None = None


class TrialQuota(BaseModel):
    """The caller's standing in this portal's free trial, sent with every answer.

    Shipped on EVERY reply, not only the one that gets refused, so the widget can
    say "1 question left" before the wall instead of at it — a limit that only
    announces itself once it has already blocked you reads as a bug.
    """

    used: int
    limit: int
    remaining: int          # -1 when the plan has no ceiling
    locked: bool            # True when this reply is the upgrade prompt
    plan: str = "free"
    unlimited: bool = False


class AssistantAnswer(BaseModel):
    conversation_id: str
    answer: str
    quota: TrialQuota | None = None


class UpgradeLeadIn(BaseModel):
    """Someone who hit the wall and pressed Book a demo / Get Plus."""

    intent: Literal["demo", "plus"] = "demo"
    name: str = Field(min_length=1, max_length=200)
    phone: str = Field(min_length=5, max_length=32)
    email: str | None = Field(default=None, max_length=320)
    school_name: str | None = Field(default=None, max_length=200)
    note: str | None = Field(default=None, max_length=2000)
    persona: str = "student"


class LeadAck(BaseModel):
    """Acknowledgement for a captured lead. Not ``MessageOut`` — that one is a
    chat message, and reusing it here would put a lead behind a schema that
    demands an id, a role and a timestamp it does not have."""

    ok: bool = True
    message: str


# ---- Provider status ----
class ProviderInfo(BaseModel):
    provider: str          # "anthropic" | "mock"
    model: str
    live: bool             # True when a real LLM key is configured


# ---- Knowledge documents (RAG corpus) ----
class DocumentCreate(BaseModel):
    title: str = Field(min_length=2, max_length=300)
    content: str = Field(min_length=1)
    source_type: str = Field(default="text", pattern=r"^(text|syllabus|lesson|note)$")
    course_id: str | None = None


class DocumentOut(ORMModel):
    id: str
    title: str
    source_type: str
    course_id: str | None
    chunk_count: int
    created_at: datetime


# ---- AI Tutor ----
class TutorAsk(BaseModel):
    question: str = Field(min_length=2, max_length=2000)
    course_id: str | None = None
    conversation_id: str | None = None


class Source(BaseModel):
    title: str
    document_id: str


class TutorAnswer(BaseModel):
    conversation_id: str
    answer: str
    sources: list[Source]
    grounded: bool          # True when course material was retrieved


class ConversationOut(ORMModel):
    id: str
    title: str
    course_id: str | None
    created_at: datetime
    updated_at: datetime


class MessageOut(ORMModel):
    id: str
    role: str
    content: str
    sources: list[Source] | None
    created_at: datetime


# ---- AI Reports ----
class SubjectScore(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    score: float = Field(ge=0)
    max: float = Field(default=100, gt=0)


class ReportCreate(BaseModel):
    student_name: str = Field(min_length=1, max_length=200)
    student_id: str | None = None
    kind: str = Field(default="performance", pattern=r"^(performance|term|remark)$")
    subjects: list[SubjectScore] = Field(default_factory=list)
    notes: str | None = Field(default=None, max_length=2000)


class ReportOut(ORMModel):
    id: str
    student_id: str | None
    student_name: str
    kind: str
    title: str
    content: str
    created_at: datetime
    # §11 sign-off. A consumer can tell endorsed text from a machine draft, which
    # it could not when every report came back looking identical.
    status: str = "draft"
    approved_by: str | None = None
    approved_at: datetime | None = None


class Deleted(BaseModel):
    deleted: bool = True
