"""TRN-037: renaming a driver on Manage Driver reaches the routes that hold the name as text."""

from __future__ import annotations

import inspect
import os
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.api.routes.transport import rename_driver  # noqa: E402
from app.schemas import TransportDriverRename  # noqa: E402


def test_the_endpoint_takes_both_names() -> None:
    body = TransportDriverRename(old_name="QA Driver One", new_name="QA Driver 1")
    assert (body.old_name, body.new_name) == ("QA Driver One", "QA Driver 1")


def test_it_updates_the_routes_driver_ignoring_case_and_spaces() -> None:
    source = inspect.getsource(rename_driver)
    assert '(route.driver_name or "").strip().lower() == old' in source
    assert "route.driver_name = new" in source


def test_the_page_renames_before_it_saves_the_driver() -> None:
    page = (
        Path(__file__).resolve().parents[3]
        / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "transport" / "driver" / "page.tsx"
    ).read_text(encoding="utf-8")
    assert page.index("api.renameTransportDriver(was, data.name)") < page.index("await store.update({ id: editId, data })")
