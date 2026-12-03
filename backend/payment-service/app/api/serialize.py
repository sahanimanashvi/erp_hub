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


def receipt_no(payment_or_id) -> str:
    """The receipt number a payment is known by, everywhere.

    One payment is shown in four places — the fee desk's receipt, the receipt
    report, the audit trail and the parent portal — and they have to agree, so it
    is resolved here rather than formatted per screen.

    A payment recorded since the numbering engine carries the school's own
    configured number (master spec §27). Anything older falls back to the derived
    form, which is what those four screens already showed and what the migration
    backfilled — so no receipt a parent is holding changed its number.
    """
    stored = getattr(payment_or_id, "receipt_no", None)
    if stored:
        return str(stored)
    ident = getattr(payment_or_id, "id", payment_or_id)
    return f"RCP/{str(ident)[:8].upper()}"
