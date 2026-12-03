"""The report catalog — the single source of truth for every report the engine
can produce, grouped by category and scoped to school (Principal) or platform
(Super Admin).

Each ReportDef declares which filters are relevant and whether it is ``live``
(aggregated from real domain data) or a representative summary (for modules that
are not yet instrumented in the backend — Attendance, Library, Transport, Hostel,
Certificate, Support Tickets, API/Service Health). The frontend uses
``live`` to badge representative reports honestly.
"""

from __future__ import annotations

from dataclasses import dataclass, field

SCHOOL = "school"
PLATFORM = "platform"


@dataclass(frozen=True)
class CategoryDef:
    key: str
    label: str
    scope: str
    icon: str
    description: str


@dataclass(frozen=True)
class ReportDef:
    key: str
    title: str
    category: str
    scope: str
    live: bool = True
    filters: tuple[str, ...] = field(default_factory=tuple)
    permission: str = "reports.view"


# ---------------------------------------------------------------------------
# Categories
# ---------------------------------------------------------------------------
CATEGORIES: tuple[CategoryDef, ...] = (
    # School (Principal)
    CategoryDef("overview", "Overview Dashboard", SCHOOL, "LayoutDashboard", "School-wide KPIs and trends."),
    CategoryDef("academic", "Academic Reports", SCHOOL, "GraduationCap", "Exam results, performance and grades."),
    CategoryDef("attendance", "Attendance Reports", SCHOOL, "CalendarCheck", "Student and staff attendance."),
    CategoryDef("fees", "Fees & Billing Reports", SCHOOL, "IndianRupee", "Collection, dues and payment analysis."),
    CategoryDef("admission", "Admission Reports", SCHOOL, "ClipboardList", "Enquiries, applications and conversion."),
    CategoryDef("staff_hr", "Staff / HR Reports", SCHOOL, "Users", "Headcount, workload, leave and payroll."),
    CategoryDef("homework", "Homework & Assignment Reports", SCHOOL, "NotebookPen", "Assigned, submitted and pending work."),
    CategoryDef("communication", "Communication Reports", SCHOOL, "MessagesSquare", "Announcements, messages and engagement."),
    CategoryDef("library", "Library Reports", SCHOOL, "Library", "Issued books, overdue and fines."),
    CategoryDef("transport", "Transport Reports", SCHOOL, "Bus", "Routes, usage and transport dues."),
    CategoryDef("hostel", "Hostel Reports", SCHOOL, "BedDouble", "Occupancy, allocation and hostel dues."),
    CategoryDef("inventory", "Inventory Reports", SCHOOL, "Boxes", "Stock, low-stock and procurement."),
    CategoryDef("certificate", "Certificate Reports", SCHOOL, "Award", "Issued, pending and verification."),
    CategoryDef("custom", "Custom Reports", SCHOOL, "Wrench", "Build your own report."),
    # Platform (Super Admin)
    CategoryDef("platform_overview", "Platform Overview", PLATFORM, "Building2", "Schools, users and growth."),
    CategoryDef("tenants", "Schools / Tenants Reports", PLATFORM, "School", "Every tenant on the platform."),
    CategoryDef("subscription_revenue", "Subscription & Revenue", PLATFORM, "CreditCard", "Plans, MRR/ARR and renewals."),
    CategoryDef("module_usage", "Module Usage Reports", PLATFORM, "PackageCheck", "Adoption and feature usage."),
    CategoryDef("user_activity", "User Activity Reports", PLATFORM, "Activity", "Platform-wide user activity."),
    CategoryDef("school_health", "School Health Reports", PLATFORM, "HeartPulse", "Setup, data and risk scoring."),
    CategoryDef("support_tickets", "Support Ticket Reports", PLATFORM, "LifeBuoy", "Ticket volume and resolution."),
    CategoryDef("comm_delivery", "Communication Delivery", PLATFORM, "Send", "Platform message delivery."),
    CategoryDef("security_audit", "Security & Audit Reports", PLATFORM, "ShieldCheck", "Actions, logins and audit trail."),
    CategoryDef("api_integration", "API / Integration Reports", PLATFORM, "Plug", "API, webhooks and gateways."),
    CategoryDef("service_health", "Service Health Reports", PLATFORM, "Server", "Uptime and error rates."),
    CategoryDef("custom_platform", "Custom Reports", PLATFORM, "Wrench", "Build your own platform report."),
)

# Common filter groups reused across report defs.
_ACAD = ("academic_year", "term", "exam", "class_id", "section_id", "subject_id", "teacher_id", "student_id")
_ATT = ("date_from", "date_to", "class_id", "section_id", "student_id", "staff_id", "status")
_FEE = ("date_from", "date_to", "academic_year", "class_id", "section_id", "fee_head", "payment_status", "payment_mode")
_ADM = ("date_from", "date_to", "class_id", "source", "status", "category")
_HR = ("department", "designation", "date_from", "date_to", "staff_type", "status")
_HW = ("academic_year", "class_id", "section_id", "subject_id", "teacher_id", "status", "date_from", "date_to", "student_id")
_COMM = ("date_from", "date_to", "audience", "channel", "status", "class_id", "section_id")
_OPS = ("date_from", "date_to", "status")
_PLAT = ("date_from", "date_to", "school_id", "plan", "region", "status")
_SUB = ("date_from", "date_to", "plan", "status", "school_id", "region", "subscription_status")
_MOD = ("date_from", "date_to", "school_id", "plan", "region", "module")
_SEC = ("date_from", "date_to", "school_id", "user_role", "status")


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------
REPORTS: tuple[ReportDef, ...] = (
    # ---- School: overview ----
    # No filters: the dashboard is the school as it stands, and its Session /
    # From / To boxes changed nothing on it. With Generate gone (Principal
    # BUG-026, BUG-034) the page is the dashboard alone.
    ReportDef("overview.dashboard", "School Overview Dashboard", "overview", SCHOOL, True, ()),
    # ---- School: academic (live) ----
    ReportDef("academic.class_performance", "Class Performance", "academic", SCHOOL, True, _ACAD),
    ReportDef("academic.subject_performance", "Subject Performance", "academic", SCHOOL, True, _ACAD),
    ReportDef("academic.student_performance", "Student Performance", "academic", SCHOOL, True, _ACAD),
    ReportDef("academic.exam_result_summary", "Exam Result Summary", "academic", SCHOOL, True, _ACAD),
    ReportDef("academic.grade_distribution", "Grade Distribution", "academic", SCHOOL, True, _ACAD),
    # Not built yet, so flagged: the tile says so and the page does not run it
    # as if it were a report (Principal BUG-201).
    ReportDef("academic.teacher_subject_result", "Teacher-wise Subject Result", "academic", SCHOOL, False, _ACAD),
    ReportDef("academic.report_card", "Report Card Export", "academic", SCHOOL, False, _ACAD),
    # ---- School: attendance (live via erp-service: attendance_reports.py) ----
    ReportDef("attendance.daily", "Daily Attendance", "attendance", SCHOOL, True, _ATT),
    ReportDef("attendance.monthly", "Monthly Attendance", "attendance", SCHOOL, True, _ATT),
    ReportDef("attendance.class_wise", "Class-wise Attendance", "attendance", SCHOOL, True, _ATT),
    ReportDef("attendance.student_history", "Student Attendance History", "attendance", SCHOOL, True, _ATT),
    ReportDef("attendance.defaulter", "Defaulter List (Below 75%)", "attendance", SCHOOL, True, _ATT),
    ReportDef("attendance.staff", "Staff Attendance", "attendance", SCHOOL, True, _ATT),
    ReportDef("attendance.late_coming", "Late Coming Report", "attendance", SCHOOL, True, _ATT),
    # ---- School: fees (live via payment-service: fee_reports.py) ----
    ReportDef("fees.collection_summary", "Fee Collection Summary", "fees", SCHOOL, True, _FEE),
    ReportDef("fees.student_due", "Student Due Report", "fees", SCHOOL, True, _FEE),
    ReportDef("fees.class_due", "Class-wise Due Report", "fees", SCHOOL, True, _FEE),
    ReportDef("fees.daily_collection", "Daily Collection", "fees", SCHOOL, True, _FEE),
    ReportDef("fees.monthly_collection", "Monthly Collection", "fees", SCHOOL, True, _FEE),
    ReportDef("fees.payment_mode", "Payment Mode Report", "fees", SCHOOL, True, _FEE),
    ReportDef("fees.discount_waiver", "Discount / Waiver Report", "fees", SCHOOL, True, _FEE),
    ReportDef("fees.refund", "Refund Report", "fees", SCHOOL, True, _FEE),
    # ---- School: admission (live via erp-service: admission_reports.py) ----
    ReportDef("admission.enquiry_summary", "Enquiry Summary", "admission", SCHOOL, True, _ADM),
    ReportDef("admission.source_wise", "Source-wise Enquiries", "admission", SCHOOL, True, _ADM),
    ReportDef("admission.application_status", "Application Status", "admission", SCHOOL, True, _ADM),
    ReportDef("admission.seat_status", "Class-wise Seat Status", "admission", SCHOOL, True, _ADM),
    ReportDef("admission.conversion", "Admission Conversion Report", "admission", SCHOOL, True, _ADM),
    ReportDef("admission.pending_documents", "Pending Documents Report", "admission", SCHOOL, True, _ADM),
    ReportDef("admission.fee_collection", "Admission Fee Collection", "admission", SCHOOL, True, _ADM),
    # ---- School: staff / HR ----
    ReportDef("staff.attendance", "Staff Attendance", "staff_hr", SCHOOL, True, _HR),
    ReportDef("staff.workload", "Teacher Workload", "staff_hr", SCHOOL, False, _HR),
    ReportDef("staff.subject_allocation", "Teacher Subject Allocation", "staff_hr", SCHOOL, False, _HR),
    ReportDef("staff.leave", "Leave Report", "staff_hr", SCHOOL, False, _HR),
    ReportDef("staff.payroll", "Payroll Summary", "staff_hr", SCHOOL, True, _HR),
    ReportDef("staff.department_wise", "Department-wise Staff", "staff_hr", SCHOOL, True, _HR),
    ReportDef("staff.marks_entry_pending", "Marks Entry Pending Report", "staff_hr", SCHOOL, False, _HR),
    # ---- School: homework (live via erp-service: homework_reports.py) ----
    ReportDef("homework.assigned", "Homework Assigned Report", "homework", SCHOOL, True, _HW),
    ReportDef("homework.submission", "Assignment Submission Report", "homework", SCHOOL, True, _HW),
    ReportDef("homework.class_pending", "Class-wise Pending Homework", "homework", SCHOOL, True, _HW),
    ReportDef("homework.subject_wise", "Subject-wise Assignment Report", "homework", SCHOOL, True, _HW),
    ReportDef("homework.student_history", "Student Homework History", "homework", SCHOOL, True, _HW),
    ReportDef("homework.teacher_activity", "Teacher Activity Report", "homework", SCHOOL, True, _HW),
    # ---- School: communication (partial via comm-service) ----
    ReportDef("comm.announcement_delivery", "Announcement Delivery Report", "communication", SCHOOL, True, _COMM),
    ReportDef("comm.message_activity", "Message Activity Report", "communication", SCHOOL, True, _COMM),
    ReportDef("comm.notification_delivery", "Notification Delivery Report", "communication", SCHOOL, True, _COMM),
    ReportDef("comm.parent_engagement", "Parent Engagement Report", "communication", SCHOOL, True, _COMM),
    ReportDef("comm.failed_notifications", "Failed Notifications Report", "communication", SCHOOL, True, _COMM),
    ReportDef("comm.unread_messages", "Unread Messages Report", "communication", SCHOOL, True, _COMM),
    # ---- School: library (live, erp-service /lib) / transport / hostel / inventory / certificate ----
    ReportDef("library.issued", "Issued Books", "library", SCHOOL, True, _OPS),
    ReportDef("library.overdue", "Overdue Books", "library", SCHOOL, True, _OPS),
    ReportDef("library.fines", "Library Fines", "library", SCHOOL, True, _OPS),
    ReportDef("library.member_activity", "Member Activity", "library", SCHOOL, True, _OPS),
    ReportDef("transport.route_students", "Route-wise Students", "transport", SCHOOL, False, _OPS),
    ReportDef("transport.vehicle_usage", "Vehicle Usage", "transport", SCHOOL, False, _OPS),
    ReportDef("transport.route_fee_due", "Route Fee Due", "transport", SCHOOL, False, _OPS),
    ReportDef("transport.driver_assignment", "Driver Assignment", "transport", SCHOOL, False, _OPS),
    ReportDef("hostel.occupancy", "Occupancy Report", "hostel", SCHOOL, False, _OPS),
    ReportDef("hostel.room_allocation", "Room Allocation", "hostel", SCHOOL, False, _OPS),
    ReportDef("hostel.fee_due", "Hostel Fee Due", "hostel", SCHOOL, False, _OPS),
    ReportDef("hostel.mess_plan", "Mess Plan Report", "hostel", SCHOOL, False, _OPS),
    ReportDef("inventory.stock", "Stock Report", "inventory", SCHOOL, True, _OPS),
    ReportDef("inventory.low_stock", "Low Stock", "inventory", SCHOOL, True, _OPS),
    ReportDef("inventory.issued_items", "Issued Items", "inventory", SCHOOL, True, _OPS),
    ReportDef("inventory.procurement", "Procurement Report", "inventory", SCHOOL, True, _OPS),
    ReportDef("certificate.issued", "Issued Certificates", "certificate", SCHOOL, False, _OPS),
    ReportDef("certificate.pending_requests", "Pending Certificate Requests", "certificate", SCHOOL, False, _OPS),
    ReportDef("certificate.verification", "Certificate Verification Report", "certificate", SCHOOL, False, _OPS),
    # ---- School: custom ----
    # Not built: there is no report builder. It ran the Academic handler, so the
    # "Custom Reports" tab showed the Exam Result Summary under another name, and
    # flagged it live (Principal BUG-009). The portal lists built reports only.
    ReportDef("custom.builder", "Custom Report", "custom", SCHOOL, False, ("module", "date_from", "date_to")),

    # ---- Platform: overview (live) ----
    ReportDef("platform.total_schools", "Total Schools Report", "platform_overview", PLATFORM, True, _PLAT),
    ReportDef("platform.active_schools", "Active Schools Report", "platform_overview", PLATFORM, True, _PLAT),
    ReportDef("platform.inactive_schools", "Inactive Schools Report", "platform_overview", PLATFORM, True, _PLAT),
    ReportDef("platform.total_users", "Total Users Report", "platform_overview", PLATFORM, True, _PLAT),
    ReportDef("platform.growth", "Growth Report", "platform_overview", PLATFORM, True, _PLAT),
    ReportDef("platform.tenant_health", "Tenant Health Report", "platform_overview", PLATFORM, True, _PLAT),
    # ---- Platform: tenants (live) ----
    ReportDef("tenants.list", "Schools / Tenants List", "tenants", PLATFORM, True, _PLAT),
    ReportDef("tenants.by_plan", "Schools by Plan", "tenants", PLATFORM, True, _PLAT),
    ReportDef("tenants.by_status", "Schools by Status", "tenants", PLATFORM, True, _PLAT),
    # ---- Platform: subscription & revenue (control plane /api/cp/revenue; no plan history) ----
    ReportDef("subscription.mrr", "MRR Report", "subscription_revenue", PLATFORM, True, _SUB),
    ReportDef("subscription.arr", "ARR Report", "subscription_revenue", PLATFORM, True, _SUB),
    ReportDef("subscription.plan_wise", "Plan-wise Schools", "subscription_revenue", PLATFORM, True, _SUB),
    ReportDef("subscription.trial_ending", "Trial Ending Report", "subscription_revenue", PLATFORM, True, _SUB),
    ReportDef("subscription.renewal_due", "Renewal Due Report", "subscription_revenue", PLATFORM, True, _SUB),
    ReportDef("subscription.payment_failed", "Payment Failed Report", "subscription_revenue", PLATFORM, True, _SUB),
    ReportDef("subscription.churn_risk", "Churn Risk Report", "subscription_revenue", PLATFORM, True, _SUB),
    ReportDef("subscription.upgrade_downgrade", "Upgrade / Downgrade Report", "subscription_revenue", PLATFORM, False, _SUB),
    # ---- Platform: module usage (adoption live from schools.modules; usage not recorded) ----
    ReportDef("module.adoption", "Module Adoption Report", "module_usage", PLATFORM, True, _MOD),
    ReportDef("module.feature_usage", "Feature Usage Report", "module_usage", PLATFORM, False, _MOD),
    ReportDef("module.low_usage", "Low Usage Schools", "module_usage", PLATFORM, False, _MOD),
    ReportDef("module.smart_board", "Smart Board Usage", "module_usage", PLATFORM, False, _MOD),
    ReportDef("module.ai_tutor", "AI Tutor Usage", "module_usage", PLATFORM, False, _MOD),
    ReportDef("module.online_class", "Online Class Usage", "module_usage", PLATFORM, False, _MOD),
    # ---- Platform: user activity (live via activity_logs) ----
    ReportDef("user.activity", "User Activity Report", "user_activity", PLATFORM, True, _SEC),
    # ---- Platform: school health (partial/computed) ----
    ReportDef("health.setup_progress", "School Setup Progress", "school_health", PLATFORM, False, _PLAT),
    # Not built: no handler serves School Health, so this said "not built yet"
    # under a live flag, and the flag is what keeps a category in the super
    # admin's sidebar. Sign-ins are Security & Audit's Login Activity Report.
    ReportDef("health.login_activity", "Login Activity", "school_health", PLATFORM, False, _PLAT),
    ReportDef("health.data_completeness", "Data Completeness", "school_health", PLATFORM, False, _PLAT),
    ReportDef("health.operational_score", "Operational Health Score", "school_health", PLATFORM, False, _PLAT),
    ReportDef("health.support_risk", "Support Risk", "school_health", PLATFORM, False, _PLAT),
    ReportDef("health.payment_risk", "Payment Risk", "school_health", PLATFORM, False, _PLAT),
    # ---- Platform: support tickets (representative) ----
    ReportDef("support.summary", "Support Ticket Summary", "support_tickets", PLATFORM, False, _PLAT),
    # ---- Platform: communication delivery (partial) ----
    ReportDef("comm_platform.delivery", "Platform Communication Delivery", "comm_delivery", PLATFORM, False, _PLAT),
    # ---- Platform: security & audit (live via the activity log; sign-ins are its auth.* rows) ----
    ReportDef("security.login_activity", "Login Activity Report", "security_audit", PLATFORM, True, _SEC),
    ReportDef("security.failed_login", "Failed Login Report", "security_audit", PLATFORM, True, _SEC),
    ReportDef("security.permission_change", "Permission Change Report", "security_audit", PLATFORM, True, _SEC),
    ReportDef("security.superadmin_actions", "Super Admin Action Report", "security_audit", PLATFORM, True, _SEC),
    ReportDef("security.principal_actions", "Principal Action Report", "security_audit", PLATFORM, True, _SEC),
    ReportDef("security.suspicious", "Suspicious Activity Report", "security_audit", PLATFORM, True, _SEC),
    # ---- Platform: API / integration (representative) ----
    ReportDef("api.usage", "API Usage Report", "api_integration", PLATFORM, False, _PLAT),
    ReportDef("api.webhook", "Webhook Delivery Report", "api_integration", PLATFORM, False, _PLAT),
    ReportDef("api.payment_gateway", "Payment Gateway Report", "api_integration", PLATFORM, False, _PLAT),
    ReportDef("api.online_class", "Online Class Integration Report", "api_integration", PLATFORM, False, _PLAT),
    ReportDef("api.uptime", "Service Uptime Report", "api_integration", PLATFORM, False, _PLAT),
    ReportDef("api.error_rate", "Error Rate Report", "api_integration", PLATFORM, False, _PLAT),
    # ---- Platform: service health (representative / live-probe) ----
    ReportDef("service.health", "Service Health Report", "service_health", PLATFORM, False, _PLAT),
    # ---- Platform: custom ----
    # Not built, like the school one (BUG-009): it ran the Platform Overview
    # handler, so it returned the Total Schools report under this title, live.
    ReportDef("custom_platform.builder", "Custom Platform Report", "custom_platform", PLATFORM, False, ("module", "date_from", "date_to")),
)

# ---------------------------------------------------------------------------
# Filters the engine actually honours
# ---------------------------------------------------------------------------
# ``ReportDef.filters`` says which filters are *relevant* to a report. For a long
# time that was all it said: no handler read ``ctx["filters"]``, so every panel
# the UI drew was inert — a date range changed nothing, and the unchanged numbers
# came back looking filtered because ``filtersApplied`` echoed the request.
#
# This maps each category to the filters its handler really applies (see the
# filter helpers in engine.py). ``catalog_for`` narrows every report's declared
# filters to this set, so the UI only ever offers controls that work, and a
# category missing here shows no filter panel at all.
#
# Widening a handler means widening the tuple here in the same change.
HONORED_FILTERS: dict[str, tuple[str, ...]] = {
    # Platform — tenant rows carry id/slug, plan and status.
    "platform_overview": ("school_id", "plan", "status"),
    "tenants": ("school_id", "plan", "status"),
    "subscription_revenue": ("school_id", "plan", "status"),
    "module_usage": ("school_id", "plan"),
    # Platform — activity rows carry a timestamp. Deliberately no `user_role`:
    # ActivityLogOut has actor_email and no role, so that filter matched nothing.
    "security_audit": ("date_from", "date_to"),
    "user_activity": ("date_from", "date_to"),
    # School — the staff roster carries a designation, a status and, in each
    # record's profile, a department (staff_roster.py; Principal BUG-234, BUG-235).
    "staff_hr": ("department", "designation", "status"),
    # School — announcements carry an audience.
    "communication": ("audience",),
}


# Reports whose handler honours filters its category's others do not.
# Class / Subject / Student Performance read the ERP's formal exams, which carry
# a session, class, section and exam (academic_breakdowns.py; BUG-209).
HONORED_BY_REPORT: dict[str, tuple[str, ...]] = {
    **{key: ("academic_year", "exam", "class_id", "section_id")
       for key in ("academic.class_performance", "academic.subject_performance", "academic.student_performance")},
    # attendance_reports.py (staff attendance has no class or section).
    **{key: ("date_from", "date_to", "class_id", "section_id")
       for key in ("attendance.daily", "attendance.monthly", "attendance.class_wise", "attendance.student_history",
                   "attendance.defaulter", "attendance.late_coming")},
    "attendance.staff": ("date_from", "date_to"),
    # Staff attendance narrows to the roster picked as well (BUG-235).
    "staff.attendance": ("date_from", "date_to", "department", "designation", "status"),
    # Payroll runs are school-wide totals: a designation or status would change
    # nothing, so none is offered.
    "staff.payroll": (),
    # fee_reports.py (Principal BUG-222).
    **{key: ("date_from", "date_to", "class_id", "section_id", "payment_status", "payment_mode")
       for key in ("fees.collection_summary", "fees.student_due", "fees.class_due", "fees.daily_collection",
                   "fees.monthly_collection", "fees.payment_mode", "fees.discount_waiver", "fees.refund")},
    # Conversations and unread counts have no audience (BUG-276).
    "comm.message_activity": (),
    **{key: ("date_from", "date_to", "channel", "status", "audience")
       for key in ("comm.notification_delivery", "comm.failed_notifications", "comm.parent_engagement")},
    "comm.unread_messages": (),
    # homework_reports.py (BUG-274, BUG-275); Student Homework History is for one student.
    **{key: ("academic_year", "class_id", "section_id", "subject_id", "teacher_id", "status", "date_from", "date_to")
       for key in ("homework.assigned", "homework.submission", "homework.class_pending", "homework.subject_wise",
                   "homework.teacher_activity")},
    "homework.student_history": ("student_id",),
    # admission_reports.py (BUG-230).
    **{key: ("date_from", "date_to", "class_id", "source", "status")
       for key in ("admission.enquiry_summary", "admission.source_wise", "admission.application_status",
                   "admission.seat_status", "admission.conversion", "admission.pending_documents", "admission.fee_collection")},
}


def honored_filters(report: ReportDef) -> list[str]:
    """A report's declared filters, narrowed to the ones its handler honours,
    in the order the report declared them."""
    # A report listed with no filters has none: an empty tuple used to fall
    # through to its category's (Message Activity offered an audience it
    # ignores, BUG-276; Payroll a designation, BUG-235).
    allowed = HONORED_BY_REPORT[report.key] if report.key in HONORED_BY_REPORT else HONORED_FILTERS.get(report.category, ())
    return [f for f in report.filters if f in allowed]


_BY_KEY: dict[str, ReportDef] = {r.key: r for r in REPORTS}
_CAT_BY_KEY: dict[str, CategoryDef] = {c.key: c for c in CATEGORIES}


def get_report(key: str) -> ReportDef | None:
    return _BY_KEY.get(key)


def category(key: str) -> CategoryDef | None:
    return _CAT_BY_KEY.get(key)


def report_keys_in(category_key: str) -> list[str] | None:
    """The keys of one category's reports, or None for an unknown category.

    A category's key is not its reports' prefix everywhere: "staff_hr" holds
    "staff.*" and "communication" holds "comm.*", so filtering a list by
    ``f"{category}."`` showed the Staff and Communication pages nothing of
    their own (Principal BUG-234)."""
    if category_key not in _CAT_BY_KEY:
        return None
    return [r.key for r in REPORTS if r.category == category_key]


def in_category(report_key: str | None, category_key: str) -> bool:
    rep = _BY_KEY.get(report_key or "")
    return rep is not None and rep.category == category_key


def catalog_for(*, is_superadmin: bool, has_school: bool) -> dict:
    """Role/scope-aware catalog.

    - Platform Super Admin (no school): platform reports only.
    - Super Admin with a selected school OR a Principal: school reports only.
    """
    scope = PLATFORM if (is_superadmin and not has_school) else SCHOOL
    cats = [c for c in CATEGORIES if c.scope == scope]
    reports = [r for r in REPORTS if r.scope == scope]
    return {
        "scope": scope,
        "categories": [
            {
                "key": c.key, "label": c.label, "icon": c.icon, "description": c.description,
                "reports": [
                    {"key": r.key, "title": r.title, "live": r.live, "filters": honored_filters(r)}
                    for r in reports if r.category == c.key
                ],
            }
            for c in cats
        ],
    }
