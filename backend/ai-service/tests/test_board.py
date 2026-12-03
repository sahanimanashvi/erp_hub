"""The smart board: what a board may send, and what it always gets back.

The board app decodes strictly, so every field must be present and typed
whatever the model returned; and an image is judged by its bytes, not by the
type the device claims.
"""

from __future__ import annotations

import base64
import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app import board  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 64


def test_an_image_is_judged_by_its_bytes():
    url = board.image_data_url(base64.b64encode(PNG).decode())
    assert url.startswith("data:image/png;base64,")
    # A data URL claiming JPEG but carrying PNG bytes comes back as PNG.
    assert board.image_data_url(
        "data:image/jpeg;base64," + base64.b64encode(PNG).decode()
    ).startswith("data:image/png")


@pytest.mark.parametrize(
    ("raw", "status"),
    [
        ("", 422),
        ("not base64!", 422),
        (base64.b64encode(b"tiny").decode(), 422),
        (base64.b64encode(b"GIF89a" + b"0" * 64).decode(), 422),
    ],
)
def test_unusable_images_are_refused_with_a_reason(raw, status):
    with pytest.raises(board.BoardImageError) as e:
        board.image_data_url(raw)
    assert e.value.status_code == status and str(e.value)


def test_an_oversized_image_is_413():
    big = b"\xff\xd8\xff" + b"0" * (board.MAX_IMAGE_BYTES + 1)
    with pytest.raises(board.BoardImageError) as e:
        board.image_data_url(base64.b64encode(big).decode())
    assert e.value.status_code == 413


def test_notes_always_carry_every_field():
    out = board.notes_out(
        {
            "title": " Photosynthesis ",
            "keyPoints": ["Light", 5, ""],
            "definitions": [{"term": "ATP"}, "junk", {}],
        },
        "gpt-4o",
    )
    assert set(out) == {
        "title",
        "summary",
        "topics",
        "keyPoints",
        "definitions",
        "formulas",
        "followUpQuestions",
        "model",
    }
    assert out["title"] == "Photosynthesis" and out["keyPoints"] == ["Light"]
    assert out["definitions"] == [{"term": "ATP", "meaning": ""}]
    assert board.notes_out({}, "m")["title"] == "Board notes"


def test_an_unknown_lookup_kind_degrades_to_other():
    out = board.lookup_out({"kind": "hologram", "title": "", "isUnreadable": 1}, "m")
    assert (
        out["kind"] == "OTHER" and out["title"] == "Selected region" and out["isUnreadable"] is True
    )
    assert board.lookup_out({"kind": "equation"}, "m")["kind"] == "EQUATION"


def test_saved_notes_read_as_a_document():
    md = board.notes_markdown(
        {
            "title": "Cells",
            "summary": "What a cell is.",
            "keyPoints": ["Nucleus"],
            "definitions": [{"term": "Cell", "meaning": "Unit of life"}],
            "formulas": [],
            "followUpQuestions": ["Why?"],
        }
    )
    assert md.startswith("# Cells\n\nWhat a cell is.")
    assert "## Key points\n- Nucleus" in md and "**Cell** — Unit of life" in md
    assert "## Formulas" not in md
