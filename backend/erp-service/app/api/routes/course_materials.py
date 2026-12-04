"""Course materials — study files (PDF / image / doc) uploaded per class section.

The list endpoint returns metadata only (never the base64 blob) so browsing is
light; the file bytes are fetched on demand from ``/{id}/file`` for download.
A server-side size guard rejects blobs larger than ~14 MB (≈10 MB raw file).

Notes. A teacher's notes are materials with ``category='note'``, uploaded for a
class section and subject. ``visible_to_students`` decides whether the class
sees one, and only a note the class sees is sent to the AI service
(``app.ai_notes``) for the quiz builder, assistant and smart board to ground
on. The AI index is shared: the student's tutor retrieves from the same copy
with no visibility filter, so a note sent there while hidden was read back to
the class by the tutor. Hiding a note takes it out of the index again
(``_ai_index_change``).

Who may do what. Uploading and deleting are staff acts (LMS_MANAGE) — until now
both were gated on nothing more than "is signed in", so any student could delete
a teacher's lesson plan. The staff list is staff-only too; students read
``/mine`` and guardians read the child-scoped route in people.py, both of which
resolve the section from the token instead of trusting a query string.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import re

from fastapi import APIRouter, BackgroundTasks, Depends, status
from skolar_common.exceptions import ForbiddenError, NotFoundError, ValidationError
from skolar_common.rbac import Permission, Principal, Role
from skolar_common.storage import key_from_ref, read_stored, store_upload
from skolar_common.teacher_scope import assert_section_in_scope, is_teacher, my_section_ids, my_staff_id
from sqlalchemy import false as sa_false
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai_notes import INDEXED_CATEGORIES, forget_note, index_note
from app.api.deps import (
    active_school_id,
    current_principal,
    get_tenant_db,
    require,
    session_factory,
)
from app.api.serialize import orm_to_dict as _ser
from app.models import CourseMaterial, Student, Subject
from app.repositories import CourseMaterialRepository
from app.schemas import CourseMaterialCreate, CourseMaterialOut, CourseMaterialUpdate
from app.settings import get_settings

router = APIRouter(prefix="/api/erp/course-materials", tags=["course-materials"])

# base64 of a 10 MB file ≈ 13.7 MB; cap a little above that.
_MAX_DATA_CHARS = 15_000_000

# Staff-only. Students and parents hold LMS_READ, so gating on that would let a
# student list any section's materials by passing its id.
_staff = require(Permission.SUBMISSION_READ)
_manage = require(Permission.LMS_MANAGE)


# What a study file may be. An executable is not study material, and the upload
# forms had no `accept` attribute and no server-side check either — a .exe was
# accepted into the form ready to send. Extension-based rather than MIME-based
# because the browser reports whatever it likes for an unknown type, and the
# extension is what a pupil's machine will act on when they download it.
_ALLOWED_EXTENSIONS = frozenset({
    "pdf", "doc", "docx", "odt", "rtf", "txt", "md",
    "ppt", "pptx", "odp", "xls", "xlsx", "ods", "csv",
    "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "heic",
    "mp3", "wav", "m4a", "ogg", "mp4", "webm", "mov", "avi", "mkv",
    "zip",
})


def _assert_allowed_type(file_name: str | None, file_type: str | None) -> None:
    ext = _ext(file_name)
    if not ext:
        raise ValidationError("That file has no extension, so we can't tell what it is.")
    if ext not in _ALLOWED_EXTENSIONS:
        raise ValidationError(
            f".{ext} files can't be shared as study material. "
            "Use a document, image, audio, video or PDF."
        )


def _ext(file_name: str | None) -> str:
    return (file_name or "").rsplit(".", 1)[-1].lower() if "." in (file_name or "") else ""


# The type a study file is handed to browsers as, which this server decides.
#
# It used to be whatever the upload said. The portals open a file as a blob:
# URL of that type — a new tab, or a frame — and a blob: URL has the PORTAL's
# origin, where the sign-in tokens are kept. So a teacher who uploaded
# {"file_name": "Ch1.pdf", "file_type": "text/html", ...} (or an SVG, which is a
# document that runs script when opened on its own) had a page of their own
# running with the principal's session the moment the principal pressed View.
#
# The kinds a browser shows inline — PDF and the four web image formats — must
# also BE that kind: their first bytes are checked, as for message attachments
# (comm-service schemas, AttachmentIn). A photo whose extension names another
# image format is served as what it is. Everything else gets a fixed type for
# its extension, which the portals only ever download.
_INLINE_TYPES = {
    "pdf": "application/pdf",
    "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
    "gif": "image/gif", "webp": "image/webp",
}
_DOWNLOAD_TYPES = {
    "doc": "application/msword",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "odt": "application/vnd.oasis.opendocument.text",
    "rtf": "application/rtf",
    "txt": "text/plain", "md": "text/markdown", "csv": "text/csv",
    "ppt": "application/vnd.ms-powerpoint",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "odp": "application/vnd.oasis.opendocument.presentation",
    "xls": "application/vnd.ms-excel",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "ods": "application/vnd.oasis.opendocument.spreadsheet",
    "bmp": "image/bmp", "heic": "image/heic",
    "mp3": "audio/mpeg", "wav": "audio/wav", "m4a": "audio/mp4", "ogg": "audio/ogg",
    "mp4": "video/mp4", "webm": "video/webm", "mov": "video/quicktime",
    "avi": "video/x-msvideo", "mkv": "video/x-matroska",
    "zip": "application/zip",
    # An SVG is kept, as a file to download: inline it is a document, and a
    # document can carry <script>.
    "svg": "application/octet-stream",
    # Study Documents' YouTube links, saved before uploads were limited to the
    # extensions above. The portal opens one only if it is an http(s) address.
    "url": "text/uri-list",
}


def _sniff(head: bytes) -> str | None:
    """The inline kind these first bytes are, if any."""
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    # A PDF may carry a few junk bytes before its header; readers allow 1 KB.
    if b"%PDF-" in head[:1024]:
        return "application/pdf"
    return None


def _head(file_data: str | None) -> bytes:
    """The first ~3 KB of a base64 upload (bare, or a data: URL); b"" if not base64."""
    text = re.sub(r"^data:[^,]*;base64,", "", (file_data or "").lstrip(), count=1, flags=re.I)
    if text.startswith(("http://", "https://")):
        return b""
    chunk = "".join(text[:4096].split())
    try:
        return base64.b64decode(chunk[: len(chunk) // 4 * 4])
    except (binascii.Error, ValueError):
        return b""


def _type_of(file_name: str | None, file_data: str | None) -> str | None:
    """The type to serve a file as; None for a PDF or photo that is not one."""
    ext = _ext(file_name)
    claimed = _INLINE_TYPES.get(ext)
    if claimed is None:
        return _DOWNLOAD_TYPES.get(ext, "application/octet-stream")
    found = _sniff(_head(file_data))
    if found is None or (found == "application/pdf") != (claimed == "application/pdf"):
        return None
    return found


def material_type(file_name: str, file_data: str) -> str:
    """The type an upload is stored as, or 422 when it is not what its name says."""
    found = _type_of(file_name, file_data)
    if found is None:
        kind = "PDF" if _ext(file_name) == "pdf" else "image"
        raise ValidationError(f"That file is not the {kind} its name says it is.")
    return found


def served_type(file_name: str | None, file_data: str | None) -> str:
    """The type a stored file goes out as. Rows from before the upload check carry
    whatever their upload claimed, so the stored type is never repeated."""
    return _type_of(file_name, file_data) or "application/octet-stream"


async def _my_section(db: AsyncSession, principal: Principal):
    """The section of the student behind this token, or None."""
    if principal.user_id is None:
        return None
    student = (await db.execute(
        select(Student).where(Student.user_id == principal.user_id).limit(1)
    )).scalar_one_or_none()
    return student.section_id if student else None


async def _readable_sections(db: AsyncSession, principal: Principal) -> set[str]:
    """The sections whose shared material this caller may open: a student's own,
    and a parent's children's. A parent was refused every download, "Couldn't
    download that file", because only a student's section was checked
    (Parent BUG-024)."""
    out: set[str] = set()
    mine = await _my_section(db, principal)
    if mine is not None:
        out.add(str(mine))
    if principal.user_id is not None:
        out |= {str(s) for s in (await db.execute(text(
            "SELECT DISTINCT st.section_id FROM students st "
            "JOIN student_guardians sg ON sg.student_id = st.id "
            "JOIN guardians g ON g.id = sg.guardian_id "
            "WHERE g.user_id = :u AND st.section_id IS NOT NULL"
        ), {"u": str(principal.user_id)})).scalars()}
    return out


async def assert_teaches_subject(db: AsyncSession, principal: Principal, section_id, subject_id) -> None:
    """A teacher files material only under a subject they teach in that class:
    a teaching assignment or a timetable period. Notes went under any subject
    of the class (Teacher BUG-002). The principal and office are not narrowed."""
    if not subject_id or not section_id or not is_teacher(principal):
        return
    staff = await my_staff_id(principal, db)
    teaches = staff is not None and (await db.execute(text(
        "SELECT 1 FROM teaching_assignments WHERE staff_id::text = :t AND section_id::text = :s "
        "AND subject_id::text = :j AND to_date IS NULL "
        "UNION SELECT 1 FROM timetable_slots WHERE teacher_id::text = :t AND section_id::text = :s "
        "AND subject_id::text = :j LIMIT 1"
    ), {"t": str(staff), "s": str(section_id), "j": str(subject_id)})).first() is not None
    if not teaches:
        raise ForbiddenError("You can file material only under a subject you teach in this class.")


def same_file_problem(existing: list, file_name: str, file_data: str) -> str | None:
    """The upload is a file this class already has, under ``existing``'s title.

    Two cards offering one file ("Chapter 1" and "chapter 1 notes", both
    chapter-1-notes.txt) read as a mistake to a family (Parent BUG-025). Only the
    stored bytes decide, so the same name with new content is still a new file.
    """
    for row in existing:
        if (row.file_name or "").strip().lower() == (file_name or "").strip().lower() and row.file_data == file_data:
            return f"This file is already shared with this class as \"{row.title}\"."
    return None


def _role(principal: Principal) -> str:
    return principal.role_key or (principal.role.value if principal.role else "teacher")


def _ai_index_change(category: str | None, *, shown: bool, was_shown: bool,
                     was_indexed: bool, rescope: bool) -> str | None:
    """What a change to a material means for its copy in the AI index.

    "send" — a note the class sees, newly shared or re-scoped; "forget" — a
    note that is (now) hidden from the class but may still have a copy there;
    None — nothing to do. See the module docstring for why hidden notes stay
    out of the index.
    """
    if category not in INDEXED_CATEGORIES:
        return None
    if not shown:
        return "forget" if (was_shown or was_indexed) else None
    return "send" if (rescope or not was_shown) else None


@router.get("", response_model=list[CourseMaterialOut])
async def list_materials(
    section_id: str | None = None,
    category: str | None = None,
    subject_id: str | None = None,
    mine_only: bool = False,
    principal: Principal = Depends(_staff),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[CourseMaterialOut]:
    """Materials the caller may see, optionally only the ones they uploaded.

    This filtered by category alone, so the Lesson Plans and Resources screens —
    which both call it and both title their table "yours" — listed every staff
    upload in the school. A teacher saw another teacher's lesson plan presented
    as their own, with a Delete button beside it.

    ``mine_only`` is opt-in rather than the default: the principal's Courses
    screen reads this endpoint too, and it genuinely wants the school's whole
    library. Defaulting it on would have silently emptied their view of anything
    they had not personally uploaded — fixing one screen by breaking another.
    The two teacher screens ask for it explicitly.

    Either way a teacher is confined to sections they teach, so the unscoped
    branch is narrower for them than it is for the office.
    """
    stmt = select(CourseMaterial)
    if section_id:
        await assert_section_in_scope(section_id, principal, db)
        stmt = stmt.where(CourseMaterial.section_id == section_id)
    if category:
        stmt = stmt.where(CourseMaterial.category == category)
    if subject_id:
        stmt = stmt.where(CourseMaterial.subject_id == subject_id)
    if mine_only and principal.user_id is not None:
        stmt = stmt.where(CourseMaterial.uploaded_by == principal.user_id)
    if (mine := await my_section_ids(principal, db)) is not None:
        # A teacher browsing beyond their own uploads still stays inside their
        # own classes. Material with no section is school-wide and stays visible.
        stmt = stmt.where(
            CourseMaterial.section_id.is_(None)
            | (CourseMaterial.section_id.in_(mine) if mine else sa_false())
        )
    stmt = stmt.order_by(CourseMaterial.created_at.desc())
    rows = (await db.execute(stmt)).scalars().all()
    # CourseMaterialOut has no file_data field, so the blob is dropped from the response.
    return [CourseMaterialOut.model_validate(_ser(r)) for r in rows]


@router.post("", response_model=CourseMaterialOut, status_code=status.HTTP_201_CREATED)
async def create_material(
    body: CourseMaterialCreate,
    background: BackgroundTasks,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CourseMaterialOut:
    if len(body.file_data) > _MAX_DATA_CHARS:
        raise ValidationError("That file is larger than the 10 MB limit.")
    _assert_allowed_type(body.file_name, body.file_type)
    await assert_section_in_scope(body.section_id, principal, db)
    await assert_teaches_subject(db, principal, body.section_id, body.subject_id)
    data = body.model_dump()
    # Ours, from the name and the bytes — never the type the upload claimed;
    # see _INLINE_TYPES.
    data["file_type"] = material_type(body.file_name, body.file_data)
    # Storage seam: local (default) returns the base64 unchanged; s3 uploads the
    # bytes and stores an https URL instead. See skolar_common.storage.
    data["file_data"] = await asyncio.to_thread(
        store_upload, raw_b64=body.file_data, filename=body.file_name,
        content_type=data["file_type"], key_prefix="course-materials",
        school_id=active_school_id(principal),
    )
    if body.category == "note" and not body.section_id:
        raise ValidationError("Choose the class this note is for.")
    if body.section_id and not str(data["file_data"]).startswith("http"):
        same = list((await db.execute(select(CourseMaterial).where(
            CourseMaterial.section_id == body.section_id,
            CourseMaterial.file_name == body.file_name,
        ))).scalars())
        why = same_file_problem(same, body.file_name, data["file_data"])
        if why:
            raise ValidationError(why)
    # Only a note the class can see goes to the AI (module docstring): the
    # tutor students use retrieves from the same index.
    indexed = body.category in INDEXED_CATEGORIES and body.visible_to_students
    row = await CourseMaterialRepository(db).create(
        school_id=active_school_id(principal),
        uploaded_by=principal.user_id,
        ai_status="pending" if indexed else None,
        **data,
    )
    out = CourseMaterialOut.model_validate(_ser(row))
    # Committed before the indexer runs: it opens its own session and must find
    # the row. The upload's own bytes go with it, so nothing is read back.
    await db.commit()
    if indexed:
        background.add_task(
            index_note, get_settings(), session_factory(),
            material_id=str(row.id), school_id=str(active_school_id(principal)),
            actor_user_id=str(principal.user_id), role=_role(principal),
            file_b64=body.file_data,
        )
    return out


@router.get("/mine", response_model=list[CourseMaterialOut])
async def my_materials(
    category: str | None = None,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> list[CourseMaterialOut]:
    """What the logged-in student's own class has been given.

    Section comes from the token, never from a query string, so a pupil cannot
    read another class's material by guessing its id.
    """
    section_id = await _my_section(db, principal)
    if section_id is None:
        return []
    return await _materials_for(db, section_id, category)


async def _materials_for(db: AsyncSession, section_id, category: str | None) -> list[CourseMaterialOut]:
    """What a class has been given — never a note its teacher kept to themselves."""
    stmt = select(CourseMaterial).where(
        CourseMaterial.section_id == section_id,
        CourseMaterial.visible_to_students.is_(True),
    )
    if category:
        stmt = stmt.where(CourseMaterial.category == category)
    rows = (await db.execute(stmt.order_by(CourseMaterial.created_at.desc()))).scalars().all()
    # The subject's name travels with each file: a family cannot look subjects
    # up, and a card that never said which subject it was for (BUG-026).
    ids = {r.subject_id for r in rows if r.subject_id}
    names = {str(s.id): s.name for s in (await db.execute(select(Subject).where(Subject.id.in_(ids)))).scalars()} if ids else {}
    out = []
    for r in rows:
        m = CourseMaterialOut.model_validate(_ser(r))
        m.subject_name = names.get(str(r.subject_id)) if r.subject_id else None
        out.append(m)
    return out


@router.get("/{material_id}/file")
async def download_material(
    material_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    row = await CourseMaterialRepository(db).get(material_id)
    if row is None:
        raise NotFoundError("Material not found")
    # Staff may fetch any file; a student only their own section's. Without this
    # the id alone was enough to pull any class's material.
    if not principal.has(Permission.SUBMISSION_READ):
        allowed = await _readable_sections(db, principal)
        if str(row.section_id) not in allowed or not row.visible_to_students:
            raise ForbiddenError("This material was not shared with your class.")
    data = row.file_data
    # A disk/s3 reference (/api/files/...) is not something the portals can open
    # (they take an https URL or base64), so the bytes go out as base64, read for
    # this school only.
    if key_from_ref(data or "") is not None:
        try:
            blob = await asyncio.to_thread(read_stored, data, school_id=principal.school_id)
        except (OSError, ValueError) as exc:
            raise NotFoundError("This file could not be found.") from exc
        data = base64.b64encode(blob).decode()
    # The portals open this as a blob: of this type on their own origin, so it
    # is decided here, not read back from the row (see served_type).
    return {
        "file_name": row.file_name,
        "file_type": served_type(row.file_name, data),
        "file_data": data,
    }


@router.patch("/{material_id}", response_model=CourseMaterialOut)
async def update_material(
    material_id: str,
    body: CourseMaterialUpdate,
    background: BackgroundTasks,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CourseMaterialOut:
    """Correct a material's details without re-uploading the file.

    There was no PATCH at all, so a mistyped title on a lesson plan or a
    resource was permanent — the row offered Download and Delete, and the only
    way to fix a name was to delete the file and upload it again. The bytes are
    deliberately not editable here: replacing content under an unchanged title
    is a new upload, not an edit.
    """
    repo = CourseMaterialRepository(db)
    row = await repo.get(material_id)
    if row is None:
        raise NotFoundError("Material not found")
    await _assert_mine(row, principal, db)
    data = body.model_dump(exclude_unset=True)
    if data.get("section_id") is not None:
        await assert_section_in_scope(data["section_id"], principal, db)
    if "subject_id" in data or "section_id" in data:
        await assert_teaches_subject(db, principal, data.get("section_id", row.section_id), data.get("subject_id", row.subject_id))
    # The AI's copy is scoped by class and subject and carries the description,
    # so a change to any of them re-sends the note.
    rescope = any(k in data and str(data[k] or "") != str(getattr(row, k) or "")
                  for k in ("section_id", "subject_id", "description", "title"))
    was_shown, was_indexed = bool(row.visible_to_students), row.ai_status is not None
    for field, value in data.items():
        setattr(row, field, value)
    # Sharing a note sends it to the AI; hiding it takes it back out.
    change = _ai_index_change(row.category, shown=bool(row.visible_to_students),
                              was_shown=was_shown, was_indexed=was_indexed, rescope=rescope)
    if change == "send":
        row.ai_status, row.ai_error = "pending", None
    elif change == "forget":
        row.ai_status, row.ai_error = None, None
    await db.flush()
    await db.refresh(row)
    out = CourseMaterialOut.model_validate(_ser(row))
    await db.commit()
    if change == "send":
        background.add_task(
            index_note, get_settings(), session_factory(),
            material_id=str(row.id), school_id=str(active_school_id(principal)),
            actor_user_id=str(principal.user_id), role=_role(principal),
        )
    elif change == "forget":
        background.add_task(
            forget_note, get_settings(), material_id=str(row.id),
            school_id=str(active_school_id(principal)),
            actor_user_id=str(principal.user_id), role=_role(principal),
        )
    return out


@router.post("/{material_id}/reindex", response_model=CourseMaterialOut)
async def reindex_material(
    material_id: str,
    background: BackgroundTasks,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> CourseMaterialOut:
    """Send a note to the AI again — after a failure, or for a note from before.

    Reads the file back from storage, so it works for notes uploaded before AI
    indexing existed, whatever storage backend holds them.
    """
    row = await CourseMaterialRepository(db).get(material_id)
    if row is None:
        raise NotFoundError("Material not found")
    await _assert_mine(row, principal, db)
    if not row.visible_to_students:
        # The AI index is read by the students' tutor too (module docstring).
        raise ValidationError(
            "This note isn't shared with the class, so the AI doesn't read it. "
            "Share it with the class first."
        )
    row.ai_status = "pending"
    row.ai_error = None
    await db.flush()
    await db.refresh(row)
    out = CourseMaterialOut.model_validate(_ser(row))
    await db.commit()
    background.add_task(
        index_note, get_settings(), session_factory(),
        material_id=str(row.id), school_id=str(active_school_id(principal)),
        actor_user_id=str(principal.user_id), role=_role(principal),
    )
    return out


@router.delete("/{material_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_material(
    material_id: str,
    background: BackgroundTasks,
    principal: Principal = Depends(_manage),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> None:
    repo = CourseMaterialRepository(db)
    row = await repo.get(material_id)
    if row is None:
        raise NotFoundError("Material not found")
    await _assert_mine(row, principal, db)
    was_indexed = row.ai_status is not None
    await repo.delete(row)
    if was_indexed:
        # The AI must stop grounding on a note its teacher deleted.
        background.add_task(
            forget_note, get_settings(), material_id=str(material_id),
            school_id=str(active_school_id(principal)),
            actor_user_id=str(principal.user_id), role=_role(principal),
        )


async def _assert_mine(row: CourseMaterial, principal: Principal, db: AsyncSession) -> None:
    """A teacher may rename or remove only files they uploaded.

    The list showed other teachers' files with a Delete button beside them, and
    nothing on this side would have refused the click.
    """
    # The uploader, or the head of the school; nobody else, so a file's class
    # (who sees it) is changed only by them (Student BUG-003).
    if principal.user_id is not None and str(row.uploaded_by or "") == str(principal.user_id):
        return
    if principal.role in (Role.PRINCIPAL, Role.SUPERADMIN) or principal.role_key in ("principal", "superadmin"):
        return
    raise ForbiddenError("That file was uploaded by someone else.")
