"""Roles, permissions, and the authenticated principal.

RBAC = roles (coarse) + permissions (fine-grained). The backend is the source of
truth; the frontend mirrors these only for UI gating. Permission checks are
enforced via FastAPI dependencies (see ``dependencies.py`` in each service).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum


class Role(StrEnum):
    """Platform role hierarchy (highest → lowest authority):

    Super Admin → Principal → Teacher → Student → Parent → Accountant → HR → Staff.

    The Super Admin is the platform operator (XENOCIPHER) with unrestricted,
    cross-school access. The Principal is the head of a single school and runs its
    complete ERP. There is no separate school-level "admin" role — the Principal is
    the top school-scoped authority (a legacy ``admin`` role was folded into it).
    """

    SUPERADMIN = "superadmin"   # XENOCIPHER platform operator — cross-school, unrestricted
    PRINCIPAL = "principal"     # head of a single school — runs its complete ERP
    TEACHER = "teacher"
    STUDENT = "student"
    PARENT = "parent"
    ACCOUNTANT = "accountant"   # school finance office (fees, invoices, payments)
    HR = "hr"                   # school human resources (staff records)
    STAFF = "staff"             # general school staff member (read-mostly)
    TUTOR = "tutor"             # home-tutor marketplace (cross-cutting, not in the school chain)


# Fine-grained permissions grow per module. Format: "<resource>:<action>".
class Permission(StrEnum):
    # tenancy
    SCHOOL_READ = "school:read"
    SCHOOL_WRITE = "school:write"
    MEMBERSHIP_MANAGE = "membership:manage"
    USER_READ = "user:read"
    USER_WRITE = "user:write"
    # ERP core (Module 6)
    ERP_READ = "erp:read"            # read academic structure, students, staff
    ERP_MANAGE = "erp:manage"        # manage academic structure (years/classes/subjects)
    STUDENT_READ = "student:read"
    STUDENT_WRITE = "student:write"
    STAFF_READ = "staff:read"
    STAFF_WRITE = "staff:write"
    TIMETABLE_WRITE = "timetable:write"
    # LMS (Module 7)
    LMS_READ = "lms:read"            # view courses, lessons, assignments, exams
    LMS_MANAGE = "lms:manage"        # author courses/lessons/assignments/exams
    SUBMISSION_READ = "submission:read"
    SUBMISSION_WRITE = "submission:write"   # students submit their own work
    GRADE_WRITE = "grade:write"      # teachers grade & record results
    # AI Engine (Module 13)
    AI_TUTOR = "ai:tutor"            # use the AI tutor (grounded chat)
    AI_MANAGE = "ai:manage"          # ingest/manage the RAG knowledge corpus
    AI_REPORTS = "ai:reports"        # generate AI performance reports
    # Home Tutor marketplace (Module 14)
    TUTOR_PROFILE = "tutor:profile"  # a tutor manages their own listing
    TUTOR_BROWSE = "tutor:browse"    # browse/search tutor listings
    TUTOR_BOOK = "tutor:book"        # request bookings with a tutor
    TUTOR_MANAGE = "tutor:manage"    # admin oversight of the marketplace
    # Communication (Module 15)
    COMM_READ = "comm:read"          # read announcements + own notifications
    COMM_MESSAGE = "comm:message"    # send/receive direct messages
    COMM_ANNOUNCE = "comm:announce"  # post announcements to an audience
    # Payments (Module 16)
    FEE_MANAGE = "fee:manage"        # define fee items + issue/cancel invoices
    FEE_READ = "fee:read"            # view invoices + payments (own or all)
    FEE_PAY = "fee:pay"              # record a payment against an invoice
    # Analytics (Module 17)
    ANALYTICS_VIEW = "analytics:view"  # view cross-domain school analytics
    # Deliberately separate from ANALYTICS_VIEW: pastoral staff need to see which
    # learners are struggling WITHOUT being handed the school's finance analytics.
    # Held by teachers and principals; never by students or parents — a risk label
    # shown to a child (or used at home) can follow them for years.
    STUDENT_RISK_VIEW = "student_risk:view"  # view at-risk flags for learners
    # Library (barcode/QR scanning: catalog + issue/return)
    LIBRARY_READ = "library:read"      # view the book catalog + issued-book records
    LIBRARY_MANAGE = "library:manage"  # catalog books, issue & return books
    # HR / payroll — deliberately separate from STAFF_READ (the staff *directory*,
    # which teachers may browse). Leave approvals, payroll runs and payslips are
    # sensitive and stay with the principal + HR office only.
    HR_READ = "hr:read"


# Convenience bundles.
_ERP_FULL = {
    Permission.ERP_READ, Permission.ERP_MANAGE,
    Permission.STUDENT_READ, Permission.STUDENT_WRITE,
    Permission.STAFF_READ, Permission.STAFF_WRITE,
    Permission.TIMETABLE_WRITE,
    Permission.LIBRARY_READ, Permission.LIBRARY_MANAGE,
}
_ERP_READONLY = {Permission.ERP_READ, Permission.STUDENT_READ, Permission.STAFF_READ}

_LMS_FULL = {
    Permission.LMS_READ, Permission.LMS_MANAGE,
    Permission.SUBMISSION_READ, Permission.GRADE_WRITE,
}

# Staff can use the tutor, curate the knowledge corpus, and generate reports.
_AI_STAFF = {Permission.AI_TUTOR, Permission.AI_MANAGE, Permission.AI_REPORTS}

# Everyone in a school can read announcements/notifications and message each other.
_COMM_BASE = {Permission.COMM_READ, Permission.COMM_MESSAGE}


# Default role -> permission grants. Fine-grained overrides come from the DB later.
ROLE_PERMISSIONS: dict[Role, set[Permission]] = {
    Role.SUPERADMIN: set(Permission),  # everything, cross-school
    # The Principal is the top school-scoped authority — runs the complete School
    # ERP. This grant absorbs the former school "admin" role: full academics + LMS +
    # AI + fees, plus school settings, membership management, and user provisioning.
    Role.PRINCIPAL: {
        Permission.SCHOOL_READ, Permission.SCHOOL_WRITE, Permission.MEMBERSHIP_MANAGE,
        Permission.USER_READ, Permission.USER_WRITE,
        *_ERP_FULL, *_LMS_FULL, *_AI_STAFF,
        Permission.TUTOR_BROWSE, Permission.TUTOR_MANAGE, *_COMM_BASE, Permission.COMM_ANNOUNCE,
        Permission.FEE_MANAGE, Permission.FEE_READ, Permission.FEE_PAY, Permission.ANALYTICS_VIEW,
        Permission.STUDENT_RISK_VIEW, Permission.HR_READ,
    },
    # Teachers author their courses, read submissions, and grade — but don't manage
    # the school's academic structure (that's ERP-readonly for them).
    Role.TEACHER: {
        Permission.USER_READ, *_ERP_READONLY,
        Permission.LMS_READ, Permission.LMS_MANAGE,
        Permission.SUBMISSION_READ, Permission.GRADE_WRITE, *_AI_STAFF,
        *_COMM_BASE, Permission.COMM_ANNOUNCE,
        Permission.LIBRARY_READ, Permission.LIBRARY_MANAGE,
        # Early-warning flags are actionable by the person who teaches the child,
        # so teachers see them — but not the wider school analytics.
        Permission.STUDENT_RISK_VIEW,
    },
    # Students view learning content, submit their own work, use the AI tutor,
    # and browse + book home tutors.
    Role.STUDENT: {
        Permission.LMS_READ, Permission.SUBMISSION_WRITE, Permission.AI_TUTOR,
        Permission.TUTOR_BROWSE, Permission.TUTOR_BOOK, *_COMM_BASE,
        Permission.FEE_READ, Permission.FEE_PAY,
    },
    # Parents view their child's learning content, ask the tutor, book home tutors,
    # and pay fees for their children. No ERP_READ: that opens school-wide lists
    # (every guardian's phone, every library loan, any section's timetable).
    # Everything a parent sees comes from /guardians/me/children/{id}/… routes,
    # which check the child is theirs.
    Role.PARENT: {
        Permission.LMS_READ, Permission.AI_TUTOR,
        Permission.TUTOR_BROWSE, Permission.TUTOR_BOOK, *_COMM_BASE,
        Permission.FEE_READ, Permission.FEE_PAY,
    },
    # Home tutors manage their own marketplace listing, respond to bookings, and
    # message students/parents.
    Role.TUTOR: {Permission.TUTOR_PROFILE, Permission.TUTOR_BROWSE, *_COMM_BASE},
    # Accountant — the school finance office: full fees/invoices/payments + read
    # students to bill them.
    Role.ACCOUNTANT: {
        Permission.USER_READ, Permission.STUDENT_READ, Permission.ERP_READ,
        Permission.FEE_MANAGE, Permission.FEE_READ, Permission.FEE_PAY,
        *_COMM_BASE,
    },
    # HR — manages staff records (read/write) but not academics or finance.
    Role.HR: {
        Permission.USER_READ, Permission.STAFF_READ, Permission.STAFF_WRITE,
        Permission.HR_READ, Permission.ERP_READ, *_COMM_BASE,
    },
    # Staff — a general school employee: read-only academic visibility + comms. No
    # write access to academics, finance, or membership (least-privileged school role).
    Role.STAFF: {
        Permission.USER_READ, *_ERP_READONLY, Permission.LMS_READ, *_COMM_BASE,
        # A librarian is a staff member — let the staff role run the library
        # (catalog + barcode/QR issue & return) from the Staff Portal.
        Permission.LIBRARY_READ, Permission.LIBRARY_MANAGE,
    },
}


@dataclass(frozen=True, slots=True)
class Principal:
    """The authenticated caller, resolved from a verified JWT.

    ``role``/``school_id`` are None right after login (identity established but no
    school context selected). A scoped token minted for an active membership
    fills them in — see the auth-service context/switch flow.
    """

    user_id: str
    school_id: str | None = None     # active tenant; None until a school is selected
    role: Role | None = None         # None until a membership context is active
    permissions: frozenset[Permission] = field(default_factory=frozenset)
    # Raw role key from the token — set for custom school roles that don't map to
    # the Role enum (fine-grained RBAC). None for system roles / no context.
    role_key: str | None = None
    # The signed-in identity's email, carried on the access token. Audit trails
    # record WHO acted, and a user id alone does not answer that question for the
    # person reading the log after an incident.
    email: str | None = None
    # Set on a "Log in as" token (the ``imp`` claim): the user id of the principal
    # who opened this staff member's session. Such a token may be used, but never
    # exchanged for another (tenancy context/switch refuses it), so it cannot
    # outlive its 30 minutes or shed the mark.
    impersonator: str | None = None
    # A session made on a school's own address (green-valley.skolarbot.com) is
    # tied to that school: ``bnd`` holds its id and ``site`` its address label.
    # Such a session can only ever enter that school (see skolar_common.sites).
    bound_school: str | None = None
    site: str | None = None
    # When the presented token stops working (its ``exp``, epoch seconds). The
    # school switch mints a token that ends no later than this one, so trading
    # tokens can narrow a session but never extend it (tenancy context/switch).
    expires_at: int | None = None

    @property
    def is_superadmin(self) -> bool:
        return self.role is Role.SUPERADMIN

    @property
    def has_tenant_context(self) -> bool:
        return self.school_id is not None and self.role is not None

    def has(self, perm: Permission) -> bool:
        if self.role is None:
            return False
        if self.role is Role.SUPERADMIN:
            return True
        return perm in self.permissions or perm in ROLE_PERMISSIONS.get(self.role, set())
