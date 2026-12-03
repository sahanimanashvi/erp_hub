"""Platform settings: validation, concurrency and the audit record.

These cover the three ways the original route lost information — an unknown key
or field being stored anyway, a concurrent save silently overwriting another
admin, and a configuration change leaving no trace in the activity log the
Super Admin audit trail reads.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from skolar_common.exceptions import AppError, ConflictError, NotFoundError

from app.api.routes.platform import (
    SETTING_FIELDS,
    _clean,
    get_platform_setting,
    put_platform_setting,
)
from app.models import ActivityLog, PlatformSetting
from app.schemas import PlatformSettingIn

NOW = datetime(2026, 8, 24, 12, 0, 0, tzinfo=timezone.utc)


class FakeSession:
    """Enough AsyncSession for these routes: one settings row plus whatever the
    activity-log repository adds."""

    def __init__(self, row: PlatformSetting | None = None) -> None:
        self.row = row
        self.added: list[object] = []

    async def execute(self, _stmt):
        row = self.row

        class Res:
            def scalar_one_or_none(self):
                return row

        return Res()

    def add(self, obj) -> None:
        self.added.append(obj)
        if isinstance(obj, PlatformSetting):
            self.row = obj

    async def flush(self) -> None:
        if self.row is not None and self.row.updated_at is None:
            self.row.updated_at = NOW

    async def refresh(self, _obj) -> None:
        return None

    @property
    def logs(self) -> list[ActivityLog]:
        return [o for o in self.added if isinstance(o, ActivityLog)]


class FakePrincipal:
    user_id = "0f9d3a6e-1c2b-4d5e-8a7f-6b5c4d3e2f10"
    # Audit rows record WHO acted, and the email rides on the access token — so a
    # principal without one is not a shape the route can be handed.
    email = "superadmin@skolarbot.com"


def _row(value: dict, updated_at: datetime | None = NOW) -> PlatformSetting:
    row = PlatformSetting(key="branding", value=value)
    row.updated_at = updated_at
    return row


# ---- validation -----------------------------------------------------------

def test_every_section_declares_its_fields():
    assert set(SETTING_FIELDS) == {
        "platform_profile", "branding", "domains",
        "academic_defaults", "feature_flags", "maintenance",
    }


def test_blank_and_missing_values_are_not_stored():
    assert _clean("branding", {"portal_name": "  ", "logo_url": None}) == {}


def test_values_are_trimmed():
    assert _clean("branding", {"portal_name": " Skolar "}) == {"portal_name": "Skolar"}


def test_unknown_field_is_rejected():
    with pytest.raises(AppError):
        _clean("branding", {"nope": "x"})


def test_non_scalar_value_is_rejected():
    with pytest.raises(AppError):
        _clean("branding", {"portal_name": {"nested": 1}})


def test_over_long_value_is_rejected():
    with pytest.raises(AppError):
        _clean("branding", {"portal_name": "x" * 513})


@pytest.mark.asyncio
async def test_unknown_key_is_404_not_a_new_row():
    db = FakeSession()
    with pytest.raises(NotFoundError):
        await get_platform_setting("made_up", db=db)
    with pytest.raises(NotFoundError):
        await put_platform_setting(
            "made_up", PlatformSettingIn(value={}), principal=FakePrincipal(), db=db,
        )
    assert db.added == []


@pytest.mark.asyncio
async def test_over_long_key_is_404_rather_than_a_database_error():
    """The key column is 64 chars; a longer one used to surface as a 500."""
    with pytest.raises(NotFoundError):
        await get_platform_setting("k" * 65, db=FakeSession())


@pytest.mark.asyncio
async def test_known_key_never_saved_reads_as_empty():
    out = await get_platform_setting("branding", db=FakeSession())
    assert out.value == {} and out.updated_at is None


# ---- audit ----------------------------------------------------------------

@pytest.mark.asyncio
async def test_a_change_is_written_to_the_activity_log():
    db = FakeSession(_row({"portal_name": "Old"}))
    await put_platform_setting(
        "branding", PlatformSettingIn(value={"portal_name": "New"}),
        principal=FakePrincipal(), db=db,
    )
    assert len(db.logs) == 1
    log = db.logs[0]
    assert log.action == "platform_setting.updated"
    assert log.target_type == "platform_setting" and log.target_id == "branding"
    assert log.detail == {"fields": ["portal_name"]}


@pytest.mark.asyncio
async def test_the_log_records_field_names_only_not_values():
    db = FakeSession(_row({}))
    await put_platform_setting(
        "branding", PlatformSettingIn(value={"logo_url": "https://secret.example/x.svg"}),
        principal=FakePrincipal(), db=db,
    )
    assert "secret.example" not in str(db.logs[0].detail)


@pytest.mark.asyncio
async def test_a_save_that_changes_nothing_is_not_logged_and_does_not_bump_the_stamp():
    db = FakeSession(_row({"portal_name": "Same"}))
    out = await put_platform_setting(
        "branding", PlatformSettingIn(value={"portal_name": "Same"}),
        principal=FakePrincipal(), db=db,
    )
    assert db.logs == [] and out.updated_at == NOW


# ---- concurrency ----------------------------------------------------------

@pytest.mark.asyncio
async def test_saving_over_a_newer_write_is_a_conflict():
    db = FakeSession(_row({"portal_name": "Theirs"}))
    with pytest.raises(ConflictError):
        await put_platform_setting(
            "branding",
            PlatformSettingIn(value={"portal_name": "Mine"},
                              if_unmodified_since=NOW - timedelta(minutes=5)),
            principal=FakePrincipal(), db=db,
        )
    assert db.row.value == {"portal_name": "Theirs"}


@pytest.mark.asyncio
async def test_the_exact_stamp_the_edit_started_from_is_accepted():
    db = FakeSession(_row({"portal_name": "Old"}))
    out = await put_platform_setting(
        "branding",
        PlatformSettingIn(value={"portal_name": "New"}, if_unmodified_since=NOW),
        principal=FakePrincipal(), db=db,
    )
    assert out.value == {"portal_name": "New"}


@pytest.mark.asyncio
async def test_a_naive_stamp_is_read_as_utc_rather_than_raising():
    db = FakeSession(_row({"portal_name": "Old"}))
    out = await put_platform_setting(
        "branding",
        PlatformSettingIn(value={"portal_name": "New"},
                          if_unmodified_since=NOW.replace(tzinfo=None)),
        principal=FakePrincipal(), db=db,
    )
    assert out.value == {"portal_name": "New"}


@pytest.mark.asyncio
async def test_omitting_the_stamp_keeps_last_write_wins():
    db = FakeSession(_row({"portal_name": "Theirs"}))
    out = await put_platform_setting(
        "branding", PlatformSettingIn(value={"portal_name": "Mine"}),
        principal=FakePrincipal(), db=db,
    )
    assert out.value == {"portal_name": "Mine"}
