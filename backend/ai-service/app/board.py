"""The classroom smart board, on the ERP.

Ported from Skolar-AI's board router (``Skolar-Ai/backend/app/routers/board.py``):
a board snapshot becomes structured lesson notes, and a lassoed region is
explained. The JSON field names are the ones the Android board app already
decodes, so the device changes only its base URL and sign-in.

What is new on the ERP side: the board's classes, students and materials are
the ERP's own — the teacher's timetabled sections, their real rosters, and the
teacher's notes for that class — and board notes can be saved straight into
My Notes, where they are shared with the class if the teacher chooses and read
back into the AI like any other note.

The provider enforces the schema where it can (OpenAI); elsewhere it is stated
in the prompt (skolar_common.llm_compat). Every field is coerced here either
way: a missing or mistyped field must never reach a strict decoder on a board
in front of a class.
"""

from __future__ import annotations

import base64
import binascii

from skolar_common.exceptions import AppError

from app import ai_context
from app.llm import AnthropicProvider, OpenAIProvider, parse_json_object

MAX_IMAGE_BYTES = 6 * 1024 * 1024
MIN_IMAGE_BYTES = 32
NOTES_FEATURE = "board.notes"
LOOKUP_FEATURE = "board.lookup"
LOOKUP_KINDS = ("TEXT", "EQUATION", "DIAGRAM", "CHEMISTRY", "GEOMETRY", "OTHER")


class BoardImageError(AppError):
    """The image the board sent cannot be used. Its message is for the device."""

    code = "bad_board_image"

    def __init__(self, message: str, *, status: int = 422) -> None:
        super().__init__(message)
        self.status_code = status


def _sniff(blob: bytes) -> str | None:
    """The real image type, from magic bytes — never the client's claim."""
    if blob.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if blob.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if blob[:4] == b"RIFF" and blob[8:12] == b"WEBP":
        return "webp"
    return None


def image_data_url(raw: str) -> str:
    """A data URL or bare base64 in; a verified image data URL out."""
    text = (raw or "").strip()
    if not text:
        raise BoardImageError("Send the board image as base64 or a data URL")
    payload = text.split(",", 1)[1] if text.startswith("data:") else text
    try:
        blob = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise BoardImageError("The board image is not valid base64") from exc
    if len(blob) < MIN_IMAGE_BYTES:
        raise BoardImageError("The board image is empty")
    if len(blob) > MAX_IMAGE_BYTES:
        raise BoardImageError(
            f"The board image is larger than {MAX_IMAGE_BYTES // (1024 * 1024)} MB", status=413
        )
    kind = _sniff(blob)
    if kind is None:
        raise BoardImageError("The board image must be PNG, JPEG or WebP")
    return f"data:image/{kind};base64,{base64.b64encode(blob).decode()}"


# ─── prompts (the app's wording) ─────────────────────────────────────────────
NOTES_SYSTEM = """You are a teaching assistant that converts photographs of classroom
whiteboards into clean, structured lesson notes.

Rules:
- Transcribe text, equations and diagram labels faithfully.
- Never invent content that is not visible on the board.
- Preserve the teacher's terminology and notation.
- If the board is blank, illegible, or contains no lesson content, say so plainly
  in the summary and leave the other fields empty.
- Keep the title short and specific to what is on the board."""

LOOKUP_SYSTEM = """You explain a region a teacher has circled on a classroom whiteboard.
The image is a crop of handwritten board content, not a photograph of a real-world object.

Rules:
- First read the region literally. Put exactly what is written in "transcription",
  preserving notation, subscripts and symbols.
- Then explain what it means, at the level of the class it was drawn for. Two or
  three sentences, no preamble.
- NEVER invent content that is not visible. If the region is blank, illegible, or
  too ambiguous to identify, set "isUnreadable" to true and say plainly what you
  could and could not make out.
- "searchQuery" must be the query you would type to learn more about this topic —
  use correct technical terminology even when the board uses shorthand.
- Keep "title" short enough to fit a panel heading."""

_STRINGS = {"type": "array", "items": {"type": "string"}}
NOTES_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "summary": {"type": "string"},
        "topics": _STRINGS,
        "keyPoints": _STRINGS,
        "definitions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"term": {"type": "string"}, "meaning": {"type": "string"}},
                "required": ["term", "meaning"],
                "additionalProperties": False,
            },
        },
        "formulas": _STRINGS,
        "followUpQuestions": _STRINGS,
    },
    "required": [
        "title",
        "summary",
        "topics",
        "keyPoints",
        "definitions",
        "formulas",
        "followUpQuestions",
    ],
    "additionalProperties": False,
}
LOOKUP_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "kind": {"type": "string", "enum": list(LOOKUP_KINDS)},
        "explanation": {"type": "string"},
        "transcription": {"type": "string"},
        "relatedTerms": _STRINGS,
        "searchQuery": {"type": "string"},
        "isUnreadable": {"type": "boolean"},
    },
    "required": [
        "title",
        "kind",
        "explanation",
        "transcription",
        "relatedTerms",
        "searchQuery",
        "isUnreadable",
    ],
    "additionalProperties": False,
}


# ─── coercion ────────────────────────────────────────────────────────────────
def _text(value: object, limit: int = 4000) -> str:
    return value.strip()[:limit] if isinstance(value, str) else ""


def _texts(value: object, limit: int = 40) -> list[str]:
    if not isinstance(value, list):
        return []
    return [v for v in (_text(x, 600) for x in value) if v][:limit]


def notes_out(data: dict, model: str) -> dict:
    definitions = []
    for item in (
        (data.get("definitions") or [])[:40] if isinstance(data.get("definitions"), list) else []
    ):
        if isinstance(item, dict):
            term, meaning = _text(item.get("term"), 200), _text(item.get("meaning"), 800)
            if term or meaning:
                definitions.append({"term": term, "meaning": meaning})
    return {
        "title": _text(data.get("title"), 160) or "Board notes",
        "summary": _text(data.get("summary"), 2000),
        "topics": _texts(data.get("topics")),
        "keyPoints": _texts(data.get("keyPoints")),
        "definitions": definitions,
        "formulas": _texts(data.get("formulas")),
        "followUpQuestions": _texts(data.get("followUpQuestions")),
        "model": model,
    }


def lookup_out(data: dict, model: str) -> dict:
    kind = _text(data.get("kind"), 20).upper()
    return {
        "title": _text(data.get("title"), 120) or "Selected region",
        # An unknown value from a future model revision degrades to OTHER rather
        # than failing while a teacher waits mid-lesson.
        "kind": kind if kind in LOOKUP_KINDS else "OTHER",
        "explanation": _text(data.get("explanation"), 2000),
        "transcription": _text(data.get("transcription"), 2000),
        "relatedTerms": _texts(data.get("relatedTerms"), 12),
        "searchQuery": _text(data.get("searchQuery"), 200) or _text(data.get("title"), 120),
        "isUnreadable": bool(data.get("isUnreadable")),
        "model": model,
    }


def notes_markdown(notes: dict) -> str:
    """Board notes as a readable Markdown note for My Notes and the class."""
    out = [f"# {notes.get('title') or 'Board notes'}", ""]
    if notes.get("summary"):
        out += [notes["summary"], ""]

    def section(heading: str, items: list[str]) -> None:
        if items:
            out.extend([f"## {heading}", *[f"- {i}" for i in items], ""])

    section("Topics", notes.get("topics") or [])
    section("Key points", notes.get("keyPoints") or [])
    defs = [
        f"**{d.get('term', '')}** — {d.get('meaning', '')}" for d in notes.get("definitions") or []
    ]
    section("Definitions", defs)
    section("Formulas", notes.get("formulas") or [])
    section("Questions to think about", notes.get("followUpQuestions") or [])
    return "\n".join(out).strip() + "\n"


async def vision_json(
    provider,
    *,
    system: str,
    prompt: str,
    image: str,
    schema_name: str,
    schema: dict,
    max_tokens: int,
) -> tuple[dict, str]:
    """One vision call, the reply parsed. Returns (data, model that answered)."""
    if isinstance(provider, OpenAIProvider):
        data = await provider.json_chat(
            system=system,
            schema_name=schema_name,
            schema=schema,
            max_tokens=max_tokens,
            content=[
                {"type": "text", "text": prompt},
                # "high" gives the model the full tile grid, which is what
                # makes handwriting legible.
                {"type": "image_url", "image_url": {"url": image, "detail": "high"}},
            ],
        )
        return data, ai_context.last_model() or provider.model
    if isinstance(provider, AnthropicProvider):
        media, b64 = image[5:].split(";base64,", 1)
        resp = await provider.raw.messages.create(
            model=provider.model,
            max_tokens=max_tokens,
            system=system,
            output_config={"format": {"type": "json_schema", "schema": schema}},
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image",
                            "source": {"type": "base64", "media_type": media, "data": b64},
                        },
                        {"type": "text", "text": prompt},
                    ],
                }
            ],
        )
        ai_context.record(*AnthropicProvider._tokens(resp), model=provider.model)
        text = next((b.text for b in resp.content if getattr(b, "type", None) == "text"), "")
        return parse_json_object(text), provider.model
    raise RuntimeError("No AI provider that can read images is configured.")


__all__ = [
    "BoardImageError",
    "LOOKUP_FEATURE",
    "LOOKUP_SCHEMA",
    "LOOKUP_SYSTEM",
    "MAX_IMAGE_BYTES",
    "NOTES_FEATURE",
    "NOTES_SCHEMA",
    "NOTES_SYSTEM",
    "image_data_url",
    "lookup_out",
    "notes_markdown",
    "notes_out",
    "vision_json",
]
