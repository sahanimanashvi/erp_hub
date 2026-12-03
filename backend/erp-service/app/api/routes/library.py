"""Library — books catalogue + issue/return with fines.

Prefix ``/api/erp/lib`` (NOT ``/library`` — that path is the older key/value
library-settings store)."""

from __future__ import annotations

import re
from datetime import date as date_cls

from fastapi import APIRouter, Depends, status
from skolar_common.audit import record_audit
from skolar_common.exceptions import ConflictError, AppError, NotFoundError
from skolar_common.notify import guardians_of_student, notify_users
from skolar_common.rbac import Permission, Principal
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, current_principal, get_tenant_db, require
from app.api.serialize import orm_to_dict as _ser
from app.models import LibraryBook, LibraryLoan
from app.school_clock import school_now
from app.schemas import (
    LibraryBookCreate,
    LibraryBookOut,
    LibraryBookUpdate,
    LibraryIssue,
    LibraryLoanOut,
)

router = APIRouter(prefix="/api/erp/lib", tags=["library"])

_manage = require(Permission.ERP_MANAGE)   # librarian / principal
_read = require(Permission.ERP_READ)

FINE_PER_DAY = 5  # ₹ per day overdue — the fallback when the school has set none


async def _fine_per_day(db: AsyncSession) -> int:
    """The school's own fine, from Setup → Library Setup.

    That screen writes its settings to the ``library:library_settings`` row, and
    the fine typed there used to change nothing: every return was charged the
    constant above whatever the school had configured.
    """
    row = (await db.execute(
        text("SELECT value FROM school_settings WHERE key = 'library:library_settings' LIMIT 1")
    )).first()
    value = row[0] if row else None
    if isinstance(value, dict):
        try:
            fine = int(float(value.get("finePerDay")))
        except (TypeError, ValueError):
            return FINE_PER_DAY
        return max(0, fine)
    return FINE_PER_DAY


async def _library_categories(db: AsyncSession) -> list[str]:
    """The book categories the school made in Setup -> Library Setup (``cats``)."""
    row = (await db.execute(
        text("SELECT value FROM school_settings WHERE key = 'library:library_settings' LIMIT 1")
    )).first()
    value = row[0] if row else None
    cats = value.get("cats") if isinstance(value, dict) else None
    names = [str(c.get("name") or "").strip() for c in cats if isinstance(c, dict)] if isinstance(cats, list) else []
    return list(dict.fromkeys(n for n in names if n))


def library_category(category: str | None, school_categories: list[str]) -> str | None:
    """A book's category, in the school's own spelling (Principal TEST 2 BUG-048).

    The book forms offered a built-in list (Textbook, Fiction, Magazine ...)
    instead of the categories the school made, so a new or changed category is
    now one of the school's. A school that has made none is not held to a list.
    Blank is no category.
    """
    name = " ".join((category or "").split())
    if not name:
        return None
    if not school_categories:
        return name
    for c in school_categories:
        if c.lower() == name.lower():
            return c
    raise AppError(
        f"'{name}' is not one of the library's categories ({', '.join(school_categories)}). "
        "Add it under Setup > Library Setup first."
    )


def _fine(due: date_cls | None, returned: date_cls, per_day: int = FINE_PER_DAY) -> int:
    if due is None or returned <= due:
        return 0
    return (returned - due).days * per_day


# ---- books ----------------------------------------------------------------
async def _refuse_duplicate_isbn(db: AsyncSession, isbn: str | None, book_id: str | None = None) -> None:
    """One catalogue entry per ISBN. A second entry was taken without a word, and
    scanning that ISBN at the issue desk only ever found the first, so the other's
    copies could not be issued. More copies of a book go on its existing entry.
    Hyphens and spaces are ignored: 978-81-7371-146-6 is 9788173711466."""
    key = re.sub(r"[^0-9X]", "", (isbn or "").upper())
    if not key:
        return
    row = (await db.execute(text(
        "SELECT id::text, title FROM library_books "
        "WHERE regexp_replace(upper(coalesce(isbn, '')), '[^0-9X]', '', 'g') = :k "
        "AND (CAST(:id AS text) IS NULL OR id::text <> :id) LIMIT 1"
    ), {"k": key, "id": book_id})).first()
    if row is not None:
        raise ConflictError(
            f"ISBN {isbn.strip()} is already in the catalogue as '{row.title}'. "
            "Add copies to that book instead."
        )


@router.post("/books", response_model=LibraryBookOut, status_code=status.HTTP_201_CREATED)
async def create_book(
    body: LibraryBookCreate,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> LibraryBookOut:
    await _refuse_duplicate_isbn(db, body.isbn)
    if body.category:
        body.category = library_category(body.category, await _library_categories(db))
    row = LibraryBook(
        school_id=active_school_id(principal),
        available_copies=body.total_copies,
        **body.model_dump(),
    )
    db.add(row)
    await db.flush()
    out = LibraryBookOut.model_validate(_ser(row))
    await db.commit()
    return out


@router.get("/books", response_model=list[LibraryBookOut])
async def list_books(
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[LibraryBookOut]:
    rows = list((await db.execute(select(LibraryBook).order_by(LibraryBook.title))).scalars())
    return [LibraryBookOut.model_validate(_ser(r)) for r in rows]


@router.get("/catalogue", response_model=list[LibraryBookOut])
async def browse_catalogue(
    _: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[LibraryBookOut]:
    """The school's book catalogue, readable by any member of the school.

    ``GET /books`` is gated on ERP_READ, which only staff hold, so the student
    portal's Library page 403'd on every load: the Catalogue KPI showed "—" and
    the table showed "No books in the catalogue yet" for a catalogue that was
    not empty. A pupil browsing what the library stocks is not a staff action,
    so it gets its own route rather than a widened permission on the staff one.

    Read-only, and deliberately catalogue-only: titles, authors, categories and
    copy counts. Nothing here says who has borrowed what — a student's own
    loans stay on ``/lib/mine``, and everyone else's stay on the staff routes.
    RLS scopes the rows to the caller's active school.
    """
    rows = list((await db.execute(select(LibraryBook).order_by(LibraryBook.title))).scalars())
    return [LibraryBookOut.model_validate(_ser(r)) for r in rows]


@router.patch("/books/{book_id}", response_model=LibraryBookOut)
async def update_book(
    book_id: str,
    body: LibraryBookUpdate,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> LibraryBookOut:
    row = (await db.execute(select(LibraryBook).where(LibraryBook.id == book_id))).scalar_one_or_none()
    if row is None:
        raise NotFoundError("Book not found")
    data = body.model_dump(exclude_none=True)
    if data.get("isbn"):
        await _refuse_duplicate_isbn(db, data["isbn"], book_id)
    # A book keeps the category it has; only a changed one is held to the school's list.
    if "category" in data and (data["category"] or "").strip().lower() != (row.category or "").strip().lower():
        data["category"] = library_category(data["category"], await _library_categories(db))
    if "total_copies" in data:
        # keep available in step with a changed total (clamped at 0)
        delta = data["total_copies"] - row.total_copies
        row.available_copies = max(0, row.available_copies + delta)
    for k, v in data.items():
        setattr(row, k, v)
    out = LibraryBookOut(
        id=str(row.id), title=row.title, author=row.author, isbn=row.isbn,
        category=row.category, total_copies=row.total_copies, available_copies=row.available_copies,
    )
    await db.commit()
    return out


@router.delete("/books/{book_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_book(
    book_id: str,
    _: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    """Delete a book and its (returned) loan history.

    Refused while a copy is still out: the loan is the only record of who holds
    the school's book, and deleting it would forget that it was ever lent.
    """
    out = int(await db.scalar(text(
        "SELECT count(*) FROM library_loans WHERE book_id = :b AND status <> 'returned'"
    ), {"b": book_id}) or 0)
    if out:
        raise ConflictError(f"{out} cop{'y is' if out == 1 else 'ies are'} still out on loan. Take them back first.")
    await db.execute(text("DELETE FROM library_loans WHERE book_id = :b"), {"b": book_id})
    await db.execute(text("DELETE FROM library_books WHERE id = :b"), {"b": book_id})
    await db.commit()


# ---- issue / return -------------------------------------------------------
@router.post("/issue", response_model=LibraryLoanOut, status_code=status.HTTP_201_CREATED)
async def issue_book(
    body: LibraryIssue,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> LibraryLoanOut:
    book = (await db.execute(select(LibraryBook).where(LibraryBook.id == body.book_id))).scalar_one_or_none()
    if book is None:
        raise NotFoundError("Book not found")
    if book.available_copies <= 0:
        raise AppError("No copies available to issue")
    # A loan dated in the past is overdue, and fining, the moment it is made;
    # one due the day it is issued is a loan of no days (Principal TEST 2
    # BUG-049). The issue date is today on the school's clock.
    issued_on = school_now().date()
    if body.due_date and body.due_date <= issued_on:
        raise AppError("The due date must be after the issue date: tomorrow or later.")
    s = (await db.execute(
        text("SELECT first_name, last_name FROM students WHERE id = :sid"), {"sid": body.student_id}
    )).first()
    name = f"{s.first_name} {s.last_name or ''}".strip() if s else None
    loan = LibraryLoan(
        school_id=active_school_id(principal), book_id=body.book_id, student_id=body.student_id,
        student_name=name, issued_at=issued_on, due_date=body.due_date, status="issued",
    )
    book.available_copies -= 1
    db.add(loan)
    await db.flush()
    out = LibraryLoanOut.model_validate(_ser(loan))
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id,
                       action="library.issue", entity_type="book", entity_id=book.id,
                       summary=f"Issued '{book.title}' to {name or body.student_id}")
    await db.commit()
    return out


@router.post("/return/{loan_id}", response_model=LibraryLoanOut)
async def return_book(
    loan_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> LibraryLoanOut:
    loan = (await db.execute(select(LibraryLoan).where(LibraryLoan.id == loan_id))).scalar_one_or_none()
    if loan is None:
        raise NotFoundError("Loan not found")
    if loan.status == "returned":
        raise AppError("This copy is already returned")
    today = date_cls.today()
    loan.returned_at = today
    loan.status = "returned"
    loan.fine_amount = _fine(loan.due_date, today, await _fine_per_day(db))
    book = (await db.execute(select(LibraryBook).where(LibraryBook.id == loan.book_id))).scalar_one_or_none()
    if book is not None:
        book.available_copies = min(book.total_copies, book.available_copies + 1)
    # Build the response explicitly from known values — avoids orm_to_dict
    # touching the server-onupdate `updated_at` (expired after the update flush,
    # which would trigger a sync refresh query -> MissingGreenlet).
    out = LibraryLoanOut(
        id=str(loan.id), book_id=str(loan.book_id), student_id=str(loan.student_id),
        student_name=loan.student_name, issued_at=loan.issued_at, due_date=loan.due_date,
        returned_at=today, fine_amount=loan.fine_amount, status="returned",
    )
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id,
                       action="library.return", entity_type="loan", entity_id=loan.id,
                       summary=f"Returned '{book.title if book else loan.book_id}'"
                               + (f" · fine ₹{loan.fine_amount}" if loan.fine_amount else ""))
    await db.commit()
    return out


@router.post("/loans/{loan_id}/remind")
async def remind_overdue(
    loan_id: str,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Remind the student and their parents that an overdue book is due back.

    It lands on their notification bell (and e-mail/SMS where the install has
    them on). The Reminder button on an Overdue row used to show a toast and
    send nothing, so it was taken off; this is what it now calls.
    """
    loan = (await db.execute(select(LibraryLoan).where(LibraryLoan.id == loan_id))).scalar_one_or_none()
    if loan is None:
        raise NotFoundError("Loan not found")
    today = date_cls.today()
    if loan.status != "issued" or loan.due_date is None or loan.due_date >= today:
        raise AppError("Only an overdue book can be reminded about.")
    book = (await db.execute(select(LibraryBook).where(LibraryBook.id == loan.book_id))).scalar_one_or_none()
    title = book.title if book else "a library book"
    srow = (await db.execute(
        text("SELECT user_id FROM students WHERE id = :sid"), {"sid": str(loan.student_id)}
    )).first()
    student_users = [str(srow.user_id)] if srow and srow.user_id else []
    parents = await guardians_of_student(db, loan.student_id)
    name = loan.student_name or "the student"
    if not student_users and not parents:
        raise AppError(f"{name} has no student or parent login to send a reminder to.")
    days = (today - loan.due_date).days
    fine = _fine(loan.due_date, today, await _fine_per_day(db))
    body = (f"'{title}', borrowed by {name}, was due back on {loan.due_date.strftime('%d %b %Y')} "
            f"and is {days} day{'s' if days != 1 else ''} overdue. Please return it to the library."
            + (f" Fine so far: ₹{fine}." if fine else ""))
    sent = await notify_users(
        db, school_id=active_school_id(principal), user_ids=student_users + parents, kind="library",
        title="Library book overdue", body=body, reference_id=loan.id, exclude=principal.user_id,
    )
    await record_audit(db, school_id=active_school_id(principal), actor_user_id=principal.user_id,
                       action="library.remind", entity_type="loan", entity_id=loan.id,
                       summary=f"Overdue reminder for '{title}' to {name} ({sent} sent)")
    await db.commit()
    return {"sent": sent, "student": len(student_users), "parents": len(parents)}


@router.get("/loans", response_model=list[dict])
async def list_loans(
    active: bool = False,
    _: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """Loans joined with book title, and the borrower's class (for the librarian screen)."""
    sql = (
        "SELECT l.id, l.book_id::text, l.student_id::text, l.student_name, l.issued_at, l.due_date, "
        "l.returned_at, l.fine_amount, l.status, b.title AS book_title, b.author, "
        "c.name AS class_name, sec.name AS section_name "
        "FROM library_loans l JOIN library_books b ON b.id = l.book_id "
        "LEFT JOIN students st ON st.id = l.student_id "
        "LEFT JOIN sections sec ON sec.id = st.section_id "
        "LEFT JOIN classes c ON c.id = sec.class_id"
    )
    if active:
        sql += " WHERE l.status = 'issued'"
    rows = (await db.execute(text(sql + " ORDER BY l.issued_at DESC"))).all()
    return [{
        "id": str(r.id), "book_id": r.book_id, "student_id": r.student_id, "student_name": r.student_name,
        "book_title": r.book_title, "author": r.author,
        # The line under the member's name on the Library page, which was always "—".
        "class_label": (f"{r.class_name} · {r.section_name}" if r.section_name else r.class_name) if r.class_name else None,
        "issued_at": r.issued_at.isoformat() if r.issued_at else None,
        "due_date": r.due_date.isoformat() if r.due_date else None,
        "returned_at": r.returned_at.isoformat() if r.returned_at else None,
        "fine_amount": r.fine_amount, "status": r.status,
    } for r in rows]


@router.get("/mine", response_model=list[dict])
async def my_loans(
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[dict]:
    """The logged-in student's own library loans."""
    if principal.user_id is None:
        return []
    st = (await db.execute(
        text("SELECT id FROM students WHERE user_id = :u LIMIT 1"), {"u": str(principal.user_id)}
    )).first()
    if st is None:
        return []
    rows = (await db.execute(text(
        "SELECT l.id, l.due_date, l.issued_at, l.returned_at, l.fine_amount, l.status, "
        "b.title AS book_title, b.author FROM library_loans l "
        "JOIN library_books b ON b.id = l.book_id WHERE l.student_id = :sid ORDER BY l.issued_at DESC"
    ), {"sid": str(st.id)})).all()
    return [{
        "id": str(r.id), "book_title": r.book_title, "author": r.author,
        "issued_at": r.issued_at.isoformat() if r.issued_at else None,
        "due_date": r.due_date.isoformat() if r.due_date else None,
        "returned_at": r.returned_at.isoformat() if r.returned_at else None,
        "fine_amount": r.fine_amount, "status": r.status,
    } for r in rows]
