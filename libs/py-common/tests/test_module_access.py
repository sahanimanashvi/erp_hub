"""Office modules: which Designation grants add server permissions, and which never do.

Employee -> Designation could tick Fees, Transport, Admission and the other
modules with no staff-portal page for a teacher, and nothing happened anywhere:
the server decided access by role alone. module_access turns those ticks into
permissions on the employee's token. These tests pin the rule, and the cases
that must add nothing.
"""

from __future__ import annotations

from skolar_common.module_access import (
    MODULE_PERMISSIONS,
    OFFICE_MODULES,
    ResolvedGrants,
    designation_matches,
    normalize_designation,
    office_modules,
    office_permissions,
    resolve_grants,
)
from skolar_common.rbac import Permission

# The default Teacher grant the Designation page seeds (TEACHER_GRANT there).
TEACHER_GRANT = [
    "home::Dashboard", "timetable", "attendance::Attendance", "attendance::Biometric", "homework",
    "exam::Exams & Results", "result::Results & Report Cards", "student::Students",
    "class::Add Class", "communication::Notices", "leave", "salary", "holiday", "reports",
]

DESIGNATIONS = [
    {"id": 1, "name": "Teacher", "type": "Others", "granted": TEACHER_GRANT},
    {"id": 2, "name": "Accountant", "type": "Others",
     "granted": ["home::Dashboard", "fees::Fees", "payments::Accounting"]},
    {"id": 3, "name": "Vice Principal", "type": "Admin", "granted": []},
]


def test_designation_labels_fold_like_the_portals():
    assert normalize_designation("Teacher — English") == "teacher"
    assert normalize_designation("  Senior   Teacher - Maths ") == "senior teacher"
    assert designation_matches("Teacher", ["Teacher — Science", None])
    assert not designation_matches("Teacher", ["Senior Teacher — Science"])
    assert not designation_matches("", ["Teacher"])


def test_the_default_teacher_grant_adds_no_office_permission():
    # Its modules all have staff-portal pages: tying principal-level permissions
    # to them would hand every teacher the whole school's records.
    r = resolve_grants(staff_id="t1", designation="Teacher — English", role=None,
                       designations=DESIGNATIONS, overrides=[])
    assert r.source == "designation"
    assert office_modules(r) == frozenset()
    assert office_permissions(r) == frozenset()


def test_ticking_an_office_module_for_a_designation_adds_its_permissions():
    r = resolve_grants(staff_id="a1", designation="Accountant", role=None,
                       designations=DESIGNATIONS, overrides=[])
    assert office_modules(r) == {"fees", "payments"}
    perms = office_permissions(r)
    assert {Permission.FEE_MANAGE, Permission.FEE_READ, Permission.FEE_PAY} <= perms
    assert Permission.STAFF_WRITE not in perms


def test_a_child_id_counts_for_its_module():
    r = ResolvedGrants(("transport::Transport Setup",), "designation")
    assert office_modules(r) == {"transport"}


def test_a_per_employee_override_wins_over_the_designation():
    overrides = [{"id": "t1", "name": "Manoj Kumar",
                  "granted": ["transport::Transport", "health::Healthcare"]}]
    r = resolve_grants(staff_id="t1", designation="Teacher", role=None,
                       designations=DESIGNATIONS, overrides=overrides)
    assert r.source == "override"
    assert office_modules(r) == {"transport", "health"}
    # Another teacher keeps the designation's grant.
    other = resolve_grants(staff_id="t2", designation="Teacher", role=None,
                           designations=DESIGNATIONS, overrides=overrides)
    assert office_modules(other) == frozenset()


def test_an_admin_designation_opens_every_office_module():
    r = resolve_grants(staff_id="v1", designation="Vice Principal", role=None,
                       designations=DESIGNATIONS, overrides=[])
    assert r.grants is None and r.source == "admin-designation"
    assert office_modules(r) == OFFICE_MODULES
    assert office_permissions(r) == frozenset().union(*MODULE_PERMISSIONS.values())


def test_nothing_configured_adds_nothing():
    # The staff portal treats "no designation matched" as unrestricted for its own
    # menu. That must never become school-wide office access.
    for designations in ([], None, DESIGNATIONS):
        r = resolve_grants(staff_id="x", designation="Bus Driver", role=None,
                           designations=designations, overrides=None)
        assert r.source == "none"
        assert office_permissions(r) == frozenset()


def test_the_profile_role_matches_when_the_designation_does_not():
    r = resolve_grants(staff_id="x", designation="Front Office Executive", role="Accountant",
                       designations=DESIGNATIONS, overrides=[])
    assert office_modules(r) == {"fees", "payments"}


def test_unticking_removes_the_permission():
    def grant(ids: list[str]):
        return resolve_grants(staff_id="t1", designation="Teacher", role=None,
                              designations=DESIGNATIONS,
                              overrides=[{"id": "t1", "name": "", "granted": ids}])
    before, after = grant(["fees::Fees"]), grant([])
    assert Permission.FEE_MANAGE in office_permissions(before)
    assert office_permissions(after) == frozenset()


def test_a_page_tick_opens_its_module() -> None:
    """Employee -> Designation now ticks pages ("admission::/enquiries"); the
    module is still the part before "::", so a page carries its module's
    permissions and a teaching page carries none."""
    from skolar_common.module_access import ResolvedGrants, office_modules

    r = ResolvedGrants(("admission::/enquiries", "class::/notes", "home::/dashboard", "fees::/billing"), "override")
    assert office_modules(r) == frozenset({"admission", "fees"})


def test_the_designation_wins_over_the_profile_role():
    """Sheet round 11, DES-1: a Librarian whose profile role is "Teacher" gets the
    Librarian ticks, not whichever of the two entries comes first in the list."""
    designations = [
        {"name": "Teacher", "type": "Others", "granted": ["home::/dashboard"]},
        {"name": "Librarian", "type": "Others", "granted": ["operations::/library"]},
    ]
    r = resolve_grants(staff_id="x", designation="Librarian", role="Teacher",
                       designations=designations, overrides=[])
    assert r.grants == ("operations::/library",)
    # The role still decides when no entry names the designation.
    r = resolve_grants(staff_id="x", designation="Bus Driver", role="Teacher",
                       designations=designations, overrides=[])
    assert r.grants == ("home::/dashboard",)

