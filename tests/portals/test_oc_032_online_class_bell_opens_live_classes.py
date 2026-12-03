"""OC-032: an online class notice in the student's (and parent's) bell opens Live Classes."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEBSITE = ERP / "frontend" / "website"
NOTICES = ERP / "backend" / "erp-service" / "app" / "class_notices.py"
STUDENT_TOPBAR = WEBSITE / "portals" / "student" / "components" / "shell" / "Topbar.tsx"
PARENT_TOPBAR = WEBSITE / "portals" / "parent" / "components" / "shell" / "Topbar.tsx"


def test_the_notice_kind_is_the_one_the_bells_route() -> None:
    assert 'kind="online_class"' in NOTICES.read_text(encoding="utf-8")


def test_the_student_bell_opens_live_classes() -> None:
    assert 'online_class: "/live-classes"' in STUDENT_TOPBAR.read_text(encoding="utf-8")


def test_the_parent_bell_opens_live_classes() -> None:
    assert 'online_class: "/live-classes"' in PARENT_TOPBAR.read_text(encoding="utf-8")
