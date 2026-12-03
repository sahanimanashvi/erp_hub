"""Principal BUG-82 (re-test): View Exam Schedule and Publish belong on Manage
Exam's rows, not in sections of their own.

The earlier fix added two icon-only buttons to each row but left View Exam
Schedule and Publish Exam Schedule in the menu, so the tester still saw the
separate sections. The menu entries are gone, their addresses redirect to
Manage Exam, and the row buttons say what they do."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
EXAMS = WEB / "app" / "(principal)" / "app" / "(app)" / "exam-management"
SIDEBAR = (WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx").read_text(encoding="utf-8")
MANAGE = (EXAMS / "manage-exam" / "page.tsx").read_text(encoding="utf-8")
PANEL = (WEB / "portals" / "principal" / "components" / "ExamSchedulePanel.tsx").read_text(encoding="utf-8")


def test_the_menu_has_no_separate_schedule_sections() -> None:
    assert 'href: "/exam-management/view-schedule"' not in SIDEBAR
    assert 'href: "/exam-management/publish-schedule"' not in SIDEBAR
    assert 'href: "/exam-management/manage-exam", label: "Exams"' in SIDEBAR
    # Building the datesheet is still its own step.
    assert 'href: "/exam-management/manage-schedule"' in SIDEBAR


def test_old_addresses_still_open_manage_exam() -> None:
    for page in ("view-schedule", "publish-schedule"):
        src = (EXAMS / page / "page.tsx").read_text(encoding="utf-8")
        assert 'redirect("/exam-management/manage-exam")' in src


def test_each_row_has_labelled_view_schedule_and_publish_buttons() -> None:
    row = MANAGE[MANAGE.index(") : pageRows.map((e) => ("):]
    row = row[:row.index("</tr>")]
    assert 'data-testid="row-view-schedule"' in row and "View Schedule</button>" in row
    assert 'data-testid="row-publish"' in row and "Publish</button>" in row
    assert 'data-testid="row-unpublish"' in row and "Unpublish</button>" in row
    assert "onClick={() => setScheduleOf(e.id)}" in row
    assert "publishMut.mutate(e)" in row


def test_the_schedule_dialog_keeps_the_old_pages_export_and_publish() -> None:
    assert "<ExamSchedulePanel examId={scheduleOf}" in MANAGE
    assert "Export CSV" in PANEL and "downloadCsv(" in PANEL
    assert "api.publishExamSchedule(examId)" in PANEL and "api.unpublishExamSchedule(examId)" in PANEL
