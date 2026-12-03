"""Text out of a teacher's uploaded note, so the AI tools can ground on it.

Documents are read locally (no model call, no cost): PDF, Word, PowerPoint and
plain text. An image — a photographed page of handwritten notes, a board
snapshot — has no text layer to read, so it is reported as ``image`` and the
caller may transcribe it with a vision model instead. Anything else (audio,
video, spreadsheets, archives) is ``unsupported``: it is still shared with the
class, it just cannot feed the AI.

The output is capped. A 300-page textbook scan is not a note, and indexing all
of it would make every retrieval noisier for the sake of one upload.
"""

from __future__ import annotations

import io
import logging

log = logging.getLogger("skolar.ai.extract")

MAX_CHARS = 200_000
MAX_PDF_PAGES = 200

_TEXT_EXT = {"txt", "md", "csv", "rtf"}
_IMAGE_EXT = {"png", "jpg", "jpeg", "webp", "gif"}


def _ext(file_name: str) -> str:
    return file_name.rsplit(".", 1)[-1].lower() if "." in (file_name or "") else ""


def kind_of(file_name: str, file_type: str) -> str:
    """pdf | docx | pptx | text | image | unsupported."""
    ext, mime = _ext(file_name), (file_type or "").lower()
    if ext == "pdf" or mime == "application/pdf":
        return "pdf"
    if ext == "docx":
        return "docx"
    if ext == "pptx":
        return "pptx"
    if ext in _TEXT_EXT or mime.startswith("text/"):
        return "text"
    if ext in _IMAGE_EXT or mime.startswith("image/"):
        return "image"
    return "unsupported"


def _pdf(data: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    parts = []
    for page in reader.pages[:MAX_PDF_PAGES]:
        try:
            parts.append(page.extract_text() or "")
        except Exception as exc:  # noqa: BLE001 — one bad page must not lose the rest
            log.warning("pdf page unreadable: %s", exc)
    return "\n\n".join(p.strip() for p in parts if p.strip())


def _docx(data: bytes) -> str:
    from docx import Document

    doc = Document(io.BytesIO(data))
    parts = [p.text for p in doc.paragraphs if p.text.strip()]
    for table in doc.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells if c.text.strip()]
            if cells:
                parts.append(" | ".join(cells))
    return "\n\n".join(parts)


def _pptx(data: bytes) -> str:
    from pptx import Presentation

    deck = Presentation(io.BytesIO(data))
    slides = []
    for n, slide in enumerate(deck.slides, start=1):
        lines = []
        for shape in slide.shapes:
            if getattr(shape, "has_text_frame", False) and shape.text_frame.text.strip():
                lines.append(shape.text_frame.text.strip())
        if lines:
            slides.append(f"Slide {n}\n" + "\n".join(lines))
    return "\n\n".join(slides)


def extract(file_name: str, file_type: str, data: bytes) -> tuple[str, str]:
    """(text, kind). Text is empty for images and unsupported files.

    Never raises for a malformed file: a corrupt upload reports as unsupported
    with no text rather than failing the teacher's upload.
    """
    kind = kind_of(file_name, file_type)
    try:
        if kind == "pdf":
            text = _pdf(data)
        elif kind == "docx":
            text = _docx(data)
        elif kind == "pptx":
            text = _pptx(data)
        elif kind == "text":
            text = data.decode("utf-8", errors="replace")
        else:
            return "", kind
    except Exception as exc:  # noqa: BLE001
        log.warning("could not read %s (%s): %s", file_name, kind, exc)
        return "", "unsupported"
    return text.strip()[:MAX_CHARS], kind


__all__ = ["MAX_CHARS", "extract", "kind_of"]
