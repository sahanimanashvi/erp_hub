"""Setup completeness — what a school still has to configure (master spec §44).

§43 gives the onboarding order and §44 asks for the dashboard: "School setup: 82%"
with a line per area, and one rule that matters more than the number — "do not
prevent small schools from operating simply because optional modules are
disabled".

So every check carries whether it is REQUIRED to operate or optional, and the
percentage counts only the required ones. A one-teacher primary school with no
hostel, no transport and no library reads 100%, because it is in fact ready.

The checks are counts, deliberately: this screen is read at the end of a long
afternoon of data entry and has to answer "what is left" from the data rather than
from a checklist somebody remembered to tick.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from fastapi import APIRouter, Depends
from skolar_common.custom_fields import CustomFieldDefinition
from skolar_common.numbering import NumberingRule
from skolar_common.rbac import Permission, Principal
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import active_school_id, get_tenant_db, require
from app.setting_rules import PROFILE_REQUIRED, canonicalise_profile, profile_complete
from app.models import (
    AcademicYear,
    DocumentTemplate,
    GradingScheme,
    SchoolClass,
    SchoolSetting,
    Section,
    Staff,
    Student,
    StudentEnrollment,
    Subject,
    TimetableSlot,
)

router = APIRouter(prefix="/api/erp/setup", tags=["setup-completeness"])

_read = require(Permission.ERP_READ)


@dataclass
class Check:
    key: str
    label: str
    # False for a module a small school can run without. Optional checks are
    # reported but kept out of the percentage (§44's rule).
    required: bool
    count: int
    done: bool
    # What to do next, written for the person who has to do it.
    hint: str
    href: str | None = None


@dataclass
class Area:
    key: str
    label: str
    checks: list[Check] = field(default_factory=list)


async def _count(db: AsyncSession, model, *where) -> int:
    stmt = select(func.count()).select_from(model)
    for clause in where:
        stmt = stmt.where(clause)
    return int(await db.scalar(stmt) or 0)


@router.get("/completeness")
async def completeness(
    principal: Principal = Depends(_read),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> dict:
    """Every setup area, whether it is done, and what is left."""
    school_id = active_school_id(principal)

    sessions = await _count(db, AcademicYear)
    current_session = await _count(db, AcademicYear, AcademicYear.is_current.is_(True))
    classes = await _count(db, SchoolClass)
    sections = await _count(db, Section)
    subjects = await _count(db, Subject)
    staff = await _count(db, Staff, Staff.status == "active")
    students = await _count(db, Student, Student.status == "active")
    enrollments = await _count(db, StudentEnrollment, StudentEnrollment.is_current.is_(True))
    timetable = await _count(db, TimetableSlot)
    grading = await _count(db, GradingScheme)
    templates = await _count(db, DocumentTemplate, DocumentTemplate.is_active.is_(True))
    numbering = await _count(db, NumberingRule)
    custom_fields = await _count(db, CustomFieldDefinition, CustomFieldDefinition.active.is_(True))

    # The profile and branding are the `general` settings document, which Setup →
    # General Settings writes. Only that document is read: merging every settings
    # document let an `address` in some unrelated screen tick the profile.
    general = await db.scalar(select(SchoolSetting.value).where(SchoolSetting.key == "general"))
    stored: dict = general if isinstance(general, dict) else {}
    # Done when every field the profile requires is filled (Principal BUG-294):
    # a name and a country alone used to tick it on the profile page's own list.
    missing_profile = [label for k, label in PROFILE_REQUIRED.items() if not str(stored.get(k) or "").strip()]
    # Round 2: the same rules a save is held to, shapes included, so a profile
    # saved before them ("New Delhi" under Uttar Pradesh, a phone of 12 digits)
    # does not read as done either.
    as_saved = dict(stored)
    canonicalise_profile(as_saved)
    profile_done, profile_wrong = profile_complete(as_saved)
    # The screen stores the uploaded logo as `logoUrl`.
    branding_done = bool(stored.get("logoUrl"))

    # Fees and their invoices belong to the payments service, which shares this
    # database — read with SQL rather than a round trip through nginx for one count.
    async def scalar(sql: str) -> int:
        return int(
            await db.scalar(text(sql), {"sid": school_id})  # type: ignore[arg-type]
            or 0
        )

    # Who teaches what (teaching_assignments), for the current session's
    # sections. A school with no teacher assigned used to read 100% ready.
    # Classes carry their own subject list, or the school keeps one school-wide
    # list; with the first, every subject of the class needs a subject teacher,
    # with the second (which subjects a section takes is not recorded) a
    # section needs at least one.
    current_sections = (
        "SELECT sec.id, sec.class_id, sec.class_teacher_id FROM sections sec JOIN classes c ON c.id = sec.class_id "
        "WHERE c.school_id = CAST(:sid AS uuid) AND (c.academic_year_id IS NULL OR c.academic_year_id IN "
        "(SELECT id FROM academic_years WHERE school_id = CAST(:sid AS uuid) AND is_current))"
    )
    live_sections = await scalar(f"SELECT count(*) FROM ({current_sections}) s")
    no_class_teacher = await scalar(f"SELECT count(*) FROM ({current_sections}) s WHERE s.class_teacher_id IS NULL")
    sections_short = await scalar(f"""
        SELECT count(*) FROM ({current_sections}) s
         WHERE CASE WHEN EXISTS (SELECT 1 FROM subjects sb WHERE sb.class_id = s.class_id)
              THEN EXISTS (
                  SELECT 1 FROM subjects sb WHERE sb.class_id = s.class_id
                     AND coalesce(sb.is_enabled, true)
                     AND NOT EXISTS (SELECT 1 FROM teaching_assignments ta WHERE ta.section_id = s.id
                                        AND ta.subject_id = sb.id AND ta.role = 'primary' AND ta.to_date IS NULL))
              ELSE NOT EXISTS (SELECT 1 FROM teaching_assignments ta WHERE ta.section_id = s.id
                                  AND ta.role = 'primary' AND ta.to_date IS NULL)
              END
    """)

    fee_components = await scalar(
        "SELECT count(*) FROM fee_components WHERE school_id = CAST(:sid AS uuid) AND is_active"
    )
    fee_structures = await scalar(
        "SELECT count(*) FROM fee_structures WHERE school_id = CAST(:sid AS uuid) AND is_active"
    )
    invoices = await scalar(
        "SELECT count(*) FROM invoices WHERE school_id = CAST(:sid AS uuid) AND status <> 'cancelled'"
    )

    areas: list[Area] = [
        Area("school", "The school itself", [
            Check("profile", "School profile", True, 1 if profile_done else 0, profile_done,
                  ("Still to fill: " + ", ".join(missing_profile) + " — every certificate and invoice prints them.")
                  if missing_profile else (f"To correct: {profile_wrong}" if profile_wrong else
                                           "Fill in the address and a contact number — every certificate and invoice prints them."),
                  "/setup/general"),
            Check("branding", "Logo and branding", False, 1 if branding_done else 0, branding_done,
                  "Upload the school's logo so documents and the portals carry it.",
                  "/setup/general"),
        ]),
        Area("academic", "Academic structure", [
            Check("session", "Academic session", True, sessions, current_session > 0,
                  "Create this year's session and mark it current — classes, fees and results all hang off it.",
                  "/academics/session"),
            Check("classes", "Classes", True, classes, classes > 0,
                  "Add the classes this school teaches.", "/academics/class"),
            Check("sections", "Sections", True, sections, sections > 0,
                  "Add at least one section per class — students are enrolled into sections, not classes.",
                  "/academics/class"),
            Check("subjects", "Subjects", True, subjects, subjects > 0,
                  "Add the subjects each class is taught.", "/academics/subject"),
            Check("timetable", "Timetable", False, timetable, timetable > 0,
                  "Build the timetable so students and teachers see their periods.", "/timetable"),
        ]),
        Area("people", "People", [
            Check("staff", "Teachers and staff", True, staff, staff > 0,
                  "Add the teaching staff — a section needs a class teacher.", "/staff/add"),
            Check("class_teachers", "A class teacher for every section", True,
                  live_sections - no_class_teacher, live_sections > 0 and no_class_teacher == 0,
                  f"{no_class_teacher} section{'s' if no_class_teacher != 1 else ''} of this session "
                  "ha" + ("ve" if no_class_teacher != 1 else "s") + " no class teacher yet."
                  if no_class_teacher else "Give every section a class teacher.",
                  "/academics/class"),
            Check("teaching", "A teacher for every subject", True,
                  live_sections - sections_short, live_sections > 0 and sections_short == 0,
                  f"{sections_short} section{'s' if sections_short != 1 else ''} still "
                  "ha" + ("ve" if sections_short != 1 else "s") + " subjects with no teacher assigned. "
                  "Students and parents see who teaches each subject from this."
                  if sections_short else "Assign a teacher to each subject of each section.",
                  "/academics/subject-mapping"),
            Check("students", "Students", True, students, students > 0,
                  "Admit the students, or import them in bulk.", "/students/add"),
            Check("enrollments", "Students enrolled in this session", True, enrollments,
                  enrollments >= students and students > 0,
                  "Every active student needs a current enrollment. Promote last year's cohort, "
                  "or check the ones admitted before the session was opened.",
                  "/students/promote"),
        ]),
        Area("fees", "Fees", [
            Check("fee_components", "What the school charges for", True, fee_components,
                  fee_components > 0,
                  "Add the fee components — tuition, transport, whatever this school bills under.",
                  "/setup/fee-structure"),
            Check("fee_structures", "What each costs", True, fee_structures, fee_structures > 0,
                  "Price each component for the classes it applies to.", "/setup/fee-structure"),
            Check("invoices", "Invoices raised", False, invoices, invoices > 0,
                  "Generate this period's invoices once the prices are set.", "/setup/fee-structure"),
        ]),
        Area("exams", "Exams and results", [
            Check("grading", "Grading scheme", True, grading, grading > 0,
                  "Set up how marks become grades, or results cannot be published.",
                  "/exam-management/grading-setup"),
        ]),
        Area("documents", "Documents", [
            Check("numbering", "Numbering", False, numbering, numbering > 0,
                  "Set the prefixes for invoices, receipts and certificates. Until then the "
                  "platform defaults are used, which work.",
                  "/setup/numbering"),
            Check("templates", "Document templates", False, templates, templates > 0,
                  "Make the certificates and invoices carry this school's own wording. Until then "
                  "the built-in layouts are used, which work.",
                  "/setup/document-templates"),
            Check("custom_fields", "Custom fields", False, custom_fields, custom_fields > 0,
                  "Add any extra details this school collects about students or staff.",
                  "/setup/custom-fields"),
        ]),
    ]

    required = [c for a in areas for c in a.checks if c.required]
    done = [c for c in required if c.done]
    percent = round(100 * len(done) / len(required)) if required else 100
    # The first unfinished required check, in the order §43 lays the wizard out —
    # so the dashboard can say what to do rather than only how far along it is.
    next_up = next((c for a in areas for c in a.checks if c.required and not c.done), None)

    return {
        "percent": percent,
        "required_total": len(required),
        "required_done": len(done),
        # True when the school can actually run: every required area is set up.
        "ready": percent == 100,
        "next_step": (
            {"key": next_up.key, "label": next_up.label, "hint": next_up.hint, "href": next_up.href}
            if next_up else None
        ),
        "areas": [
            {
                "key": a.key,
                "label": a.label,
                "checks": [
                    {
                        "key": c.key, "label": c.label, "required": c.required,
                        "count": c.count, "done": c.done, "hint": c.hint, "href": c.href,
                    }
                    for c in a.checks
                ],
            }
            for a in areas
        ],
    }
