"""Regressions for the 2026-10-19 ERP review (docs/erp-review/GAPS.md).

Each test names the GAPS.md item it pins. They run without a database: the
handlers are called directly with a stand-in session, or their source and
dependencies are inspected, the same way test_student_portal_fixes.py does.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common.exceptions import ForbiddenError  # noqa: E402
from skolar_common.rbac import Principal, Role  # noqa: E402

from app.api.routes import student_records as sr  # noqa: E402

SCHOOL = "11111111-1111-1111-1111-111111111111"
CHILD = "22222222-2222-2222-2222-222222222222"
OTHER = "33333333-3333-3333-3333-333333333333"


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _Row:
    def __init__(self, id):
        self.id = id


class FakeDB:
    """Answers the ownership lookup with ``owned`` and every other query with
    no rows, recording what was asked."""

    def __init__(self, owned: list[str]):
        self.owned = owned
        self.queries: list[str] = []

    async def execute(self, stmt, params=None):
        self.queries.append(str(stmt))
        if params and "u" in params:
            return _Rows([_Row(o) for o in self.owned])
        return _Rows([])


def _p(role: Role) -> Principal:
    return Principal(user_id="u-1", school_id=SCHOOL, role=role)


# --- S1: student records ---------------------------------------------------

@pytest.mark.parametrize("role", [Role.STUDENT, Role.PARENT])
@pytest.mark.parametrize("kind", ["medical", "discipline", "behaviour", "healthcare", "activity"])
async def test_s1_family_cannot_read_private_kinds(role, kind):
    with pytest.raises(ForbiddenError):
        await sr.list_records(kind=kind, student_id=CHILD, principal=_p(role), db=FakeDB([CHILD]))


@pytest.mark.parametrize("role", [Role.STUDENT, Role.PARENT])
async def test_s1_family_cannot_read_another_child(role):
    with pytest.raises(ForbiddenError):
        await sr.list_records(kind="achievement", student_id=OTHER, principal=_p(role), db=FakeDB([CHILD]))


async def test_s1_parent_reads_own_child_achievements():
    db = FakeDB([CHILD])
    assert await sr.list_records(kind="achievement", student_id=CHILD, principal=_p(Role.PARENT), db=db) == []
    assert any("student_records" in q for q in db.queries)


async def test_s1_parent_of_two_must_name_the_child():
    with pytest.raises(ForbiddenError):
        await sr.list_records(kind="achievement", student_id=None, principal=_p(Role.PARENT), db=FakeDB([CHILD, OTHER]))


async def test_s1_school_wide_list_needs_student_read():
    # The principal lists any kind school-wide. A teacher no longer reads medical
    # notes at all (they need student:write), and their other lists are held to
    # their own sections: test_security_student_data_scope.py.
    db = FakeDB([])
    assert await sr.list_records(kind="medical", student_id=None, principal=_p(Role.PRINCIPAL), db=db) == []
    with pytest.raises(ForbiddenError):
        await sr.list_records(kind="medical", student_id=None, principal=_p(Role.TEACHER), db=db)


def test_s1_writes_need_student_write():
    for path, method in (("", "POST"), ("/{record_id}", "DELETE")):
        route = next(r for r in sr.router.routes if r.path == f"/api/erp/student-records{path}" and method in r.methods)
        deps = [d.call for d in route.dependant.dependencies]
        assert sr._records_write in deps, f"{method} {path} must require student:write"


# --- S2: parents hold no school-wide read ----------------------------------

def test_s2_parent_holds_no_erp_read():
    from skolar_common.rbac import ROLE_PERMISSIONS, Permission

    assert Permission.ERP_READ not in ROLE_PERMISSIONS[Role.PARENT]
    assert not _p(Role.PARENT).has(Permission.ERP_READ)


def test_s2_guardian_directory_needs_erp_manage():
    # ERP_MANAGE since the security review: ERP_READ kept parents out but let
    # every teacher list every family's login (test_security_parent_logins_list).
    from skolar_common.rbac import Permission

    from app.api.routes import parent_logins

    route = next(r for r in parent_logins.router.routes if r.path == "/api/erp/parent-logins" and "GET" in r.methods)
    dep = next(d.call for d in route.dependant.dependencies if d.call is parent_logins._manage)
    perms = next(c.cell_contents for c in dep.__closure__ if isinstance(c.cell_contents, tuple))
    assert perms == (Permission.ERP_MANAGE,)


# --- S6: pay and leave documents stay with the office ----------------------

@pytest.mark.parametrize("module", ["hr-salary-structure", "hr-salary-head", "pay-scales", "fin-expense"])
async def test_s6_teacher_cannot_read_pay_or_finance_records(module):
    from app.api.routes import records

    with pytest.raises(ForbiddenError):
        await records.list_records(module=module, principal=_p(Role.TEACHER), db=FakeDB([]))


def test_s6_accountant_reads_finance_not_salaries():
    from app.api.routes import records

    records._assert_may_read(_p(Role.ACCOUNTANT), "fin-expense")
    with pytest.raises(ForbiddenError):
        records._assert_may_read(_p(Role.ACCOUNTANT), "hr-salary-structure")


@pytest.mark.parametrize("key", ["payroll_rules", "leave_allotments"])
async def test_s6_teacher_cannot_read_hr_settings(key):
    from app.api.routes import setup

    with pytest.raises(ForbiddenError):
        await setup.get_setting(key=key, principal=_p(Role.TEACHER), db=FakeDB([]))


# --- S5: homework hand-ins are staff-only and scoped -----------------------

def _route_deps(router, path, method):
    route = next(r for r in router.routes if r.path == path and method in r.methods)
    return [d.call for d in route.dependant.dependencies]


def test_s5_submission_list_needs_submission_read():
    from app.api.routes import homework

    deps = _route_deps(homework.router, "/api/erp/homework/{task_id}/submissions", "GET")
    assert homework._staff_view in deps and homework._view not in deps


def test_s5_submission_routes_check_teacher_scope():
    import inspect

    from app.api.routes import homework

    for fn in (homework.list_submissions, homework.record_submission, homework.review_submission):
        assert "assert_section_in_scope" in inspect.getsource(fn), fn.__name__


# --- D6: a register update keeps the student's typed answer ----------------

def test_d6_record_without_content_keeps_the_answer():
    import inspect

    from app.api.routes import homework
    from app.schemas import HomeworkSubmissionRecord

    assert HomeworkSubmissionRecord(submitted=True, grade="A").content is None
    src = inspect.getsource(homework.record_submission)
    assert "if body.content is not None" in src


# --- D1: saving a datesheet edits papers in place --------------------------

def test_d1_rows_without_ids_match_saved_papers_by_subject():
    from types import SimpleNamespace as NS

    from app.api.routes.exam_papers import _match_papers
    from app.schemas import ExamPaperIn

    maths = NS(id="p-m", subject_id="s-m", subject_name="Maths")
    th = NS(id="p-t", subject_id="s-p", subject_name="Physics")
    pr = NS(id="p-p", subject_id="s-p", subject_name="Physics")
    body = [
        ExamPaperIn(subject_id="s-p", subject_name="Physics"),
        ExamPaperIn(subject_id="s-p", subject_name="Physics"),
        ExamPaperIn(subject_id="s-m", subject_name="Maths", room="Hall B"),
        ExamPaperIn(subject_id="s-e", subject_name="English"),
    ]
    pairs = _match_papers([maths, th, pr], body)
    assert [o.id if o else None for o, _ in pairs] == ["p-t", "p-p", "p-m", None]


def test_d1_id_wins_over_subject():
    from types import SimpleNamespace as NS

    from app.api.routes.exam_papers import _match_papers
    from app.schemas import ExamPaperIn

    a = NS(id="p-a", subject_id="s-1", subject_name="Maths")
    pairs = _match_papers([a], [ExamPaperIn(id="p-a", subject_id="s-2", subject_name="Applied Maths")])
    assert pairs[0][0] is a


def test_d1_save_never_deletes_every_paper():
    import inspect

    from app.api.routes import exam_papers

    src = inspect.getsource(exam_papers.save_papers)
    assert "for old in await _papers(db, exam.id):" not in src
    assert "already has marks entered" in src


# --- D2 / D3: editing an employee keeps payroll and documents --------------

def test_d2_profile_merge_is_deep():
    from types import SimpleNamespace as NS

    from app.api.routes.people import _apply_update
    from app.schemas import StaffUpdate

    row = NS(profile={
        "payroll": {"components": {"basic": 40000}, "statutory": {"pf": True}, "basicSalary": 40000},
        "documents": [{"name": "Degree.pdf"}],
    })
    _apply_update(row, StaffUpdate(profile={"payroll": {"enabled": True, "basicSalary": 42000}}))
    assert row.profile["payroll"] == {
        "components": {"basic": 40000}, "statutory": {"pf": True}, "basicSalary": 42000, "enabled": True,
    }
    assert row.profile["documents"] == [{"name": "Degree.pdf"}]


def test_d3_staff_record_and_summary_routes_exist_before_the_id_route():
    from app.api.routes import people

    paths = [(r.path, sorted(r.methods)) for r in people.router.routes]
    get_one = paths.index(("/api/erp/staff/{staff_id}", ["GET"]))
    assert paths.index(("/api/erp/staff/summary", ["GET"])) < get_one
    assert paths.index(("/api/erp/staff/me", ["GET"])) < get_one


# --- D4 / D5: website saves merge, they don't replace ----------------------

def test_d4_site_settings_merge_keeps_other_screens_keys():
    from app.api.routes.site import _merge_doc

    stored = {"flash_news": [{"text": "Admissions open"}], "hero_title": "Welcome", "phone": "1"}
    out = _merge_doc(stored, {"tagline": "Learn", "phone": "2", "hero_title": None})
    assert out == {"flash_news": [{"text": "Admissions open"}], "tagline": "Learn", "phone": "2"}


def test_d5_page_content_is_merged():
    import inspect

    from app.api.routes import site

    assert "_merge_doc(row.content, body.content)" in inspect.getsource(site.update_page)


# --- D8: a section with pupils or records is not deleted -------------------

def test_d8_section_delete_checks_what_it_holds():
    import inspect

    from app.api.routes import academics

    src = inspect.getsource(academics.delete_section)
    for table in ("students", "student_enrollments", "homework_tasks", "period_attendance"):
        assert f"FROM {table} WHERE section_id" in src


# --- D12: admission numbers come from one server-side series ---------------

def test_d12_admission_settings_series_seeds_the_engine_rule():
    from app.admission_numbers import rule_from_admission_settings

    rule = rule_from_admission_settings(
        {"prefix": "GVS", "separator": "/", "includeYear": True, "padding": "4", "nextNumber": "41"}
    )
    assert rule["prefix"] == "GVS" and rule["next_seq"] == 41 and rule["padding"] == 4
    # The old counter never reset; continuing it must not restart at 1 in January.
    assert rule["reset_rule"] == "never"
    assert rule_from_admission_settings({"fee": "1000"}) is None


def test_d12_blank_admission_no_is_issued_by_the_server():
    import inspect

    from app.api.routes import admissions, people
    from app.schemas import StudentCreate

    assert StudentCreate(first_name="A").admission_no is None
    assert "admission_numbers.next_admission_no" in inspect.getsource(people.create_student)
    assert "admission_numbers.next_admission_no" in inspect.getsource(admissions)


# --- D13: promoting a batch twice is refused -------------------------------

def test_d13_batch_advance_locks_and_checks_the_semester_seen():
    import inspect

    from app.api.routes import college

    src = inspect.getsource(college.advance_batch)
    assert "FOR UPDATE" in src
    assert "body.from_semester != b.current_semester" in src


# --- M7: approved loans are recovered through payroll ----------------------

def test_m7_payroll_deducts_loan_instalments_and_settles_loans():
    import inspect

    from app.api.routes import hr

    # run_payroll commits what generate_payslips does (Salary Revisions calls the latter in its own transaction).
    assert "await generate_payslips(db, principal, body)" in inspect.getsource(hr.run_payroll)
    run = inspect.getsource(hr.generate_payslips)
    # The slips are built by _build_slips (shared with the payroll preview, sheet round 9 BUG-103).
    assert "_build_slips(" in run and "_loan_emis(" in inspect.getsource(hr._build_slips) and "_settle_loans(" in run
    # Recovery is read from payslips of OTHER months, so a regenerated month
    # neither double-counts nor drops an instalment.
    assert "p.month <> :m" in inspect.getsource(hr._loan_emis)
    assert "_settle_loans(" in inspect.getsource(hr.delete_payslip)


# --- M12: a school's own site never shows the sample school's facts --------

def test_m12_only_design_copy_is_layered_under_a_real_school():
    from app.api.routes.site import _with_defaults

    facts = {"profile.address": "12 Ring Road\nPune", "profile.phone": "020 5550 1234"}
    own = _with_defaults("heritage", {}, "Green Valley School", facts)
    assert own["profile.name"] == "Green Valley School"
    assert own["profile.address"] == "12 Ring Road\nPune"
    for fictional in ("principal.name", "profile.affiliation", "block.stats", "notices.list", "profile.tagline"):
        assert fictional not in own, fictional
    sample = _with_defaults("heritage", {}, "Green Valley School", facts, sample=True)
    assert sample["principal.name"]  # the gallery still shows the full sample


# --- Sprint 3: teaching assignments ----------------------------------------

def test_teaching_routes_and_family_reads_exist():
    from app.api.routes import teaching

    paths = {(r.path, m) for r in teaching.router.routes for m in r.methods}
    assert ("/api/erp/teaching-assignments/grid", "GET") in paths
    assert ("/api/erp/teaching-assignments/cell", "PUT") in paths
    assert ("/api/erp/teaching-assignments/unmatched", "GET") in paths
    fam = {r.path for r in teaching.family_router.routes}
    assert "/api/erp/students/me/teachers" in fam
    assert "/api/erp/guardians/me/children/{child_id}/teachers" in fam


def test_teaching_writes_need_erp_manage():
    from app.api.routes import teaching

    for path, method in (("/api/erp/teaching-assignments/cell", "PUT"), ("/api/erp/teaching-assignments", "POST"),
                         ("/api/erp/teaching-assignments/{assignment_id}", "DELETE")):
        route = next(r for r in teaching.router.routes if r.path == path and method in r.methods)
        assert teaching._manage in [d.call for d in route.dependant.dependencies], path


# --- Exams: marks lock and who may mark ------------------------------------

def test_marks_writes_check_the_lock():
    import inspect

    from app.api.routes import exam_papers, exam_tools

    for fn in (exam_papers.save_marks, exam_papers.save_exam_attendance, exam_tools.import_marks):
        assert "assert_marks_open(exam)" in inspect.getsource(fn), fn.__name__


def test_locked_or_published_exam_refuses_marks():
    from types import SimpleNamespace as NS

    from skolar_common.exceptions import ConflictError

    from app.api.routes.exam_papers import assert_marks_open

    assert_marks_open(NS(name="UT1", marks_locked_at=None, result_status="not_published"))
    for exam in (NS(name="UT1", marks_locked_at="x", result_status="not_published"),
                 NS(name="UT1", marks_locked_at=None, result_status="published")):
        with pytest.raises(ConflictError):
            assert_marks_open(exam)


def test_publishing_locks_the_marks():
    from types import SimpleNamespace as NS

    from app.api.routes.exam_papers import stamp_published

    exam = NS(result_status="not_published", published_at=None, schedule_published_at=None, marks_locked_at=None)
    stamp_published(exam)
    assert exam.marks_locked_at == exam.published_at


def test_teachers_mark_only_their_subject_sections():
    import inspect

    from app.api.routes import exam_papers

    assert "marking_sections(" in inspect.getsource(exam_papers.save_marks)
    assert "marking_sections(" in inspect.getsource(exam_papers.paper_marks)


# --- Report cards: computed on the server, per term, on the school's scheme --

def test_report_card_is_computed_per_term_on_the_schools_scheme(monkeypatch):
    import asyncio
    import uuid as _uuid
    from types import SimpleNamespace as NS

    from app.api.routes import report_cards as rc

    sec_id, cls_id, math = _uuid.uuid4(), _uuid.uuid4(), _uuid.uuid4()
    a, b, c = (NS(id=_uuid.uuid4(), first_name=n, last_name="", roll_no=str(i), admission_no=f"A{i}")
               for i, n in enumerate(["Asha", "Bala", "Chitra"], 1))
    t1 = NS(id=_uuid.uuid4(), name="UT1", result_status="published", grading_scheme_id=None)
    t2 = NS(id=_uuid.uuid4(), name="Half Yearly", result_status="published", grading_scheme_id=None)
    held = NS(id=_uuid.uuid4(), name="UT2", result_status="draft", grading_scheme_id=None)
    p1 = NS(id=_uuid.uuid4(), subject_id=math, subject_name="Mathematics", max_marks=100, pass_marks=33, position=0)
    p2 = NS(id=_uuid.uuid4(), subject_id=math, subject_name="Mathematics", max_marks=50, pass_marks=17, position=0)
    mark = lambda p, s, m=None, absent=False: NS(paper_id=p.id, student_id=s.id, marks_obtained=m, is_absent=absent)  # noqa: E731
    marks = [mark(p1, a, 88), mark(p2, a, 45), mark(p1, b, 20), mark(p2, b, absent=True)]

    class _Res:
        def __init__(self, v):
            self.v = v

        def scalar_one_or_none(self):
            return self.v

        def scalars(self):
            return iter(self.v)

    answers = iter([NS(id=sec_id, class_id=cls_id, name="A"), NS(id=cls_id, name="Class 8", academic_year_id=None),
                    [a, b, c], marks])

    class DB:
        async def execute(self, stmt, params=None):
            return _Res(next(answers))

    async def term_exams(db, sec, term):
        return [t1, t2, held] if term == "Term 1" else []

    async def scheme(db, exams):
        return "CBSE 9-point", [{"grade": "A1", "min_pct": 91, "max_pct": 100},
                                {"grade": "A2", "min_pct": 81, "max_pct": 90.99},
                                {"grade": "E", "min_pct": 0, "max_pct": 80.99}]

    async def papers(db, exam_id):
        return {t1.id: [p1], t2.id: [p2]}.get(exam_id, [])

    async def teachers(db, section_id):
        return {"class_teacher": {"name": "L Rathore"},
                "subjects": [{"subject_id": str(math), "teachers": [{"name": "M Iyer", "role": "primary"}]}]}

    docs = {
        rc.NONSUBJECT_KEY: {"byGroup": {f"{sec_id}::Term 1": {str(a.id): {"Discipline": "A", "Work Education": "B"}}}},
        rc.REMARKS_KEY: {"byTerm": {f"{sec_id}::Term 1": {str(a.id): "Well done."},
                                    f"{sec_id}::Term 2": {str(b.id): "Not this term."}},
                         "byStudent": {str(b.id): "Old remark with no term."}},
        rc.SETTING_KEY: {},
    }

    async def doc(db, key=rc.SETTING_KEY):
        return docs[key]

    async def attendance(db, cls, ids):
        return {str(a.id): (18, 20)}

    monkeypatch.setattr(rc, "_term_exams", term_exams)
    monkeypatch.setattr(rc, "_scheme", scheme)
    monkeypatch.setattr(rc, "_papers", papers)
    monkeypatch.setattr(rc, "section_teachers", teachers)
    monkeypatch.setattr(rc, "_doc", doc)
    monkeypatch.setattr(rc, "_attendance", attendance)

    out = asyncio.run(rc.compute_section(DB(), str(sec_id), "Term 1"))
    assert out.exams == ["UT1", "Half Yearly"] and out.held_back == ["UT2"]
    assert out.scheme == "CBSE 9-point" and out.class_teacher == "L Rathore"
    ca, cb, cc = out.cards
    # Both released exams of the term add up per subject; graded on the scheme.
    m = ca.subjects[0]
    assert (m.obtained, m.max, m.pct, m.grade, m.passed, m.papers, m.teacher) == (133, 150, 88.67, "A2", True, 2, "M Iyer")
    assert ca.result == "Pass" and ca.rank == 1 and ca.class_size == 2
    # Co-scholastic areas in the entry screen's order; the term's own remark.
    assert [x.area for x in ca.co_scholastic] == ["Work Education", "Discipline"]
    assert ca.remark == "Well done." and ca.attendance_pct == 90.0
    # An absence scores nothing out of the paper's max; under the papers' combined pass marks fails.
    assert (cb.subjects[0].obtained, cb.subjects[0].max, cb.result, cb.rank) == (20, 150, "Fail", 2)
    # A remark for another term, or one saved before terms, is not this card's.
    assert cb.remark is None
    # Nothing marked: no figures, no rank — not a zero.
    assert cc.subjects == [] and cc.percentage is None and cc.result == "" and cc.rank is None


def test_report_card_family_reads_wait_for_the_release():
    import inspect

    from app.api.routes import report_cards as rc

    src = inspect.getsource(rc._released_card)
    assert "_published(" in src and "hasn't released" in src
    paths = {r.path for r in rc.router.routes}
    assert {"/api/erp/report-cards/section/{section_id}", "/api/erp/report-cards/mine/card",
            "/api/erp/report-cards/child/{child_id}/card"} <= paths


# --- College: published results lock marks; standing on published results only --

def test_college_published_results_lock_their_marks(monkeypatch):
    import asyncio

    from skolar_common.exceptions import ConflictError

    from app.api.routes import college_academics as ca

    reg, comp = "aaaaaaaa-0000-0000-0000-000000000001", "cccccccc-0000-0000-0000-000000000001"

    class _R:
        def __init__(self, rows=None, scalars=None):
            self._rows, self._scalars = rows or [], scalars or []

        def all(self):
            return self._rows

        def scalars(self):
            return iter(self._scalars)

    class Row:
        id, b = reg, "batch-1"

    class DB:
        def __init__(self):
            self.writes = []

        async def execute(self, stmt, params=None):
            sql = str(stmt)
            if "FROM college_registrations" in sql:
                return _R(rows=[Row()])
            if "FROM college_results" in sql:
                return _R(scalars=[reg])  # this registration's result is published
            self.writes.append(sql)
            return _R()

    async def comps(db, ids):
        return {"course": [{"id": comp, "name": "End sem", "max_marks": 100}]}

    async def scope(*a, **k):
        return None

    monkeypatch.setattr(ca, "_components", comps)
    monkeypatch.setattr(ca, "batches_in_scope", scope)
    db = DB()
    body = ca.MarksIn(entries=[ca.MarkIn(registration_id=reg, component_id=comp, marks=40)])
    with pytest.raises(ConflictError):
        asyncio.run(ca.save_marks("course", body, Principal(user_id="u-1", school_id=SCHOOL, role=Role.PRINCIPAL), db))
    assert db.writes == []


def test_college_standing_counts_published_results_and_detain_waits_for_them():
    import inspect

    from app.api.routes import college_progression as cp

    assert "published_only=True" in inspect.getsource(cp._standing)
    src = inspect.getsource(cp.apply_progression)
    assert "_unpublished(" in src and "Publish them first" in src
    assert "unpublished" in inspect.getsource(cp.batch_progression)


# --- M10: student edits reach the enrollment -------------------------------

def test_m10_student_edits_and_deactivation_sync_the_enrollment():
    import inspect

    from app.api.routes import enrollments as en
    from app.api.routes import people

    assert "sync_enrollment(" in inspect.getsource(people.update_student)
    assert "_deactivate_student(" in inspect.getsource(people.delete_student)
    assert "sync_enrollment(" in inspect.getsource(people._deactivate_student)
    # Bulk delete deactivates exactly as one delete does.
    assert "_deactivate_student(" in inspect.getsource(people.bulk_delete_students)
    assert en._ENROLLMENT_STATUS_FOR == {"active": "active", "inactive": "withdrawn",
                                         "graduated": "completed", "transferred": "transferred"}
    assert set(en._ENROLLMENT_STATUS_FOR.values()) <= set(en.ENROLLMENT_STATUSES)


# --- M9: admissions enrol into the application's session --------------------

def test_m9_admission_uses_the_applications_session():
    import inspect

    from app.api.routes import admissions as ad
    from app.schemas import AdmissionCreate, PublicEnquiryCreate

    # No year written into the code: blank means the school's current session.
    assert AdmissionCreate(applicant_name="A").academic_year == ""
    assert PublicEnquiryCreate(school_slug="gv", applicant_name="Ab").academic_year == ""
    src = inspect.getsource(ad.enroll_admission)
    assert "_session_named(" in src and "SchoolClass.academic_year_id == year_id" in src
    assert "open_enrollment(db, student, principal=principal, academic_year_id=year_id)" in src


# --- M4: transport is billed once, at seat assignment, at the stop's price ---

def test_m4_transport_billed_once_at_the_stops_price(monkeypatch):
    import asyncio
    import uuid as _uuid
    from types import SimpleNamespace as NS

    from app.api.routes import transport as tr

    route = NS(id=_uuid.uuid4(), name="Route 1", fare=1500)
    rec = lambda **d: NS(data=d)  # noqa: E731
    rows = [
        rec(routeId=str(route.id), stoppage="Civil Lines", amount=900, session="2025-26", feeType="Bus Fee"),
        rec(routeId=str(route.id), stoppage="Civil Lines", amount=700, session="", feeType="Bus Fee"),
        rec(routeId=str(route.id), stoppage="Station Road", amount=800, session="2025-26", enabled=False),
        rec(routeId=str(route.id), stoppage="Old Town", amount=600, session="2024-25"),
    ]

    class _R:
        def __init__(self, v):
            self.v = v

        def scalar(self):
            return self.v

        def scalars(self):
            return iter(self.v)

    class DB:
        async def execute(self, stmt, params=None):
            return _R("2025-26") if "academic_years" in str(stmt) else _R(rows)

    run = lambda stop: asyncio.run(tr._stop_fee(DB(), route, stop))  # noqa: E731
    assert run("civil lines") == (900, "Bus Fee")   # this session's row wins
    assert run("Station Road") is None              # disabled
    assert run("Old Town") is None                  # another session
    assert run(None) is None
    src = __import__("inspect").getsource(tr._raise_transport_fee)
    assert "LIKE :p" in src  # any open transport invoice for the route counts


# --- EXM-104: "Include exams" narrows a card to the kinds the office asked for

def _report_card_env(monkeypatch, exams):
    """The same stubs as the test above, for one student and one subject."""
    import uuid as _uuid
    from types import SimpleNamespace as NS

    from app.api.routes import report_cards as rc

    sec_id, cls_id, math = _uuid.uuid4(), _uuid.uuid4(), _uuid.uuid4()
    pupil = NS(id=_uuid.uuid4(), first_name="Asha", last_name="", roll_no="1", admission_no="A1")
    papers_by_exam = {
        e.id: [NS(id=_uuid.uuid4(), subject_id=math, subject_name="Mathematics",
                  max_marks=100, pass_marks=33, position=0)]
        for e in exams
    }
    marks = [NS(paper_id=p.id, student_id=pupil.id, marks_obtained=80, is_absent=False)
             for ps in papers_by_exam.values() for p in ps]

    class _Res:
        def __init__(self, v):
            self.v = v

        def scalar_one_or_none(self):
            return self.v

        def scalars(self):
            return iter(self.v)

    answers = iter([NS(id=sec_id, class_id=cls_id, name="A"),
                    NS(id=cls_id, name="Class 8", academic_year_id=None),
                    [pupil], marks])

    class DB:
        async def execute(self, stmt, params=None):
            return _Res(next(answers))

    async def term_exams(db, sec, term):
        return list(exams) if term == "Term 1" else []

    async def scheme(db, ex):
        return "CBSE", [{"grade": "A", "min_pct": 0, "max_pct": 100}]

    async def papers(db, exam_id):
        return papers_by_exam.get(exam_id, [])

    async def teachers(db, section_id):
        return {"class_teacher": None, "subjects": []}

    async def doc(db, key=rc.SETTING_KEY):
        return {}

    async def attendance(db, cls, ids):
        return {}

    monkeypatch.setattr(rc, "_term_exams", term_exams)
    monkeypatch.setattr(rc, "_scheme", scheme)
    monkeypatch.setattr(rc, "_papers", papers)
    monkeypatch.setattr(rc, "section_teachers", teachers)
    monkeypatch.setattr(rc, "_doc", doc)
    monkeypatch.setattr(rc, "_attendance", attendance)
    return rc, DB(), str(sec_id)


def test_exm_104_include_exams_leaves_out_the_kinds_not_asked_for(monkeypatch):
    """The Report Cards page had no exam-type filter at all, so a card always
    carried every released exam of the term. Choosing "Final" must drop a unit
    test, and choosing "Unit tests" must keep it."""
    import asyncio
    import uuid as _uuid
    from types import SimpleNamespace as NS

    unit = NS(id=_uuid.uuid4(), name="QA Unit Test 1", result_status="published",
              grading_scheme_id=None, exam_type="unit_test")

    rc, db, sec = _report_card_env(monkeypatch, [unit])
    out = asyncio.run(rc.compute_section(db, sec, "Term 1", {"final"}))
    assert out.exams == [], "a unit test is not a Final"
    assert out.held_back == [], "it was left out, not held back"
    assert out.cards[0].subjects == [], "nothing counted, so the card has no results"

    rc, db, sec = _report_card_env(monkeypatch, [unit])
    out = asyncio.run(rc.compute_section(db, sec, "Term 1", {"unit_test"}))
    assert out.exams == ["QA Unit Test 1"]
    assert out.cards[0].subjects[0].obtained == 80


def test_exm_104_no_filter_still_means_every_kind(monkeypatch):
    """The family's own copy passes nothing, and must keep every released exam."""
    import asyncio
    import uuid as _uuid
    from types import SimpleNamespace as NS

    unit = NS(id=_uuid.uuid4(), name="QA Unit Test 1", result_status="published",
              grading_scheme_id=None, exam_type="unit_test")
    final = NS(id=_uuid.uuid4(), name="QA Final", result_status="published",
               grading_scheme_id=None, exam_type="final")

    rc, db, sec = _report_card_env(monkeypatch, [unit, final])
    out = asyncio.run(rc.compute_section(db, sec, "Term 1"))
    assert out.exams == ["QA Unit Test 1", "QA Final"]


def test_exm_104_the_endpoint_parses_the_comma_separated_list():
    """`exam_types=final,unit_test` is what the page sends."""
    import inspect

    from app.api.routes import report_cards as rc

    src = inspect.getsource(rc.section_cards)
    assert "exam_types: str | None = None" in src
    assert 'exam_types.split(",")' in src
    # Empty or absent must stay None, i.e. every kind, not "no kinds".
    assert "if exam_types else None" in src
