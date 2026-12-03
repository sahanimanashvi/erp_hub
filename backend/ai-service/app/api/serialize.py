"""ORM → dict helper that stringifies UUID columns for Pydantic `str` fields."""

from __future__ import annotations

import uuid


def orm_to_dict(obj) -> dict:
    """Copy an ORM row into a plain dict, converting UUIDs to strings.

    Converts by VALUE TYPE, not by column name. The previous rule matched only
    ``id`` and ``*_id``, so a UUID column named for its role — ``approved_by``,
    ``created_by`` — was passed through as a ``uuid.UUID`` and failed Pydantic's
    ``str`` validation. That stayed latent while no schema exposed such a column,
    and surfaced the moment sign-off added ``approved_by`` to ReportOut.
    """
    out: dict = {}
    for col in obj.__table__.columns:
        val = getattr(obj, col.name)
        out[col.name] = str(val) if isinstance(val, uuid.UUID) else val
    return out
