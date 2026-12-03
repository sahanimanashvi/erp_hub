"""Pydantic contracts for the Reports API."""

from __future__ import annotations

from datetime import datetime
from typing import Any

import re

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

_EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[A-Za-z]{2,}")


def _clean_name(v: str | None) -> str | None:
    if v is None:
        return v
    v = " ".join(v.split())
    if len(v) < 2:
        raise ValueError("Give the schedule a name of at least two characters")
    return v


def email_problem(e: str) -> str | None:
    """What is wrong with an address, in words: a missing @ is said to be one
    (Principal BUG-030). The portal says the same (shared-ui emailProblem)."""
    ats = e.count("@")
    if ats == 0:
        return f'"{e}" has no @. An e-mail address needs an @, like name@school.com.'
    if ats > 1:
        return f'"{e}" has more than one @. Use one, like name@school.com.'
    local = e.split("@")[0]
    if not local:
        return f'"{e}" needs a name before the @, like name@school.com.'
    if not _EMAIL.fullmatch(e):
        return f'"{e}" needs a domain after the @, like name@school.com.'
    return None


def _clean_recipients(v: list[str] | None) -> list[str] | None:
    """Each a real address, none twice, at least one (Principal BUG-187)."""
    if v is None:
        return v
    out: list[str] = []
    for raw in v:
        e = (raw or "").strip()
        if not e:
            continue
        problem = email_problem(e)
        if problem:
            raise ValueError(problem)
        if e.lower() not in (x.lower() for x in out):
            out.append(e)
    if not out:
        raise ValueError("Add at least one e-mail address to send the report to")
    return out


# ---- generate / export ----
class GenerateRequest(BaseModel):
    reportKey: str
    filters: dict[str, Any] = Field(default_factory=dict)
    format: str = "preview"  # preview | export
    # The preview a page shows on its own when a report is picked: not a look
    # anybody asked for, so not audited (Principal BUG-217, BUG-225, BUG-231).
    auto: bool = False


class ExportRequest(BaseModel):
    reportKey: str
    filters: dict[str, Any] = Field(default_factory=dict)
    format: str = "csv"  # csv | excel | pdf


class JobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    report_key: str
    status: str
    export_format: str
    file_name: str | None = None
    file_content: str | None = None
    error_message: str | None = None
    created_at: datetime
    completed_at: datetime | None = None


# ---- templates ----
class TemplateCreate(BaseModel):
    name: str = Field(max_length=160)

    @field_validator("name")
    @classmethod
    def _named(cls, v: str) -> str:
        v = " ".join((v or "").split())
        if len(v) < 2:
            raise ValueError("Give the saved report a name of at least two characters")
        return v

    report_key: str
    filters: dict[str, Any] = Field(default_factory=dict)
    columns: list[str] = Field(default_factory=list)
    visibility: str = "private"


class TemplateUpdate(BaseModel):
    """Rename a saved report or give it new filters (Principal BUG-238: a saved
    report could only be applied or deleted)."""

    name: str | None = Field(default=None, max_length=160)
    filters: dict[str, Any] | None = None

    @field_validator("name")
    @classmethod
    def _named(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = " ".join(v.split())
        if len(v) < 2:
            raise ValueError("Give the saved report a name of at least two characters")
        return v


class TemplateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    name: str
    report_key: str
    filters: dict[str, Any]
    columns: list[str]
    visibility: str
    created_at: datetime


# ---- schedules ----
class ScheduleCreate(BaseModel):
    """A name, real addresses, a file the mail can carry, and when (BUG-185 to
    BUG-189)."""

    report_key: str
    name: str = Field(max_length=160)
    filters: dict[str, Any] = Field(default_factory=dict)
    frequency: str = Field(default="weekly", pattern=r"^(daily|weekly|monthly)$")
    recipients: list[str] = Field(default_factory=list)
    # What is attached: a real .xlsx or a real PDF (app/reports/pdf.py). The
    # page offers Excel and Print / PDF, so a schedule offers the same
    # (Principal BUG-185, BUG-029); CSV is still taken, for the schedules
    # made with it, but no longer the default.
    export_format: str = Field(default="excel", pattern=r"^(csv|excel|pdf)$")
    # When it goes out, on the school's clock.
    at_time: str = Field(default="08:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    weekday: int | None = Field(default=None, ge=0, le=6)  # weekly: 0 = Monday
    month_day: int | None = Field(default=None, ge=1, le=28)  # monthly

    @field_validator("name")
    @classmethod
    def _name(cls, v):
        return _clean_name(v)

    @field_validator("recipients")
    @classmethod
    def _rcpt(cls, v):
        return _clean_recipients(v)

    @field_validator("export_format", mode="before")
    @classmethod
    def _legacy_pdf(cls, v):
        return "excel" if v in (None, "") else v


class ScheduleUpdate(BaseModel):
    """Edit any part of a schedule, or pause and resume it (BUG-193, BUG-203)."""

    name: str | None = Field(default=None, max_length=160)
    filters: dict[str, Any] | None = None
    frequency: str | None = Field(default=None, pattern=r"^(daily|weekly|monthly)$")
    recipients: list[str] | None = None
    status: str | None = Field(default=None, pattern=r"^(active|paused)$")
    export_format: str | None = Field(default=None, pattern=r"^(csv|excel|pdf)$")
    at_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    weekday: int | None = Field(default=None, ge=0, le=6)
    month_day: int | None = Field(default=None, ge=1, le=28)

    @field_validator("name")
    @classmethod
    def _name(cls, v):
        return _clean_name(v)

    @field_validator("recipients")
    @classmethod
    def _rcpt(cls, v):
        return _clean_recipients(v)


class PrintedRequest(BaseModel):
    """A report was printed (BUG-180)."""

    reportKey: str
    filters: dict[str, Any] = Field(default_factory=dict)


class ScheduleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    report_key: str
    name: str
    filters: dict[str, Any]
    frequency: str
    recipients: list[str]
    export_format: str
    next_run_at: datetime | None = None
    status: str
    created_at: datetime
    # Outcome of the most recent run: ok | partial | failed, or null if it has
    # never run. "partial" means the report was generated but not delivered to
    # every recipient — it is never reported as ok.
    last_run_at: datetime | None = None
    last_status: str | None = None
    last_error: str | None = None


# ---- audit ----
class AuditOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    actor_user_id: str | None
    actor_role: str | None
    action: str
    report_key: str | None
    school_id: str | None
    platform_scope: bool
    metadata: dict[str, Any] | None = None
    created_at: datetime


class MessageOut(BaseModel):
    message: str
