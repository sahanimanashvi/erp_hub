"""Homework set question by question: answers, marks, and whose mark counts.

The rule these guard is the one every screen prints a total from: a teacher's
mark on a question outranks the AI's, the AI's fills the rest, and no total is
printed until every question has a mark.
"""

from __future__ import annotations

import os
import uuid
from datetime import date

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app import homework_marks as qm  # noqa: E402
from app.api.routes.homework import _clear_ai_mark, _has_work, _out, _sub_out  # noqa: E402
from app.models import HomeworkSubmission, HomeworkTask  # noqa: E402

QUESTIONS = [
    {"id": "q1", "text": "Name the powerhouse of the cell.", "marks": 2, "answer": "Mitochondria", "options": []},
    {"id": "q2", "text": "Draw a plant cell.", "marks": 5, "answer": "Wall, vacuole", "options": []},
]


# ---- the questions ---------------------------------------------------------

def test_normalise_keeps_existing_ids_so_handed_in_answers_stay_attached():
    out = qm.normalise_questions([{"id": "keep", "text": " A ", "marks": 3}, {"text": "B"}])
    assert out[0]["id"] == "keep" and out[0]["text"] == "A"
    assert out[1]["id"] and out[1]["id"] != "keep"


def test_normalise_drops_blank_questions_and_repeats_of_an_id():
    out = qm.normalise_questions([{"id": "x", "text": "A"}, {"id": "x", "text": "B"}, {"text": "  "}])
    assert len(out) == 2 and out[0]["id"] != out[1]["id"]


def test_the_student_copy_has_no_expected_answers():
    assert all("answer" not in q for q in qm.for_student(QUESTIONS))


def test_a_student_listing_of_the_task_strips_the_expected_answers():
    task = HomeworkTask(id=uuid.uuid4(), section_id=uuid.uuid4(), title="Cells", task_type="assignment",
                        publish_status="published", allow_upload=True, notify=True, total_students=0,
                        submissions_count=0, late_count=0, reviewed_count=0, attachments=[],
                        description="", questions=QUESTIONS, assigned_date=date(2026, 9, 22))
    assert all(q.answer == "" for q in _out(task, date(2026, 9, 22), staff=False).questions)
    assert _out(task, date(2026, 9, 22), staff=True).questions[0].answer == "Mitochondria"


# ---- the answers -----------------------------------------------------------

def test_answers_follow_the_tasks_order_and_drop_unknown_questions():
    out = qm.normalise_answers(QUESTIONS, [
        {"question_id": "q2", "text": "see page"}, {"question_id": "gone", "text": "x"},
    ])
    assert [a["question_id"] for a in out] == ["q1", "q2"]
    assert out[0]["text"] == "" and out[1]["text"] == "see page"


def test_answers_as_text_reads_question_by_question():
    text = qm.answers_as_text(QUESTIONS, [
        {"question_id": "q1", "text": "Mitochondria", "attachments": []},
        {"question_id": "q2", "text": "", "attachments": [{"name": "p.jpg"}]},
    ])
    assert text == "Q1. Mitochondria\n\nQ2. [1 page attached]"


def test_a_hand_in_with_only_a_page_on_one_answer_still_counts_as_work():
    row = HomeworkSubmission(content="", attachments=[], answers=[
        {"question_id": "q1", "text": "", "attachments": [{"name": "p.jpg"}]}])
    assert _has_work(row)
    assert not _has_work(HomeworkSubmission(content="", attachments=[], answers=[
        {"question_id": "q1", "text": " ", "attachments": []}]))


# ---- whose mark counts -----------------------------------------------------

AI = [{"question_id": "q1", "marks": 2, "feedback": "Right."},
      {"question_id": "q2", "marks": 3, "feedback": "Missing the vacuole."}]


def test_the_ai_mark_stands_where_the_teacher_has_not_changed_it():
    rows = qm.merged(QUESTIONS, AI, {})
    assert [(r["marks"], r["by"]) for r in rows] == [(2.0, "ai"), (3.0, "ai")]
    assert qm.grade_of(rows) == "5/7"


def test_a_teachers_mark_outranks_the_ais_and_the_total_follows():
    rows = qm.merged(QUESTIONS, AI, {"q2": {"marks": 4.5, "feedback": None}})
    assert rows[1]["marks"] == 4.5 and rows[1]["by"] == "teacher"
    # The AI's own reading stays alongside, so the teacher can still see it.
    assert rows[1]["ai_marks"] == 3.0
    assert qm.grade_of(rows) == "6.5/7"


def test_no_total_is_printed_until_every_question_has_a_mark():
    """A partial sum would read as a finished score."""
    assert qm.grade_of(qm.merged(QUESTIONS, AI[:1], {})) is None


def test_clearing_the_ai_mark_clears_its_breakdown_but_not_the_teachers_marks():
    row = HomeworkSubmission(ai_status="graded", ai_breakdown=AI, question_marks={"q1": {"marks": 1}})
    _clear_ai_mark(row)
    assert row.ai_breakdown is None and row.question_marks == {"q1": {"marks": 1}}


def test_the_teachers_pile_gets_each_questions_result():
    task = HomeworkTask(questions=QUESTIONS)
    row = HomeworkSubmission(
        id=uuid.uuid4(), school_id=uuid.uuid4(), task_id=uuid.uuid4(), student_id=uuid.uuid4(),
        content="", attachments=[], is_late=False, status="submitted",
        answers=[{"question_id": "q1", "text": "Mitochondria", "attachments": []}],
        ai_breakdown=AI, question_marks={},
    )
    out = _sub_out(row, None, task)
    assert [r["marks"] for r in out.question_results] == [2.0, 3.0]
    assert out.answers[0].text == "Mitochondria"
