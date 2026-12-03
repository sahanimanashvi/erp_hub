"""SEC-075: Start Admission says when the photo chosen is not an image.

Admissions > Start Admission, student Photo, a .pdf chosen (through "All files"
or a drop, since the picker filters to images): nothing happened at all - no
message, no preview. The input handed the file straight to fileToDataUrl, which
cannot decode a pdf, and nothing caught the rejection. It now checks the type
first and answers "That file is not an image.", the sentence PhotoPicker uses.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
START = (
    ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)"
    / "admissions" / "start" / "page.tsx"
)


def test_the_photo_is_checked_before_it_is_read() -> None:
    source = START.read_text(encoding="utf-8")
    check = source.index('if (!file.type.startsWith("image/"))')
    assert check < source.index('set("photoUrl", await fileToDataUrl(file))')
    assert 'setPhotoErr("That file is not an image.")' in source


def test_the_photo_input_goes_through_the_check_and_shows_its_message() -> None:
    source = START.read_text(encoding="utf-8")
    assert "onChange={(e) => { void pickPhoto(e.target.files?.[0]);" in source
    assert "{photoErr && <p" in source
