"""AI marking of homework: what goes to the model, and what is trusted coming back.

The model call itself is stubbed — these cover the parts that decide whether a
mark lands on a student's record correctly: which attachments become image or
document blocks, what the prompt tells the model it is marking against, and the
checks applied to the number that comes back.
"""

from __future__ import annotations

import base64
import json
import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402

from app.grading import (  # noqa: E402
    GRADE_SCHEMA, MAX_TOKENS, build_content, grade,
)
from app.settings import get_settings  # noqa: E402

PNG = base64.standard_b64encode(b"\x89PNG\r\n\x1a\nfake").decode()
PDF = base64.standard_b64encode(b"%PDF-1.4 fake").decode()

TASK = {"title": "Photosynthesis", "description": "Explain in 200 words",
        "subject": "Science", "max_marks": 20}


def _img(name="page1.jpg", media="image/jpeg", data=PNG):
    return {"name": name, "type": media, "url": f"data:{media};base64,{data}"}


def _blocks(sub, task=TASK):
    return build_content(task, sub)


def _text(blocks):
    return next(b["text"] for b in blocks if b["type"] == "text")


# ---- what reaches the model ------------------------------------------------

def test_a_photo_becomes_an_image_block_so_claude_reads_it_directly():
    """This is the OCR: no transcription step, the model reads the page."""
    blocks = _blocks({"content": "", "attachments": [_img()]})
    img = next(b for b in blocks if b["type"] == "image")
    assert img["source"] == {"type": "base64", "media_type": "image/jpeg", "data": PNG}


def test_a_pdf_becomes_a_document_block():
    blocks = _blocks({"content": "", "attachments": [
        {"name": "hw.pdf", "type": "application/pdf", "url": f"data:application/pdf;base64,{PDF}"}]})
    doc = next(b for b in blocks if b["type"] == "document")
    assert doc["source"]["media_type"] == "application/pdf"


def test_files_come_before_the_question():
    blocks = _blocks({"content": "my answer", "attachments": [_img()]})
    assert blocks[0]["type"] == "image"
    assert blocks[-1]["type"] == "text"


def test_an_unreadable_attachment_is_skipped_and_flagged_not_silently_dropped():
    blocks = _blocks({"content": "x", "attachments": [
        {"name": "notes.docx", "type": "application/msword", "url": "data:application/msword;base64,QQ=="}]})
    assert not [b for b in blocks if b["type"] in ("image", "document")]
    assert "notes.docx" in _text(blocks)


def test_corrupt_base64_is_caught_here_not_sent_to_the_api():
    blocks = _blocks({"content": "x", "attachments": [_img(data="!!!not base64!!!")]})
    assert not [b for b in blocks if b["type"] == "image"]


def test_the_prompt_states_what_the_work_is_marked_out_of():
    assert "Marked out of: 20" in _text(_blocks({"content": "answer"}))


def test_a_task_with_no_maximum_says_100_is_assumed():
    body = _text(build_content({"title": "T", "description": "d"}, {"content": "a"}))
    assert "Marked out of: 100" in body and "no maximum" in body


def test_a_task_with_no_description_says_so_rather_than_inventing_a_rubric():
    body = _text(build_content({"title": "T", "max_marks": 10}, {"content": "a"}))
    assert "no description" in body


def test_a_submission_with_nothing_in_it_is_described_as_such():
    assert "nothing readable" in _text(_blocks({"content": "  ", "attachments": []}))


# ---- what is trusted coming back -------------------------------------------

class _Stub:
    """Stands in for AsyncAnthropic, capturing the request."""

    def __init__(self, payload, stop_reason="end_turn"):
        self._payload, self._stop = payload, stop_reason
        self.seen: dict = {}
        self.messages = self

    async def create(self, **kw):
        self.seen = kw
        block = type("B", (), {"type": "text", "text": json.dumps(self._payload)})()
        return type("R", (), {"content": [block], "stop_reason": self._stop})()


def _reply(**over):
    base = {"readable": True, "marks": 15, "max_marks": 20, "confidence": "high",
            "feedback": "Good.", "summary_for_teacher": "Covered the main points."}
    base.update(over)
    return base


async def test_the_request_uses_the_grading_model_with_a_schema_and_thinking():
    stub = _Stub(_reply())
    await grade(get_settings(), stub, task=TASK, submission={"content": "answer"})
    assert stub.seen["model"] == get_settings().ai_model_grading
    assert stub.seen["thinking"] == {"type": "adaptive"}
    assert stub.seen["output_config"]["format"]["schema"] == GRADE_SCHEMA
    assert stub.seen["max_tokens"] == MAX_TOKENS


async def test_a_normal_result_is_returned_as_given():
    r = await grade(get_settings(), _Stub(_reply()), task=TASK, submission={"content": "a"})
    assert (r.marks, r.max_marks, r.confidence, r.readable) == (15.0, 20.0, "high", True)


async def test_a_mark_above_the_maximum_is_clamped_not_trusted():
    """The schema asks for 0..max, but this number goes on a student's record."""
    r = await grade(get_settings(), _Stub(_reply(marks=999)), task=TASK, submission={"content": "a"})
    assert r.marks == 20.0


async def test_a_negative_mark_is_clamped_to_zero():
    r = await grade(get_settings(), _Stub(_reply(marks=-5)), task=TASK, submission={"content": "a"})
    assert r.marks == 0.0


async def test_unreadable_work_scores_zero_but_is_flagged_unreadable():
    """A photo that failed to upload is not a student who scored zero."""
    r = await grade(get_settings(), _Stub(_reply(readable=False, marks=12)),
                    task=TASK, submission={"content": ""})
    assert r.readable is False and r.marks == 0.0


async def test_a_refusal_raises_rather_than_returning_a_mark():
    with pytest.raises(RuntimeError):
        await grade(get_settings(), _Stub(_reply(), stop_reason="refusal"),
                    task=TASK, submission={"content": "a"})


async def test_confidence_defaults_to_low_when_the_model_omits_it():
    payload = _reply(); payload.pop("confidence")
    r = await grade(get_settings(), _Stub(payload), task=TASK, submission={"content": "a"})
    assert r.confidence == "low"


# ---- question by question ---------------------------------------------------
# A task with questions is marked one question at a time: each answer beside
# its own question, each mark clamped to its own question's maximum.

from app.grading import QUESTIONS_SYSTEM, build_question_content, questions_schema  # noqa: E402

QTASK = {
    "title": "Cells", "subject": "Biology", "description": "Answer all questions.",
    "questions": [
        {"id": "q1", "text": "Name the powerhouse of the cell.", "marks": 2, "answer": "Mitochondria"},
        {"id": "q2", "text": "Draw a plant cell.", "marks": 5, "answer": "Wall, membrane, vacuole"},
        {"id": "q3", "text": "Define osmosis.", "marks": 3, "answer": ""},
    ],
}


def _qsub(**answers):
    return {"answers": [{"question_id": k, **v} for k, v in answers.items()]}


def _qreply(*rows, **over):
    base = {"readable": True, "confidence": "high", "feedback": "Good work.",
            "summary_for_teacher": "Fine.", "questions": list(rows)}
    base.update(over)
    return base


def test_each_page_follows_its_own_question_not_pooled_at_the_top():
    blocks = build_question_content(QTASK, _qsub(q1={"text": "Mitochondria"}, q2={"attachments": [_img()]}))
    q2_at = next(i for i, b in enumerate(blocks) if b["type"] == "text" and "Question 2" in b["text"])
    img_at = next(i for i, b in enumerate(blocks) if b["type"] == "image")
    q3_at = next(i for i, b in enumerate(blocks) if b["type"] == "text" and "Question 3" in b["text"])
    assert q2_at < img_at < q3_at


def test_the_expected_answer_and_the_marks_reach_the_model_per_question():
    text = " ".join(b["text"] for b in build_question_content(QTASK, _qsub()) if b["type"] == "text")
    assert "question_id: q1; 2 marks" in text and "Mitochondria" in text
    assert "10 marks in all" in text


def test_an_unanswered_question_is_described_as_not_answered():
    blocks = build_question_content(QTASK, _qsub(q1={"text": "Mitochondria"}))
    q3 = next(b["text"] for b in blocks if b["type"] == "text" and "Question 3" in b["text"])
    assert "Not answered." in q3


def test_the_schema_only_lets_the_model_name_real_questions():
    s = questions_schema(["q1", "q2"])
    assert s["properties"]["questions"]["items"]["properties"]["question_id"]["enum"] == ["q1", "q2"]


async def test_a_question_task_is_marked_per_question_and_totalled():
    stub = _Stub(_qreply(
        {"question_id": "q1", "marks": 2, "feedback": "Right."},
        {"question_id": "q2", "marks": 3, "feedback": "Missing the vacuole."},
        {"question_id": "q3", "marks": 1, "feedback": "Partly."},
    ))
    sub = _qsub(q1={"text": "Mitochondria"}, q2={"attachments": [_img()]}, q3={"text": "water moves"})
    r = await grade(get_settings(), stub, task=QTASK, submission=sub)
    assert stub.seen["system"] == QUESTIONS_SYSTEM
    assert [q["marks"] for q in r.questions] == [2.0, 3.0, 1.0]
    assert (r.marks, r.max_marks) == (6.0, 10.0)


async def test_each_question_mark_is_clamped_to_that_questions_maximum():
    stub = _Stub(_qreply({"question_id": "q1", "marks": 50, "feedback": ""},
                         {"question_id": "q2", "marks": 5, "feedback": ""},
                         {"question_id": "q3", "marks": 3, "feedback": ""}))
    sub = _qsub(q1={"text": "a"}, q2={"text": "b"}, q3={"text": "c"})
    r = await grade(get_settings(), stub, task=QTASK, submission=sub)
    assert r.questions[0]["marks"] == 2.0 and r.marks == 10.0


async def test_a_blank_answer_scores_zero_whatever_the_model_says():
    """Not answering is a fact about the hand-in, not a judgement to trust."""
    stub = _Stub(_qreply({"question_id": "q1", "marks": 2, "feedback": "x"},
                         {"question_id": "q2", "marks": 5, "feedback": "x"},
                         {"question_id": "q3", "marks": 3, "feedback": "x"}))
    r = await grade(get_settings(), stub, task=QTASK, submission=_qsub(q1={"text": "Mitochondria"}))
    assert [q["marks"] for q in r.questions] == [2.0, 0.0, 0.0]
    assert r.questions[1]["feedback"] == "Not answered." and r.questions[1]["answered"] is False


async def test_a_question_the_model_skipped_is_zero_and_drops_confidence_to_low():
    stub = _Stub(_qreply({"question_id": "q1", "marks": 2, "feedback": "Right."}))
    sub = _qsub(q1={"text": "a"}, q2={"text": "b"}, q3={"text": "c"})
    r = await grade(get_settings(), stub, task=QTASK, submission=sub)
    assert r.questions[1]["marks"] == 0.0 and r.confidence == "low"
