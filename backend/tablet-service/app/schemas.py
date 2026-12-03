"""Request and response bodies for tablet-service."""

from __future__ import annotations

from datetime import date, datetime
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_validator, model_validator

_PKG = r"^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$"


# ---- the app list (same shape as the launcher's built-in config.json "apps") ----


class AppEntry(BaseModel):
    """A tile on the tablet: a native app (package) or an approved website (url)."""

    label: str = Field(min_length=1, max_length=40)
    package: str | None = Field(default=None, max_length=200, pattern=_PKG)
    url: str | None = Field(default=None, max_length=500)
    allowedHosts: list[str] = Field(default_factory=list, max_length=20)  # noqa: N815 (launcher's key)

    @model_validator(mode="after")
    def _one_kind(self) -> AppEntry:
        if (self.package is None) == (self.url is None):
            raise ValueError("give either a package or a url")
        if self.url is not None and urlparse(self.url).scheme != "https":
            raise ValueError("websites must use https")
        return self


class AppList(BaseModel):
    apps: list[AppEntry] = Field(max_length=60)

    @field_validator("apps")
    @classmethod
    def _unique_labels(cls, v: list[AppEntry]) -> list[AppEntry]:
        labels = [a.label.casefold() for a in v]
        if len(labels) != len(set(labels)):
            raise ValueError("app labels must be unique")
        return v


class TabletConfig(BaseModel):
    """What a tablet gets from GET /config. apps = null: keep the built-in list."""

    apps: list[AppEntry] | None
    # The parent's screen time, as settings_rules.effective() gives it ({} = none set).
    settings: dict = Field(default_factory=dict)


# ---- enrolment ----


class EnrollCodeCreate(BaseModel):
    expires_minutes: int = Field(default=60, ge=5, le=24 * 60)
    max_uses: int = Field(default=50, ge=1, le=500)


class EnrollCodeOut(BaseModel):
    code: str  # shown once, inside the QR; only its hash is kept
    expires_at: datetime
    max_uses: int


class EnrollIn(BaseModel):
    code: str = Field(min_length=16, max_length=200)
    name: str | None = Field(default=None, max_length=120)
    model: str | None = Field(default=None, max_length=120)
    serial: str | None = Field(default=None, max_length=120)
    android_version: str | None = Field(default=None, max_length=32)
    launcher_version: str | None = Field(default=None, max_length=32)


class EnrollOut(BaseModel):
    tablet_id: str
    token: str  # the tablet keeps this; we never see it again
    name: str


# ---- check-in ----


class CheckinIn(BaseModel):
    battery: int | None = Field(default=None, ge=0, le=100)
    charging: bool | None = None
    apps: dict[str, int] = Field(default_factory=dict, max_length=300)  # package -> versionCode
    launcher_version: str | None = Field(default=None, max_length=32)
    android_version: str | None = Field(default=None, max_length=32)
    push_token: str | None = Field(default=None, max_length=512)
    # Minutes counted on the tablet's own date.
    used_today_min: int | None = Field(default=None, ge=0, le=1440)
    used_date: date | None = None


# ---- the principal's list ----


class TabletOut(BaseModel):
    id: str
    name: str
    model: str | None
    serial: str | None
    android_version: str | None
    launcher_version: str | None
    apps: dict[str, int]
    battery: int | None
    charging: bool | None
    last_seen_at: datetime | None
    online: bool
    created_at: datetime
    student_id: str | None = None
    child_name: str | None = None
    settings: dict = Field(default_factory=dict)  # effective now (expired pause off, today's bonus)
    used_today_min: int | None = None  # None = not reported today


# ---- a parent's screen-time controls ----


class SettingsIn(BaseModel):
    """Only the keys sent change. daily_min 0 = no limit; times are minutes after midnight."""

    daily_min: int | None = Field(default=None, ge=0, le=720)
    bed_on: bool | None = None
    bed_from: int | None = Field(default=None, ge=0, le=1439)
    bed_to: int | None = Field(default=None, ge=0, le=1439)


class PauseIn(BaseModel):
    minutes: int | None = Field(default=None, ge=5, le=720)  # None = until the parent resumes


class BonusIn(BaseModel):
    minutes: int = Field(default=15, ge=5, le=60)


# ---- pairing: the tablet shows a QR, a parent's phone scans it ----


class PairStartIn(BaseModel):
    # sha256 of a secret the tablet made and keeps; the secret never leaves it.
    token_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    model: str | None = Field(default=None, max_length=120)
    serial: str | None = Field(default=None, max_length=120)
    android_version: str | None = Field(default=None, max_length=32)
    launcher_version: str | None = Field(default=None, max_length=32)


class PairStartOut(BaseModel):
    code: str  # goes in the QR; only its hash is kept
    expires_at: datetime


class ClaimIn(BaseModel):
    code: str = Field(min_length=16, max_length=200)
    student_id: str
    name: str | None = Field(default=None, max_length=120)


class CheckinOut(BaseModel):
    ok: bool = True
    name: str
    child_name: str | None = None
