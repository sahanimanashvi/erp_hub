"""Reading a teacher's note: which files the AI can learn from, and what it gets."""

from __future__ import annotations

import io
import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app.extract import extract, kind_of  # noqa: E402
from app.notes import decode  # noqa: E402


def test_kinds_come_from_the_extension_and_the_mime_type():
    assert kind_of("a.pdf", "") == "pdf"
    assert kind_of("scan", "application/pdf") == "pdf"
    assert kind_of("a.docx", "") == "docx"
    assert kind_of("a.pptx", "") == "pptx"
    assert kind_of("a.md", "") == "text"
    assert kind_of("board.JPG", "") == "image"
    assert kind_of("lecture.mp4", "video/mp4") == "unsupported"


def test_word_notes_are_read_with_their_tables():
    from docx import Document

    d = Document()
    d.add_paragraph("Photosynthesis happens in chloroplasts.")
    t = d.add_table(rows=1, cols=2)
    t.cell(0, 0).text, t.cell(0, 1).text = "Input", "Light"
    buf = io.BytesIO()
    d.save(buf)
    text, kind = extract("n.docx", "", buf.getvalue())
    assert kind == "docx"
    assert "chloroplasts" in text and "Input | Light" in text


def test_slides_are_read_slide_by_slide():
    from pptx import Presentation

    deck = Presentation()
    s = deck.slides.add_slide(deck.slide_layouts[1])
    s.shapes.title.text = "Respiration"
    s.placeholders[1].text = "Glucose is broken down."
    buf = io.BytesIO()
    deck.save(buf)
    text, kind = extract("r.pptx", "", buf.getvalue())
    assert kind == "pptx" and text.startswith("Slide 1") and "Glucose" in text


def test_an_image_has_no_text_layer_and_says_so():
    assert extract("b.png", "image/png", b"\x89PNG....") == ("", "image")


def test_a_corrupt_document_is_unsupported_not_an_error():
    assert extract("broken.docx", "", b"not a zip") == ("", "unsupported")


def test_plain_text_survives_bad_bytes():
    text, kind = extract("a.txt", "text/plain", "café".encode() + b"\xff")
    assert kind == "text" and text.startswith("café")


def test_a_data_uri_and_bare_base64_both_decode():
    assert decode("data:text/plain;base64,aGk=") == b"hi"
    assert decode("aGk=") == b"hi"
    with pytest.raises(ValueError):
        decode("not base64!")
