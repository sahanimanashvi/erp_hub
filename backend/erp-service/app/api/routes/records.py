"""Generic per-module record CRUD — one flexible store behind many list-style
modules (visitors, inventory, hostel, events, notices, gallery, …).

Each record is ``{module, data}`` where ``data`` is an arbitrary JSON object the
UI defines. Scoped by RLS + ``module`` so modules never see each other's rows."""

from __future__ import annotations

import uuid
from datetime import date as date_cls
from datetime import timedelta

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import ConflictError, ForbiddenError, NotFoundError
from skolar_common.rbac import Permission, Principal
from sqlalchemy import Numeric, and_, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app import record_rules
from app.api.routes.holidays import HOLIDAY_MODULE, announce_event as _announce_if_event, announce_holiday as _announce_if_holiday
from app.api.routes.newsletters import announce_newsletter as _announce_if_newsletter
from app.models import ModuleRecord, SchoolSetting
from app.payroll_engine import merged_rules
from app.school_clock import on_school_clock, school_now
from app.schemas import ModuleRecordIn, ModuleRecordOut

router = APIRouter(prefix="/api/erp/records", tags=["records"])

_read = require(Permission.ERP_READ)

_MODULE_MAX = 48

# Modules that hold pay and money. Every staff login holds ERP_READ, so without
# these a teacher could read each colleague's salary structure or the school's
# vouchers from this generic store. A prefix names a family of modules.
_SENSITIVE_PREFIXES: tuple[tuple[str, Permission], ...] = (
    ("hr-", Permission.HR_READ),        # salary heads, structures, payments
    ("pay-scales", Permission.HR_READ),
    ("fin-", Permission.FEE_MANAGE),    # vouchers, heads, accounts, transfers
)

# Writing them needs the office they belong to as well as ERP_MANAGE. Every
# office module a designation can tick adds ERP_MANAGE (Transport, Operations,
# Configuration...; skolar_common/module_access.py), and the read rule above
# was the only one: a transport clerk could create or rewrite salary
# structures and salary payments, or a finance account (which syncs into the
# ledger), and PATCH answered with the whole stored record. The pay records
# are the HR office's (the Employee module grants HR_READ + STAFF_WRITE), the
# finance records the fee office's (FEE_MANAGE).
_SENSITIVE_WRITES: tuple[tuple[str, tuple[Permission, ...]], ...] = (
    ("hr-", (Permission.HR_READ, Permission.STAFF_WRITE)),
    ("pay-scales", (Permission.HR_READ, Permission.STAFF_WRITE)),
    ("fin-", (Permission.FEE_MANAGE,)),
)


# Product Inventory keeps its stock book in this store: a product's opening
# quantity on an `inv-product` row, and every receipt and issue as an
# `inv-stock-in` / `inv-stock-out` row. "How many are on the shelf" is therefore
# opening + IN - OUT, exactly as the portal's useInventory computes it.
#
# Until now that sum was only ever checked in the browser, against the figure
# that tab happened to have loaded. Two tabs issuing the last five units both
# passed their own check and both were accepted, leaving Available at -5
# (INV-069). The rule belongs here, where there is one copy of the numbers.
PRODUCT_MODULE = "inv-product"
STOCK_IN_MODULE = "inv-stock-in"
STOCK_OUT_MODULE = "inv-stock-out"

# The Student Store keeps a stock book of its own (sheet round 11, BUG-152):
# what the store sells students - uniforms, diaries, books - is counted apart
# from the school's own inventory, the same way (opening + IN - OUT), and an
# order delivered to a student is an OUT of the store's book.
STORE_PRODUCT_MODULE = "inv-store-product"
STORE_STOCK_IN_MODULE = "inv-store-stock-in"
STORE_STOCK_OUT_MODULE = "inv-store-stock-out"
STORE_ORDER_MODULE = "orders"
PURCHASE_ORDER_MODULE = "purchase-orders"

# (product module, stock in module, stock out module) of each book.
SCHOOL_BOOK = (PRODUCT_MODULE, STOCK_IN_MODULE, STOCK_OUT_MODULE)
STORE_BOOK = (STORE_PRODUCT_MODULE, STORE_STOCK_IN_MODULE, STORE_STOCK_OUT_MODULE)
_BOOK_OF_PRODUCT = {book[0]: book for book in (SCHOOL_BOOK, STORE_BOOK)}
_BOOK_OF_OUT = {book[2]: book for book in (SCHOOL_BOOK, STORE_BOOK)}


def _num(value: object) -> float:
    """A quantity out of a JSON bag the UI owns, which may hold "5" or 5 or junk."""
    try:
        return float(str(value).strip())
    except (TypeError, ValueError):
        return 0.0


async def _sum_qty(db: AsyncSession, *, school_id, module: str, product: str, exclude_id=None) -> float:
    stmt = select(
        func.coalesce(func.sum(func.cast(ModuleRecord.data["qty"].astext, Numeric)), 0)
    ).where(
        ModuleRecord.school_id == school_id,
        ModuleRecord.module == module,
        ModuleRecord.data["product"].astext == product,
        ModuleRecord.data["retired"].astext.is_distinct_from("true"),
    )
    if exclude_id is not None:
        stmt = stmt.where(ModuleRecord.id != exclude_id)
    return float(await db.scalar(stmt) or 0)


async def _assert_stock_available(
    db: AsyncSession, *, school_id, data: dict, exclude_id=None, book: tuple[str, str, str] = SCHOOL_BOOK,
) -> None:
    """Refuse an issue that would take a product below zero.

    Takes a transaction-scoped advisory lock on the school's product first, so
    two issues racing for the last units are decided one after the other rather
    than both reading the same "available" and both being written. The lock is
    released when the transaction ends, and it is per product, so unrelated
    stock-outs do not queue behind each other.
    """
    product = str((data or {}).get("product") or "").strip()
    qty = _num((data or {}).get("qty"))
    # Nothing to check: a row with no product or no quantity is the UI's problem,
    # and it cannot make stock negative on its own.
    if not product or qty <= 0:
        return
    product_module, in_module, out_module = book
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtext(:key)::bigint)"),
        {"key": f"{school_id}:{product}" if book == SCHOOL_BOOK else f"{school_id}:{out_module}:{product}"},
    )
    opening = float(await db.scalar(
        select(func.coalesce(func.sum(func.cast(ModuleRecord.data["opening"].astext, Numeric)), 0))
        .where(
            ModuleRecord.school_id == school_id,
            ModuleRecord.module == product_module,
            ModuleRecord.data["name"].astext == product,
        )
    ) or 0)
    received = await _sum_qty(db, school_id=school_id, module=in_module, product=product)
    issued = await _sum_qty(
        db, school_id=school_id, module=out_module, product=product, exclude_id=exclude_id,
    )
    available = opening + received - issued
    if qty > available:
        # The words the portal already uses for this, so the two agree.
        raise ConflictError(
            f"Insufficient stock \u2014 {product} has only {_plain(available)} in stock"
        )


def _plain(n: float) -> str:
    """5.0 -> "5", 4.5 -> "4.5" - a stock figure read out to a person."""
    return str(int(n)) if float(n).is_integer() else str(n)


async def _rename_movements(
    db: AsyncSession, *, school_id, old_name: str, new_name: str, book: tuple[str, str, str] = SCHOOL_BOOK,
) -> None:
    """Carry a product's stock book with it when the product is renamed.

    A movement names its product as text - the stock book is `{product, qty, …}`
    JSON - so renaming the product left every receipt and issue pointing at a
    name that no longer existed. The new name read Stock In 0 / Stock Out 0 and
    an Available of nothing but its opening quantity, while the register went on
    listing the history under a product nobody could find (INV-050). Renaming it
    back reunited them, which is what showed the link was the name.

    Keyed on the name rather than on the product's id because that is how the
    rows were written; giving movements an id instead would mean migrating every
    row a school already has, and the two screens that read them.
    """
    if not old_name or not new_name or old_name == new_name:
        return
    for module in book[1:]:
        rows = list((await db.execute(
            select(ModuleRecord).where(
                ModuleRecord.school_id == school_id,
                ModuleRecord.module == module,
                ModuleRecord.data["product"].astext == old_name,
                ModuleRecord.data["retired"].astext.is_distinct_from("true"),
            )
        )).scalars())
        for movement in rows:
            # Rebind the whole bag: JSONB columns are replaced, not patched.
            movement.data = {**(movement.data or {}), "product": new_name}


async def _retire_movements(db: AsyncSession, *, school_id, product_id, product: dict | None,
                            book: tuple[str, str, str] = SCHOOL_BOOK) -> None:
    """Close a deleted product's stock book, in the same transaction as the delete.

    Movements find their product by name, so a new product given the same name
    inherited them: "QA Ghost" created with Opening 0 read In Stock 5 (INV-053).
    The rows stay, because the transaction register is history; ``retired`` takes
    them out of every balance.
    """
    name = str((product or {}).get("name") or "")
    if not name:
        return
    # Older rows can share a name, and the book then still belongs to the one left.
    twin = await db.scalar(
        select(func.count()).select_from(ModuleRecord).where(
            ModuleRecord.school_id == school_id,
            ModuleRecord.module == book[0],
            ModuleRecord.data["name"].astext == name,
            ModuleRecord.id != product_id,
        )
    )
    if twin:
        return
    for module in book[1:]:
        rows = list((await db.execute(
            select(ModuleRecord).where(
                ModuleRecord.school_id == school_id,
                ModuleRecord.module == module,
                ModuleRecord.data["product"].astext == name,
            )
        )).scalars())
        for movement in rows:
            movement.data = {**(movement.data or {}), "retired": True}


async def _product_named(db: AsyncSession, *, school_id, module: str, name: str) -> dict | None:
    """A product of this book called ``name``, or None."""
    row = (await db.execute(
        select(ModuleRecord).where(
            ModuleRecord.school_id == school_id,
            ModuleRecord.module == module,
            ModuleRecord.data["name"].astext == name,
        ).limit(1)
    )).scalar_one_or_none()
    return dict(row.data or {}) if row is not None else None


async def _receive_purchase_order(
    db: AsyncSession, *, school_id, order_id, before: dict | None, after: dict, user_id,
) -> None:
    """Goods received against a purchase order go into School Inventory
    (sheet round 11, BUG-152): each line's newly received quantity becomes a
    Product Inventory In row of mode PURCHASE that names the order, in the
    same transaction as the order. A line typed by hand, for an item that is
    not one of the school's products, has no stock book to go into.
    ``record_rules.check_purchase_order`` has already held the quantities."""
    had = record_rules.po_received(before)
    ref = record_rules.po_ref(order_id)
    vendor = " ".join(str(after.get("vendor") or "").split())
    for i, line in enumerate(record_rules.po_lines(after) or []):
        if not isinstance(line, dict):
            continue
        key = str(line.get("id") or f"#{i}")
        got = int(_num(line.get("received")))
        delta = got - had.get(key, ("", 0))[1]
        name = str(line.get("product") or "").strip()
        if delta <= 0 or not name:
            continue
        product = await _product_named(db, school_id=school_id, module=PRODUCT_MODULE, name=name)
        if product is None:
            continue
        db.add(ModuleRecord(
            school_id=school_id, module=STOCK_IN_MODULE, created_by=user_id,
            data={
                "product": name, "category": str(product.get("category") or line.get("category") or ""),
                "qty": delta, "mode": "PURCHASE", "orderId": ref, "purchaseOrderId": str(order_id),
                "description": f"Received against purchase order {ref}" + (f" from {vendor}" if vendor else ""),
                "date": school_now().isoformat(),
            },
        ))


async def _issue_store_order(
    db: AsyncSession, *, school_id, order_id, before: dict | None, after: dict, user_id,
) -> None:
    """A store order delivered to a student takes its quantity out of the
    Student Store's stock (BUG-152): an Inventory Out row of mode ORDER, after
    the same "is it on the shelf" check a manual issue gets. An order taken
    back from Delivered (cancelled after all) puts it back as an Inventory In
    of mode RETURN, so the store's register keeps both. Orders for an item
    that is not a store product (typed before the store had products) move
    no stock."""
    was = (before or {}).get("status") == "Delivered"
    now = after.get("status") == "Delivered"
    if was == now:
        return
    src = after if now else (before or {})
    name = str(src.get("product") or "").strip()
    qty = _num(src.get("quantity"))
    if not name or qty <= 0:
        return
    product = await _product_named(db, school_id=school_id, module=STORE_PRODUCT_MODULE, name=name)
    if product is None:
        return
    who = " ".join(str(src.get("student") or "").split())
    adm = str(src.get("admission_no") or "").strip()
    whom = who + (f" ({adm})" if adm else "")
    common = {"product": name, "category": str(product.get("category") or ""), "qty": qty,
              "orderId": str(order_id), "storeOrderId": str(order_id), "date": school_now().isoformat()}
    if now:
        await _assert_stock_available(db, school_id=school_id, data={"product": name, "qty": qty}, book=STORE_BOOK)
        db.add(ModuleRecord(school_id=school_id, module=STORE_STOCK_OUT_MODULE, created_by=user_id,
                            data={**common, "mode": "ORDER", "description": f"Store order delivered to {whom}".strip()}))
    else:
        db.add(ModuleRecord(school_id=school_id, module=STORE_STOCK_IN_MODULE, created_by=user_id,
                            data={**common, "mode": "RETURN", "description": f"Store order for {whom} taken back".strip()}))


def _assert_may_read(principal: Principal, module: str) -> None:
    for prefix, perm in _SENSITIVE_PREFIXES:
        if module.startswith(prefix) and not principal.has(perm):
            raise ForbiddenError("These records are restricted to the school office")

# Modules a teacher owns as part of teaching rather than as school administration.
#
# Writing to the store normally needs ERP_MANAGE, which is the academic structure
# — years, classes, subjects — and is deliberately not a teacher's to edit. A
# module named here can be written with LMS_MANAGE instead, the permission that
# already covers authoring courses and assignments, and its rows are scoped to
# whoever created them.
#
# Empty since online classes moved to their own table. Kept because the rule is
# the useful part: the next teacher-owned list screen adds one string here
# rather than rediscovering why ERP_MANAGE was the wrong permission to hand out.
_TEACHING_MODULES: set[str] = set()


def _norm(module: str) -> str:
    return module.strip().lower()[:_MODULE_MAX]


def _writes_as_admin(principal: Principal, module: str) -> bool:
    """Assert the caller may write this module. True when they write with
    ERP_MANAGE (any row), False when they write as a teacher (their own only).
    """
    for prefix, perms in _SENSITIVE_WRITES:
        if _norm(module).startswith(prefix) and not all(principal.has(p) for p in perms):
            raise ForbiddenError("These records can only be changed by the school office they belong to")
    if principal.has(Permission.ERP_MANAGE):
        return True
    if _norm(module) in _TEACHING_MODULES and principal.has(Permission.LMS_MANAGE):
        return False
    raise ForbiddenError("Insufficient permissions")


def _assert_owns(principal: Principal, row: ModuleRecord) -> None:
    """A teacher may only change what they created — the store is school-wide,
    so without this one teacher could rewrite another's schedule."""
    if str(row.created_by) != str(principal.user_id):
        raise ForbiddenError("You can only change records you created")


def _on_day(key: str, day: str):
    """Records dated ``day`` in ``key``, and those saved that school day before
    the field existed (Principal BUG-118: a visitor logged before Visit Date was
    on the form has none, and their still-open visit has to count too)."""
    dated = ModuleRecord.data[key].astext == day
    try:
        start = on_school_clock(date_cls.fromisoformat(day))
    except ValueError:
        return dated
    undated = and_(
        ModuleRecord.data[key].astext.is_(None),
        ModuleRecord.created_at >= start,
        ModuleRecord.created_at < start + timedelta(days=1),
    )
    return or_(dated, undated)


async def _check_rules(db: AsyncSession, *, school_id, module: str, data: dict, creating: bool, exclude_id=None,
                       before: dict | None = None) -> None:
    """The module's own rules (app/record_rules.py), with the same-day records a
    duplicate check needs. ``before``: on an edit, the stored record, so only the
    fields the edit changes are checked."""
    same_day: list[dict] = []
    key = record_rules.NEEDS_SAME_DAY.get(module)
    if key and creating and not data.get(key):
        data[key] = school_now().date().isoformat()  # logged now, so today's
    if key and data.get(key):
        day = str(data[key])[:10]
        stmt = select(ModuleRecord).where(
            ModuleRecord.school_id == school_id,
            ModuleRecord.module == module,
            _on_day(key, day),
        )
        if exclude_id is not None:
            stmt = stmt.where(ModuleRecord.id != exclude_id)
        same_day = [r.data or {} for r in (await db.execute(stmt)).scalars()]
    record_rules.check(module, data, creating=creating, same_day=same_day, before=before)
    if module == "hr-salary-structure":
        # Needs the school's Payroll Rules: a statutory head they calculate is refused (sheet round 9, BUG-84).
        saved = (await db.execute(select(SchoolSetting).where(
            SchoolSetting.school_id == school_id, SchoolSetting.key == "payroll_rules"))).scalar_one_or_none()
        changed = None if creating or before is None else record_rules.changed_fields(before, data)
        record_rules.check_salary_structure(
            data, merged_rules(saved.value if saved and isinstance(saved.value, dict) else None),
            creating=creating, changed=changed)
    if module in record_rules.UNIQUE_BY:
        stmt = select(ModuleRecord).where(ModuleRecord.school_id == school_id, ModuleRecord.module == module)
        if exclude_id is not None:
            stmt = stmt.where(ModuleRecord.id != exclude_id)
        others = [r.data or {} for r in (await db.execute(stmt)).scalars()]
        changed = None if creating or before is None else record_rules.changed_fields(before, data)
        record_rules.check_against_others(module, data, others, changed=changed)


def _out(row: ModuleRecord) -> ModuleRecordOut:
    return ModuleRecordOut(id=str(row.id), module=row.module, data=row.data or {}, created_at=row.created_at)


@router.get("/{module}", response_model=list[ModuleRecordOut])
async def list_records(
    module: str,
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[ModuleRecordOut]:
    # Scoped to the caller's own school, in the query.
    #
    # This relied on row-level security alone, and module_records was one of
    # nine tenant tables the RLS pass had missed — so a brand-new school's
    # principal read another school's subject mappings, and
    # /records/promotion-history in a school with no students returned somebody
    # else's children by name and admission number. 0049_rls_gaps puts the
    # policy back; this is the half that does not depend on every environment
    # having been migrated.
    _assert_may_read(principal, _norm(module))
    stmt = select(ModuleRecord).where(
        ModuleRecord.school_id == active_school_id(principal),
        ModuleRecord.module == _norm(module),
    )
    # A teaching module is the author's own. Filtering in the UI would not be
    # access control — the endpoint is one fetch away in a browser console — so
    # the rows a teacher may not see are never sent. ERP_MANAGE (the principal)
    # reads the whole school, which is the point of their own screen.
    if _norm(module) in _TEACHING_MODULES and not principal.has(Permission.ERP_MANAGE):
        stmt = stmt.where(ModuleRecord.created_by == principal.user_id)
    rows = list((await db.execute(
        stmt.order_by(ModuleRecord.created_at.desc())
    )).scalars())
    return [_out(r) for r in rows]


@router.post("/{module}", response_model=ModuleRecordOut, status_code=status.HTTP_201_CREATED)
async def create_record(
    module: str,
    body: ModuleRecordIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ModuleRecordOut:
    _writes_as_admin(principal, module)
    school_id = active_school_id(principal)
    if _norm(module) in _BOOK_OF_OUT:
        await _assert_stock_available(db, school_id=school_id, data=body.data or {}, book=_BOOK_OF_OUT[_norm(module)])
    data = dict(body.data or {})
    await _check_rules(db, school_id=school_id, module=_norm(module), data=data, creating=True)
    row = ModuleRecord(
        school_id=school_id, module=_norm(module),
        data=data, created_by=principal.user_id,
    )
    db.add(row)
    await db.flush()
    if row.module == STORE_ORDER_MODULE:
        await _issue_store_order(db, school_id=school_id, order_id=row.id, before=None, after=data,
                                 user_id=principal.user_id)
    out = _out(row)
    await _announce_if_holiday(db, school_id=row.school_id, row=row, author_id=principal.user_id)
    # An event rings its audience's bell, a newsletter everyone's (sheet round 11, BUG-163 / BUG-162).
    await _announce_if_event(db, school_id=row.school_id, row=row, author_id=principal.user_id)
    await _announce_if_newsletter(db, school_id=row.school_id, row=row, author_id=principal.user_id)
    await db.commit()
    return out


@router.patch("/{module}/{record_id}", response_model=ModuleRecordOut)
async def update_record(
    module: str,
    record_id: str,
    body: ModuleRecordIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ModuleRecordOut:
    as_admin = _writes_as_admin(principal, module)
    row = (await db.execute(
        select(ModuleRecord).where(
            ModuleRecord.id == record_id,
            ModuleRecord.school_id == active_school_id(principal),
            ModuleRecord.module == _norm(module),
        )
    )).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Record not found")
    if not as_admin:
        _assert_owns(principal, row)
    # Merge so partial updates don't drop fields.
    merged = {**(row.data or {}), **(body.data or {})}
    await _check_rules(db, school_id=active_school_id(principal), module=_norm(module), data=merged, creating=False, exclude_id=row.id,
                       before=dict(row.data or {}))
    # Editing an issue upwards can take stock below zero just as a new one can,
    # so the same rule applies - counting this row's own current quantity out of
    # what is already issued, or it would be charged against itself.
    if _norm(module) in _BOOK_OF_OUT:
        await _assert_stock_available(
            db, school_id=active_school_id(principal), data=merged, exclude_id=row.id,
            book=_BOOK_OF_OUT[_norm(module)],
        )
    # A renamed product takes its stock book with it (INV-050). Same
    # transaction, so the product and its movements are never out of step.
    if _norm(module) in _BOOK_OF_PRODUCT:
        await _rename_movements(
            db, school_id=active_school_id(principal),
            old_name=str((row.data or {}).get("name") or ""),
            new_name=str(merged.get("name") or ""),
            book=_BOOK_OF_PRODUCT[_norm(module)],
        )
    # Goods received become School Inventory stock; a delivered store order
    # leaves the Student Store's (sheet round 11, BUG-152).
    if row.module == PURCHASE_ORDER_MODULE:
        await _receive_purchase_order(db, school_id=row.school_id, order_id=row.id, before=dict(row.data or {}),
                                      after=merged, user_id=principal.user_id)
    elif row.module == STORE_ORDER_MODULE:
        await _issue_store_order(db, school_id=row.school_id, order_id=row.id, before=dict(row.data or {}),
                                 after=merged, user_id=principal.user_id)
    row.data = merged
    out = ModuleRecordOut(id=str(row.id), module=row.module, data=row.data, created_at=row.created_at)
    await db.commit()
    return out


@router.delete("/{module}/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_record(
    module: str,
    record_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    as_admin = _writes_as_admin(principal, module)
    row = (await db.execute(
        select(ModuleRecord).where(
            ModuleRecord.id == record_id,
            ModuleRecord.school_id == active_school_id(principal),
            ModuleRecord.module == _norm(module),
        )
    )).scalar_one_or_none()
    if row is not None:
        if not as_admin:
            _assert_owns(principal, row)
        if row.module in _BOOK_OF_PRODUCT:
            await _retire_movements(db, school_id=row.school_id, product_id=row.id, product=row.data,
                                    book=_BOOK_OF_PRODUCT[row.module])
        await db.delete(row)
        await db.commit()


class _BulkIds(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=5000)


@router.post("/{module}/bulk-delete")
async def bulk_delete_records(
    module: str,
    body: _BulkIds,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Delete many records of one module at once, under the single delete's rules:
    a writer who is not the module's admin may delete only their own rows, and
    those are skipped rather than failing the batch."""
    as_admin = _writes_as_admin(principal, module)
    rows = list((await db.execute(
        select(ModuleRecord).where(
            ModuleRecord.id.in_(body.ids),
            ModuleRecord.school_id == active_school_id(principal),
            ModuleRecord.module == _norm(module),
        )
    )).scalars())
    done = 0
    for row in rows:
        if not as_admin:
            try:
                _assert_owns(principal, row)
            except ForbiddenError:
                continue
        if row.module in _BOOK_OF_PRODUCT:
            await _retire_movements(db, school_id=row.school_id, product_id=row.id, product=row.data,
                                    book=_BOOK_OF_PRODUCT[row.module])
        await db.delete(row)
        done += 1
    await db.commit()
    return {"affected": done, "skipped": len(body.ids) - done}

