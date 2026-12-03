"""ORM → dict helper that stringifies UUID columns for Pydantic `str` fields."""

from __future__ import annotations

import uuid


def orm_to_dict(obj) -> dict:
    """Copy an ORM row into a plain dict, converting UUIDs to strings.

    Converts by VALUE TYPE, not by column name. The previous rule matched only
    ``id`` and ``*_id``, so a UUID column named for its role — ``submitted_by``,
    ``reviewed_by``, ``created_by`` — reached Pydantic as a ``uuid.UUID`` and
    failed ``str`` validation with a 500. The bug stayed latent until a schema
    first exposed such a column.
    """
    out: dict = {}
    for col in obj.__table__.columns:
        val = getattr(obj, col.name)
        out[col.name] = str(val) if isinstance(val, uuid.UUID) else val
    return out
