"""The custom-field engine — a school adds its own fields without a migration.

Master spec §5: a school should be able to collect Aadhaar number, blood group,
house, previous school or anything else it needs, with a label, a type, a
required flag, options and validation rules — and "do not create database
migrations for every school-created custom field".

So a definition is a row and a value lives in the entity's existing JSONB bag
(``students.profile``, ``staff.profile``, ``admission_applications.extra``),
under the reserved ``custom`` key:

    profile = {"bloodGroup": "B+",            # the built-in form's own fields
               "custom": {"aadhaar": "1234"}} # this engine's

Kept separate deliberately: a school could otherwise define a field whose key
collides with one the built-in form writes, and the two would overwrite each
other silently.

Validation is pure and lives here, so the same rules apply wherever a value is
written — the ERP's student form, a bulk import, the admission form — and the
errors come back in the shape §45 requires, one per field, for the frontend to
attach to the right input.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from sqlalchemy import Boolean, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from .models import TenantModel

# The bag key every custom value lives under.
VALUES_KEY = "custom"


@dataclass(frozen=True)
class Entity:
    """An entity a school may add fields to, and the column its values live in."""

    key: str
    label: str
    column: str


ENTITIES: tuple[Entity, ...] = (
    Entity("student", "Student", "profile"),
    Entity("staff", "Staff member", "profile"),
    Entity("admission", "Admission application", "extra"),
    Entity("guardian", "Parent / guardian", "extra"),
)

ENTITY_KEYS: frozenset[str] = frozenset(e.key for e in ENTITIES)
_ENTITY_BY_KEY = {e.key: e for e in ENTITIES}

FIELD_TYPES: tuple[str, ...] = (
    "text", "textarea", "number", "decimal", "date", "datetime", "boolean",
    "select", "multiselect", "file", "image", "email", "phone", "url",
)

# Types whose value is chosen from ``options``; a definition of one without
# options is refused at creation, because it would render an empty dropdown.
CHOICE_TYPES: frozenset[str] = frozenset({"select", "multiselect"})

_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s.]+\.[^@\s]+$")
_PHONE_RE = re.compile(r"^[+()\-\s0-9]{6,20}$")
_URL_RE = re.compile(r"^https?://[^\s]{3,}$")


class CustomFieldDefinition(TenantModel):
    """One field one school added to one entity."""

    __tablename__ = "custom_field_definitions"

    entity: Mapped[str] = mapped_column(String(32), nullable=False)
    field_key: Mapped[str] = mapped_column(String(40), nullable=False)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    help_text: Mapped[str | None] = mapped_column(Text)
    data_type: Mapped[str] = mapped_column(String(16), nullable=False)
    required: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    default_value: Mapped[str | None] = mapped_column(Text)
    # [{"value": "a", "label": "A"}] for select / multiselect.
    options: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    # {min, max, min_length, max_length, pattern} — whichever apply to the type.
    validation: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    # {roles: [...], show_in_list: bool, show_in_export: bool}. Roles is who may
    # SEE the field; the API enforces it, the form only reflects it.
    visibility: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    display_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


def column_for(entity: str) -> str:
    """The JSONB column an entity's custom values live in."""
    e = _ENTITY_BY_KEY.get(entity)
    if e is None:
        raise KeyError(entity)
    return e.column


def validate_key(key: str) -> str:
    """A field key is a stable identifier, not a label.

    Lower case, starts with a letter, letters/digits/underscore. It ends up in a
    JSON document, an export header and a document-template variable, so a key
    with a space or a dot in it breaks one of the three later rather than here.
    """
    k = (key or "").strip()
    if not _KEY_RE.match(k):
        raise ValueError(
            "A field key starts with a letter and uses only lower-case letters, "
            "digits and underscores (for example: previous_school)"
        )
    if k == VALUES_KEY:
        raise ValueError(f"'{VALUES_KEY}' is reserved — it is where the values themselves live")
    return k


@dataclass(frozen=True)
class FieldError:
    """One field-level error, in the shape §45 asks the API to return."""

    field: str
    message: str


def _options_of(definition) -> list[str]:
    out: list[str] = []
    for o in (getattr(definition, "options", None) or []):
        if isinstance(o, dict):
            v = o.get("value")
            if v is not None:
                out.append(str(v))
        elif o is not None:
            out.append(str(o))
    return out


def _coerce(definition, raw) -> object:
    """One value, as its type. Raises ValueError with a message for a person."""
    t = definition.data_type
    label = definition.label

    if t in {"text", "textarea"}:
        return str(raw)
    if t == "number":
        try:
            return int(str(raw).strip())
        except (TypeError, ValueError):
            raise ValueError(f"{label} must be a whole number") from None
    if t == "decimal":
        try:
            # Through Decimal, then out as a float for JSON: str() would make the
            # value a string in the bag and a later comparison silently textual.
            return float(Decimal(str(raw).strip()))
        except (TypeError, ValueError, InvalidOperation):
            raise ValueError(f"{label} must be a number") from None
    if t == "boolean":
        if isinstance(raw, bool):
            return raw
        s = str(raw).strip().lower()
        if s in {"true", "yes", "1", "y"}:
            return True
        if s in {"false", "no", "0", "n"}:
            return False
        raise ValueError(f"{label} must be yes or no")
    if t == "date":
        try:
            return date.fromisoformat(str(raw)[:10]).isoformat()
        except ValueError:
            raise ValueError(f"{label} must be a date (YYYY-MM-DD)") from None
    if t == "datetime":
        try:
            return datetime.fromisoformat(str(raw).replace("Z", "+00:00")).isoformat()
        except ValueError:
            raise ValueError(f"{label} must be a date and time") from None
    if t == "email":
        s = str(raw).strip()
        if not _EMAIL_RE.match(s):
            raise ValueError(f"{label} must be an email address")
        return s
    if t == "phone":
        s = str(raw).strip()
        if not _PHONE_RE.match(s):
            raise ValueError(f"{label} must be a phone number")
        return s
    if t == "url":
        s = str(raw).strip()
        if not _URL_RE.match(s):
            raise ValueError(f"{label} must be a web address starting http:// or https://")
        return s
    if t == "select":
        s = str(raw)
        allowed = _options_of(definition)
        if allowed and s not in allowed:
            raise ValueError(f"{label} must be one of: {', '.join(allowed)}")
        return s
    if t == "multiselect":
        values = raw if isinstance(raw, list) else [raw]
        allowed = _options_of(definition)
        out = [str(v) for v in values if str(v) != ""]
        if allowed:
            bad = [v for v in out if v not in allowed]
            if bad:
                raise ValueError(f"{label}: {', '.join(bad)} is not one of its choices")
        return out
    if t in {"file", "image"}:
        # A stored reference (the storage key or URL the upload returned), never
        # bytes: the bag is read on every list query.
        s = str(raw).strip()
        if len(s) > 1024:
            raise ValueError(f"{label} must be an uploaded file reference")
        return s
    raise ValueError(f"{label} has an unknown field type ({t})")


def _apply_rules(definition, value) -> None:
    """The definition's own validation rules, after coercion."""
    rules = getattr(definition, "validation", None) or {}
    label = definition.label
    t = definition.data_type

    if t in {"number", "decimal"}:
        lo, hi = rules.get("min"), rules.get("max")
        if lo is not None and value < float(lo):
            raise ValueError(f"{label} cannot be less than {lo}")
        if hi is not None and value > float(hi):
            raise ValueError(f"{label} cannot be more than {hi}")
    if isinstance(value, str):
        lo, hi = rules.get("min_length"), rules.get("max_length")
        if lo is not None and len(value) < int(lo):
            raise ValueError(f"{label} must be at least {lo} characters")
        if hi is not None and len(value) > int(hi):
            raise ValueError(f"{label} must be at most {hi} characters")
        pattern = rules.get("pattern")
        if pattern:
            try:
                ok = re.match(str(pattern), value) is not None
            except re.error:
                # A school typed a broken pattern into Settings. Refusing every
                # value because of it would make the field unfillable, so the
                # rule is skipped and the field still saves.
                ok = True
            if not ok:
                raise ValueError(rules.get("pattern_message") or f"{label} is not in the expected format")
    if t == "multiselect":
        lo, hi = rules.get("min_selected"), rules.get("max_selected")
        if lo is not None and len(value) < int(lo):
            raise ValueError(f"{label}: choose at least {lo}")
        if hi is not None and len(value) > int(hi):
            raise ValueError(f"{label}: choose at most {hi}")


def _is_blank(raw) -> bool:
    return raw is None or (isinstance(raw, str) and raw.strip() == "") or raw == []


def validate_values(
    definitions,
    submitted: dict | None,
    *,
    partial: bool = False,
) -> tuple[dict, list[FieldError]]:
    """Clean one entity's custom values against its definitions.

    Returns ``(cleaned, errors)``. Every error names its field, so §45's
    field-level mapping works and the form can attach each message to its input.

    ``partial=True`` is an edit of some fields: a required field that was not
    submitted at all is left alone rather than reported missing — the value
    already on the record is not being changed. A required field submitted
    *empty* is still an error, in both modes, because that is a person clearing
    something the school said it needs.

    Values with no active definition are dropped, not kept: a field a school
    retired must stop travelling with every save, or the bag grows for ever and
    an export shows a column nobody can explain.
    """
    submitted = submitted or {}
    cleaned: dict = {}
    errors: list[FieldError] = []

    for d in definitions:
        if not getattr(d, "active", True):
            continue
        key = d.field_key
        present = key in submitted
        raw = submitted.get(key)

        if not present:
            if partial:
                continue
            if d.default_value not in (None, ""):
                raw = d.default_value
            elif d.required:
                errors.append(FieldError(key, f"{d.label} is required"))
                continue
            else:
                continue
        elif _is_blank(raw):
            if d.required:
                errors.append(FieldError(key, f"{d.label} is required"))
            # A cleared optional field is recorded as cleared, so the value it
            # replaces does not survive the save.
            else:
                cleaned[key] = None
            continue

        try:
            value = _coerce(d, raw)
            _apply_rules(d, value)
        except ValueError as exc:
            errors.append(FieldError(key, str(exc)))
            continue
        cleaned[key] = value

    return cleaned, errors


def merge_into_bag(bag: dict | None, cleaned: dict, *, replace: bool = False) -> dict:
    """The entity's JSONB bag with the custom values folded in.

    Merged by default, so saving one screen does not erase fields another screen
    owns. ``replace=True`` is for a form that renders every field and therefore
    speaks for all of them. A ``None`` value always removes its key: that is the
    difference between "not mentioned" and "cleared".
    """
    out = dict(bag or {})
    existing = dict(out.get(VALUES_KEY) or {})
    merged = cleaned if replace else {**existing, **cleaned}
    out[VALUES_KEY] = {k: v for k, v in merged.items() if v is not None}
    return out


def values_of(bag: dict | None) -> dict:
    """The custom values in a bag, for a response or an export."""
    return dict((bag or {}).get(VALUES_KEY) or {})


def visible_to(definition, role: str | None) -> bool:
    """Whether a role may see this field. No roles configured means everyone."""
    roles = (getattr(definition, "visibility", None) or {}).get("roles") or []
    return not roles or (role is not None and role in roles)


__all__ = [
    "CHOICE_TYPES", "ENTITIES", "ENTITY_KEYS", "FIELD_TYPES", "VALUES_KEY",
    "CustomFieldDefinition", "Entity", "FieldError", "column_for",
    "merge_into_bag", "validate_key", "validate_values", "values_of", "visible_to",
]
