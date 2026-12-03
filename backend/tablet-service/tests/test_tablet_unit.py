"""Unit tests: app-list validation, online rule, token hashing. (RLS/CRUD proven live.)"""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.deps import sha256  # noqa: E402
from app.api.routes.admin import is_online  # noqa: E402
from app.schemas import AppEntry, AppList, CheckinIn, EnrollCodeCreate  # noqa: E402
from pydantic import ValidationError  # noqa: E402


def test_app_is_package_or_url_not_both():
    assert AppEntry(label="Reading", package="in.skai.reading").package == "in.skai.reading"
    assert AppEntry(
        label="AI-LAB", url="https://skolarbot.com/ai-lab", allowedHosts=["skolarbot.com"]
    ).url
    with pytest.raises(ValidationError):
        AppEntry(label="Both", package="in.skai.reading", url="https://skolarbot.com")
    with pytest.raises(ValidationError):
        AppEntry(label="Neither")


def test_websites_must_be_https_and_packages_well_formed():
    with pytest.raises(ValidationError):
        AppEntry(label="Plain", url="http://example.com")
    with pytest.raises(ValidationError):
        AppEntry(label="Bad", package="not a package")


def test_app_labels_unique():
    with pytest.raises(ValidationError):
        AppList(
            apps=[
                AppEntry(label="Files", package="com.a.files"),
                AppEntry(label="files", package="com.b.files"),
            ]
        )


def test_limits():
    with pytest.raises(ValidationError):
        EnrollCodeCreate(expires_minutes=2)
    with pytest.raises(ValidationError):
        CheckinIn(battery=101)


def test_online_window():
    now = datetime.now(UTC)
    assert is_online(now - timedelta(minutes=5), now, 15)
    assert not is_online(now - timedelta(minutes=16), now, 15)
    assert not is_online(None, now, 15)


def test_token_hash_is_stable_and_not_the_token():
    assert sha256("abc") == sha256("abc") != "abc"
    assert len(sha256("abc")) == 64


def test_pairing_takes_only_a_hash():
    from app.schemas import PairStartIn

    assert PairStartIn(token_hash=sha256("secret")).token_hash == sha256("secret")
    with pytest.raises(ValidationError):
        PairStartIn(token_hash="the-secret-itself")


def test_settings_rules():
    from app import settings_rules as r

    now = datetime(2026, 11, 26, 18, 0, tzinfo=UTC)  # 23:30 IST
    s = r.changed({}, {"daily_min": 120, "bed_on": True, "bed_from": None})
    assert s == {"daily_min": 120, "bed_on": True}
    e = r.effective(r.paused(s, 60, now), now)
    assert e["paused"] and e["paused_until_ms"] == int(
        (now + timedelta(minutes=60)).timestamp() * 1000
    )
    assert not r.effective(r.paused(s, 60, now), now + timedelta(minutes=61))["paused"]  # expired
    forever = r.effective(r.paused(s, None, now), now + timedelta(days=3))
    assert forever["paused"] and forever["paused_until"] is None
    assert not r.effective(r.resumed(r.paused(s, None, now)), now)["paused"]
    b = r.bonus(r.bonus(s, 15, now), 15, now)
    assert r.effective(b, now)["bonus_min"] == 30
    assert r.effective(b, now + timedelta(hours=1))["bonus_min"] == 0  # next day in India
    assert r.bonus(s, 200, now)["bonus_min"] == r.MAX_BONUS
