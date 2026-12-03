"""Settings → Custom Fields: the fields a school adds for itself.

Master spec §5. A school defines a field once — key, label, type, required,
options, validation, who may see it, where it shows — and it appears on that
entity's form, comes back on its reads, and travels into its exports. No
migration, because the values live in the entity's existing JSONB bag under
``custom`` (see ``skolar_common.custom_fields``).

Two rules worth naming:

* A key is immutable once created. It is what the stored values are filed under,
  what an export column is headed with and what a document template refers to;
  renaming it would orphan every value already collected. The label is what a
  school actually wanted to change, and that is editable.
* Deleting a definition deactivates it. The values already collected stay in the
  bag, so a field switched off by mistake loses nothing when it is switched back
  on. ``?purge=true`` is the explicit, separate act of removing the values too.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status
from skolar_common.custom_fields import (
    CHOICE_TYPES,
    ENTITIES,
    ENTITY_KEYS,
    FIELD_TYPES,
    VALUES_KEY,
    CustomFieldDefinition,
    validate_key,
)
from skolar_common.exceptions import AppError, ConflictError, NotFoundError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.schemas import (
    CustomFieldCreate,
    CustomFieldOut,
    CustomFieldUpdate,
    MessageOut,
)

router = APIRouter(prefix="/api/erp/custom-fields", tags=["custom-fields"])

_read = require(Permission.ERP_READ)
_manage = require(Permission.ERP_MANAGE)


def _out(row: CustomFieldDefinition) -> CustomFieldOut:
    return CustomFieldOut(
        id=str(row.id),
        entity=row.entity,
        field_key=row.field_key,
        label=row.label,
        help_text=row.help_text,
        data_type=row.data_type,
        required=row.required,
        default_value=row.default_value,
        options=list(row.options or []),
        validation=dict(row.validation or {}),
        visibility=dict(row.visibility or {}),
        display_order=row.display_order,
        active=row.active,
    )


async def definitions_for(
    db: AsyncSession, entity: str, *, active_only: bool = True
) -> list[CustomFieldDefinition]:
    """One entity's definitions, in display order. The one place that reads them,
    so a form, a save and an export cannot disagree about the field list."""
    stmt = select(CustomFieldDefinition).where(CustomFieldDefinition.entity == entity)
    if active_only:
        stmt = stmt.where(CustomFieldDefinition.active.is_(True))
    return list(
        (
            await db.execute(
                stmt.order_by(
                    CustomFieldDefinition.display_order, CustomFieldDefinition.created_at
                )
            )
        ).scalars()
    )


@router.get("/entities")
async def list_entities(_: Principal = Depends(_read)) -> dict:
    """What a school may add fields to, and the types it may choose from."""
    return {
        "entities": [{"key": e.key, "label": e.label} for e in ENTITIES],
        "types": list(FIELD_TYPES),
        "choice_types": sorted(CHOICE_TYPES),
    }


@router.get("", response_model=list[CustomFieldOut])
async def list_fields(
    entity: str | None = Query(default=None),
    include_inactive: bool = Query(default=False),
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[CustomFieldOut]:
    stmt = select(CustomFieldDefinition)
    if entity:
        if entity not in ENTITY_KEYS:
            raise NotFoundError(f"There is nothing called '{entity}' to add fields to")
        stmt = stmt.where(CustomFieldDefinition.entity == entity)
    if not include_inactive:
        stmt = stmt.where(CustomFieldDefinition.active.is_(True))
    rows = (
        await db.execute(
            stmt.order_by(
                CustomFieldDefinition.entity,
                CustomFieldDefinition.display_order,
                CustomFieldDefinition.created_at,
            )
        )
    ).scalars()
    return [_out(r) for r in rows]


@router.post("", response_model=CustomFieldOut, status_code=status.HTTP_201_CREATED)
async def create_field(
    body: CustomFieldCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CustomFieldOut:
    if body.entity not in ENTITY_KEYS:
        raise NotFoundError(f"There is nothing called '{body.entity}' to add fields to")
    try:
        key = validate_key(body.field_key)
    except ValueError as exc:
        raise AppError(str(exc)) from None
    if body.data_type in CHOICE_TYPES and not body.options:
        raise AppError(f"{body.label} is a list to choose from, so it needs at least one choice")
    await _refuse_same_label(db, body.entity, body.label)

    clash = (
        await db.execute(
            select(CustomFieldDefinition).where(
                CustomFieldDefinition.entity == body.entity,
                CustomFieldDefinition.field_key == key,
            )
        )
    ).scalar_one_or_none()
    if clash is not None:
        raise ConflictError(
            f"This school already has a '{key}' field on {body.entity}"
            + ("" if clash.active else " — it is switched off; switch it back on instead")
        )

    row = CustomFieldDefinition(
        school_id=active_school_id(principal),
        entity=body.entity,
        field_key=key,
        label=body.label,
        help_text=body.help_text,
        data_type=body.data_type,
        required=body.required,
        default_value=body.default_value,
        options=distinct_options([o.model_dump() for o in body.options]),
        validation=body.validation,
        visibility=body.visibility,
        display_order=body.display_order,
        active=body.active,
        created_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    out = _out(row)
    await db.commit()
    return out


def distinct_options(options: list[dict]) -> list[dict]:
    """Each choice once, by its value, spacing tidied (Principal BUG-343)."""
    seen: set[str] = set()
    out: list[dict] = []
    for o in options:
        value = " ".join(str(o.get("value") or "").split())
        if value and value.lower() not in seen:
            seen.add(value.lower())
            out.append({**o, "value": value, "label": " ".join(str(o.get("label") or value).split())})
    return out


async def _refuse_same_label(db: AsyncSession, entity: str, label: str, exclude_id=None) -> None:
    """Two fields with one label on one form cannot be told apart (BUG-340)."""
    want = " ".join(str(label).split()).lower()
    stmt = select(CustomFieldDefinition).where(CustomFieldDefinition.entity == entity)
    for f in (await db.execute(stmt)).scalars():
        if exclude_id is not None and f.id == exclude_id:
            continue
        if " ".join(str(f.label).split()).lower() == want:
            raise ConflictError(f"{entity.title()} already has a field called '{f.label}'.")


@router.patch("/{field_id}", response_model=CustomFieldOut)
async def update_field(
    field_id: str,
    body: CustomFieldUpdate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CustomFieldOut:
    """Change everything about a field except its key (see the module docstring)."""
    row = (
        await db.execute(
            select(CustomFieldDefinition).where(CustomFieldDefinition.id == field_id)
        )
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That field no longer exists")

    touched = body.model_dump(exclude_unset=True)
    if "data_type" in touched and touched["data_type"] != row.data_type:
        # Values already collected were coerced as the old type. Changing it
        # would leave the field reading back values it now says are invalid, so
        # the honest move is a new field.
        raise AppError(
            f"A field's type cannot change once it holds answers. Add a new field "
            f"and switch '{row.label}' off."
        )
    if "options" in touched and touched["options"] is not None:
        row.options = distinct_options([o if isinstance(o, dict) else o.model_dump() for o in body.options or []])
    if "label" in touched and " ".join(str(touched["label"]).split()).lower() != " ".join(str(row.label).split()).lower():
        await _refuse_same_label(db, row.entity, touched["label"], exclude_id=row.id)
    if row.data_type in CHOICE_TYPES and not row.options:
        raise AppError(f"{row.label} is a list to choose from, so it needs at least one choice")

    for field in ("label", "help_text", "required", "default_value", "validation",
                  "visibility", "display_order", "active"):
        if field in touched:
            setattr(row, field, touched[field])
    await db.flush()
    out = _out(row)
    await db.commit()
    return out


@router.delete("/{field_id}", response_model=MessageOut)
async def delete_field(
    field_id: str,
    purge: bool = Query(
        default=False,
        description="Also remove the answers already collected. Cannot be undone.",
    ),
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> MessageOut:
    row = (
        await db.execute(
            select(CustomFieldDefinition).where(CustomFieldDefinition.id == field_id)
        )
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("That field no longer exists")

    from skolar_common.custom_fields import column_for

    row.active = False
    message = f"'{row.label}' is switched off. The answers already collected are kept."
    if purge:
        # One statement per entity, keyed by the bag column, with the field key
        # bound — never interpolated, because a key reaching SQL as text is how a
        # settings screen becomes an injection surface.
        table = {"student": "students", "staff": "staff",
                 "admission": "admission_applications", "guardian": "guardians"}[row.entity]
        column = column_for(row.entity)
        await db.execute(
            text(
                f"UPDATE {table} SET {column} = "  # noqa: S608 — table/column from a closed map
                f"jsonb_set({column}, ARRAY[:bag], ({column} -> :bag) - :key) "
                f"WHERE school_id = :sch AND {column} -> :bag ? :key"
            ),
            {"bag": VALUES_KEY, "key": row.field_key, "sch": active_school_id(principal)},
        )
        await db.delete(row)
        message = f"'{row.label}' and every answer to it have been removed."
    await db.commit()
    return MessageOut(message=message)
