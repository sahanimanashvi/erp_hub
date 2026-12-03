"""ERP modules a plan can include — the catalog, and which module an API call belongs to.

Shared by the control plane (where a plan picks its modules) and every school
server (which refuses calls to a module its plan leaves out), so the two cannot
disagree about what "library" covers. The portals hold the matching page
prefixes in ``@skolar/api`` (``modules.ts``); keep the keys in step.

The core ERP — students, staff, classes, attendance, timetable, leave,
announcements and messages, the dashboard and settings — is not listed: every
school has it, whatever its plan.

A school's list is stored in ``schools.modules``. NULL means every module,
which is how every school behaved before plans carried modules; an empty list
means the core ERP only.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Module:
    key: str
    label: str
    category: str
    description: str
    # API path prefixes that belong to the module.
    api: tuple[str, ...] = ()
    # Generic record kinds (/api/erp/records/<kind>) that belong to it; a kind
    # matches when it equals an entry or starts with it followed by "-".
    records: tuple[str, ...] = ()


MODULES: tuple[Module, ...] = (
    Module("admissions", "Admissions & Enquiries", "Front office",
           "Admission forms, enquiries and their sources, invitees.",
           api=("/api/erp/admissions",), records=("enquiry-sources", "invitees")),
    Module("front_office", "Visitors & Services", "Front office",
           "Visitor log, service requests and scheduled services.",
           records=("visitors", "service-requests", "scheduled-services")),
    Module("exams", "Exams & Results", "Learning",
           "Datesheets, marks, grading schemes, report cards and hall plans.",
           api=("/api/erp/exams", "/api/erp/grading-schemes", "/api/erp/report-cards"),
           records=("exam",)),
    Module("online_exams", "Online Exams", "Learning",
           "Tests students take in the portal.",
           api=("/api/erp/online-exams",)),
    Module("homework", "Homework & Courses", "Learning",
           "Assignments, submissions, course material, syllabus and lesson topics.",
           api=("/api/erp/homework", "/api/erp/course-materials", "/api/lms"),
           records=("syllabus", "syllabus-progress", "lecture-topics")),
    Module("online_classes", "Online Classes", "Learning",
           "Live classes and the virtual classroom.",
           api=("/api/erp/online-classes",)),
    Module("assessment", "Student Assessment", "Learning",
           "Teacher ratings across academics, sports and conduct.",
           api=("/api/erp/student-ratings",)),
    Module("fees", "Fees & Payments", "Finance",
           "Fee structures, invoices, online collection, late fees and rate plans.",
           api=("/api/payments",), records=("fee", "pay", "rate-plans", "tax-rules")),
    Module("accounting", "Accounting", "Finance",
           "Income, expenses, account heads and transfers.",
           records=("accounting", "fin")),
    Module("payroll", "HR & Payroll", "Finance",
           "Salary structures, payroll runs, payslips and staff loans.",
           api=("/api/erp/hr/payroll", "/api/erp/hr/loans"), records=("hr-salary",)),
    Module("library", "Library", "Operations",
           "Catalogue, issue and return, fines.",
           api=("/api/erp/lib", "/api/erp/library")),
    Module("transport", "Transport & Tracking", "Operations",
           "Routes, vehicles, stoppages, drivers and live bus positions.",
           api=("/api/erp/transport",), records=("transport",)),
    Module("hostel", "Hostel", "Operations",
           "Blocks, rooms, wardens, meals and policies.",
           records=("hostel",)),
    Module("inventory", "Inventory & Procurement", "Operations",
           "Stores, products, stock in and out, suppliers and purchase orders.",
           records=("inventory", "inv", "orders", "purchase-orders")),
    Module("certificates", "Certificates", "Operations",
           "Transfer, bonafide and the other certificate kinds, issued and recorded.",
           api=("/api/erp/certificates",)),
    Module("biometric", "Biometric Attendance", "Operations",
           "Attendance devices and their logs.",
           records=("biometric", "attendance-biometric-devices", "attendance-device-logs")),
    Module("activities", "Activities, Events & Gallery", "Engagement",
           "Activities, achievements, events and the photo gallery.",
           records=("activities", "events", "gallery")),
    Module("ptm", "Parent-Teacher Meetings", "Engagement",
           "Booking parent-teacher meetings, and the feedback after them.",
           api=("/api/erp/ptm",), records=("ptm-feedback",)),
    Module("analytics", "Reports & Analytics", "Insight",
           "Analytics, early warning and report exports (pages only; dashboards keep their numbers)."),
    Module("website", "School Website", "Engagement",
           "The school's public website and its builder.",
           api=("/api/erp/site", "/api/ai/site")),
    Module("smart_board", "Smart Board", "Learning",
           "The classroom smart board.",
           api=("/api/ai/board",)),
    Module("udise", "UDISE+", "Compliance",
           "UDISE+ data collection and export.",
           api=("/api/erp/udise",)),
)

MODULE_KEYS: frozenset[str] = frozenset(m.key for m in MODULES)
_BY_KEY = {m.key: m for m in MODULES}
_RECORDS = "/api/erp/records/"


def module_for_path(path: str) -> str | None:
    """The module an API path belongs to, or None when it is core ERP."""
    if path.startswith(_RECORDS):
        kind = path[len(_RECORDS):].split("/", 1)[0]
        for m in MODULES:
            for r in m.records:
                if kind == r or kind.startswith(r + "-"):
                    return m.key
        return None
    for m in MODULES:
        for prefix in m.api:
            if path == prefix or path.startswith(prefix + "/"):
                return m.key
    return None


def label_of(key: str) -> str:
    m = _BY_KEY.get(key)
    return m.label if m else key


__all__ = ["MODULES", "MODULE_KEYS", "Module", "label_of", "module_for_path"]
