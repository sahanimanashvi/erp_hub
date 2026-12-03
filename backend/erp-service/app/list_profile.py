"""Keeping the ``profile`` blob out of list responses' way.

``Staff.profile`` and ``Student.profile`` are free-form JSONB, and the portals
read a dozen small keys out of them in list views — department, category,
payroll, hostel, transport, the ID-card fields. So the blob cannot simply be
dropped from a list; those screens would go blank.

What CAN go is the part no list has ever rendered. Measured on the live staff
roster, one page of 100 employees was 215 KB, of which:

    documents   113 KB   (base64 Word files, largest single value 57 KB)
    photoUrl     64 KB   (base64 images, largest 38 KB)
    everything    5 KB   <- the only part a list actually uses

88 of those 100 records were under 1 KB. Four carried 180 KB between them. The
payload is therefore not merely large, it is *unboundedly* large: it grows every
time anyone attaches a file to a staff member, forever, and slows every roster in
the app and all five portals when they do.

So a list response keeps the small keys and loses the attachments. The full blob
is still served by the detail endpoint, which is where a document viewer or a
profile page reads it from, and which fetches exactly one record.

This is a stop-gap in front of the real fix: files do not belong in a database
row at all, and ``skolar_common.storage`` exists to put them somewhere else. Once
they are URLs rather than base64, a profile is small and this module mostly stops
mattering — except for ``documents``, which a list still has no use for.
"""

from __future__ import annotations

import re

#: Keys a list response never renders, whatever they contain.
_DROP_ALWAYS = ("documents",)

#: `data:<mime>;base64,....` — an entire file inlined into a JSON string.
_INLINE_BLOB = re.compile(r"^data:[^;,]*;base64,", re.IGNORECASE)

#: Below this a data: URI is a tiny icon and not worth the surgery.
_BLOB_FLOOR = 512


def _is_inline_blob(value: object) -> bool:
    return (
        isinstance(value, str)
        and len(value) > _BLOB_FLOOR
        and _INLINE_BLOB.match(value) is not None
    )


def slim(profile: dict | None) -> dict:
    """The profile as a LIST should carry it.

    Drops attachments and any other value that turns out to be a whole file
    inlined as base64. A key whose blob is removed is reported as ``<key>_inline:
    True`` rather than silently vanishing, so a client can tell "there is a photo,
    fetch the record to see it" apart from "there is no photo" — the two need
    different UI, and a bare omission cannot express the difference.
    """
    if not profile:
        return {}

    out: dict = {}
    for key, value in profile.items():
        if key in _DROP_ALWAYS:
            if value:
                # Just the count: enough for a "3 documents" badge without the
                # 57 KB behind it.
                out["documents_count"] = len(value) if isinstance(value, list) else 1
            continue
        if _is_inline_blob(value):
            out[f"{key}_inline"] = True
            continue
        out[key] = value
    return out


def slim_row(row: dict) -> dict:
    """A serialized ORM row with its profile slimmed. Returns a new dict."""
    if "profile" not in row:
        return row
    return {**row, "profile": slim(row.get("profile"))}


__all__ = ["slim", "slim_row"]
