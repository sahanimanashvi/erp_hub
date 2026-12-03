"""Unit tests: chunker, offline provider, schema validation, serialization.

(RLS + live RAG retrieval are proven end-to-end against Postgres.)
"""

from __future__ import annotations

import os
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from app.api.serialize import orm_to_dict  # noqa: E402
from app.llm import MockProvider  # noqa: E402
from app.models import AiDocument  # noqa: E402
from app.rag import chunk_text  # noqa: E402
from app.schemas import DocumentCreate, ReportCreate, TutorAsk  # noqa: E402
from pydantic import ValidationError  # noqa: E402


def test_chunker_respects_max_chars_and_splits_paragraphs():
    text = "\n\n".join(["Para one about photosynthesis.", "Para two about respiration."])
    chunks = chunk_text(text, max_chars=40)
    assert len(chunks) >= 2
    assert all(len(c) <= 40 for c in chunks)


def test_chunker_hard_splits_oversized_paragraph():
    chunks = chunk_text("x" * 250, max_chars=100)
    assert len(chunks) == 3
    assert all(len(c) <= 100 for c in chunks)


def test_chunker_never_returns_empty():
    assert chunk_text("hello") == ["hello"]


@pytest.mark.asyncio
async def test_mock_tutor_grounds_in_context():
    p = MockProvider(model="claude-opus-4-8")
    ans = await p.tutor_answer(
        question="What is photosynthesis?",
        context=[{"title": "Biology", "document_id": "d1",
                  "content": "Photosynthesis converts light into chemical energy."}],
    )
    assert "Photosynthesis converts light" in ans
    assert "Biology" in ans


@pytest.mark.asyncio
async def test_mock_tutor_handles_no_context():
    p = MockProvider(model="claude-opus-4-8")
    ans = await p.tutor_answer(question="Explain gravity", context=[])
    assert "gravity" in ans.lower()


@pytest.mark.asyncio
async def test_mock_report_computes_average_and_extremes():
    p = MockProvider(model="claude-opus-4-8")
    report = await p.report(
        student_name="Aarav",
        kind="performance",
        subjects=[{"name": "Math", "score": 90, "max": 100},
                  {"name": "History", "score": 50, "max": 100}],
        notes=None,
    )
    assert "Aarav" in report
    assert "70%" in report          # average of 90 and 50
    assert "Math" in report          # strongest
    assert "History" in report       # weakest


def test_tutor_ask_requires_question_length():
    with pytest.raises(ValidationError):
        TutorAsk(question="?")
    assert TutorAsk(question="What is 2+2?").question == "What is 2+2?"


def test_document_source_type_validation():
    with pytest.raises(ValidationError):
        DocumentCreate(title="Syllabus", content="x", source_type="pdf")
    assert DocumentCreate(title="Syllabus", content="x", source_type="syllabus").source_type == "syllabus"


def test_report_kind_validation():
    with pytest.raises(ValidationError):
        ReportCreate(student_name="A", kind="bogus")
    assert ReportCreate(student_name="A", kind="term").kind == "term"


def test_orm_to_dict_stringifies_uuids():
    d = AiDocument(id=uuid.uuid4(), school_id=uuid.uuid4(), title="Notes",
                   source_type="note", chunk_count=1)
    out = orm_to_dict(d)
    assert isinstance(out["id"], str)
    assert isinstance(out["school_id"], str)
    assert out["course_id"] is None
    assert out["title"] == "Notes"
