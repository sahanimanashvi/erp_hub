from skolar_common.rbac import Permission, Principal, Role


def test_superadmin_has_everything():
    p = Principal(user_id="u", school_id=None, role=Role.SUPERADMIN)
    assert p.has(Permission.SCHOOL_WRITE)
    assert p.has(Permission.MEMBERSHIP_MANAGE)


def test_principal_grants_from_role_defaults():
    # The Principal is the top school-scoped authority (absorbed the former "admin").
    p = Principal(user_id="u", school_id="s", role=Role.PRINCIPAL)
    assert p.has(Permission.SCHOOL_WRITE)
    assert p.has(Permission.USER_WRITE)
    assert p.has(Permission.MEMBERSHIP_MANAGE)


def test_student_has_no_management_perms():
    p = Principal(user_id="u", school_id="s", role=Role.STUDENT)
    assert not p.has(Permission.SCHOOL_WRITE)
    assert not p.has(Permission.MEMBERSHIP_MANAGE)


def test_principal_has_full_erp():
    p = Principal(user_id="u", school_id="s", role=Role.PRINCIPAL)
    assert p.has(Permission.ERP_MANAGE)
    assert p.has(Permission.STUDENT_WRITE)
    assert p.has(Permission.STAFF_WRITE)
    assert p.has(Permission.TIMETABLE_WRITE)


def test_teacher_erp_is_readonly():
    p = Principal(user_id="u", school_id="s", role=Role.TEACHER)
    assert p.has(Permission.ERP_READ)
    assert p.has(Permission.STUDENT_READ)
    assert not p.has(Permission.STUDENT_WRITE)
    assert not p.has(Permission.ERP_MANAGE)
    assert not p.has(Permission.TIMETABLE_WRITE)


def test_teacher_lms_can_author_and_grade_not_submit():
    p = Principal(user_id="u", school_id="s", role=Role.TEACHER)
    assert p.has(Permission.LMS_MANAGE)
    assert p.has(Permission.GRADE_WRITE)
    assert p.has(Permission.SUBMISSION_READ)
    assert not p.has(Permission.SUBMISSION_WRITE)  # teachers don't submit


def test_student_lms_can_read_and_submit_only():
    p = Principal(user_id="u", school_id="s", role=Role.STUDENT)
    assert p.has(Permission.LMS_READ)
    assert p.has(Permission.SUBMISSION_WRITE)
    assert not p.has(Permission.LMS_MANAGE)
    assert not p.has(Permission.GRADE_WRITE)


def test_parent_lms_readonly():
    p = Principal(user_id="u", school_id="s", role=Role.PARENT)
    assert p.has(Permission.LMS_READ)
    assert not p.has(Permission.SUBMISSION_WRITE)


def test_student_can_use_tutor_but_not_manage_or_report():
    p = Principal(user_id="u", school_id="s", role=Role.STUDENT)
    assert p.has(Permission.AI_TUTOR)
    assert not p.has(Permission.AI_MANAGE)
    assert not p.has(Permission.AI_REPORTS)


def test_teacher_has_full_ai_engine():
    p = Principal(user_id="u", school_id="s", role=Role.TEACHER)
    assert p.has(Permission.AI_TUTOR)
    assert p.has(Permission.AI_MANAGE)
    assert p.has(Permission.AI_REPORTS)


def test_parent_can_ask_tutor_only():
    p = Principal(user_id="u", school_id="s", role=Role.PARENT)
    assert p.has(Permission.AI_TUTOR)
    assert not p.has(Permission.AI_REPORTS)


def test_home_tutor_manages_listing_not_booking():
    p = Principal(user_id="u", school_id="s", role=Role.TUTOR)
    assert p.has(Permission.TUTOR_PROFILE)
    assert p.has(Permission.TUTOR_BROWSE)
    assert not p.has(Permission.TUTOR_BOOK)     # tutors don't book, they receive
    assert not p.has(Permission.LMS_READ)


def test_student_can_browse_and_book_tutors():
    p = Principal(user_id="u", school_id="s", role=Role.STUDENT)
    assert p.has(Permission.TUTOR_BROWSE)
    assert p.has(Permission.TUTOR_BOOK)
    assert not p.has(Permission.TUTOR_PROFILE)  # students don't list themselves
    assert not p.has(Permission.TUTOR_MANAGE)


def test_principal_oversees_marketplace():
    p = Principal(user_id="u", school_id="s", role=Role.PRINCIPAL)
    assert p.has(Permission.TUTOR_MANAGE)
    assert p.has(Permission.TUTOR_BROWSE)


def test_everyone_can_read_and_message():
    for role in (Role.PRINCIPAL, Role.TEACHER, Role.STUDENT, Role.PARENT, Role.TUTOR, Role.STAFF):
        p = Principal(user_id="u", school_id="s", role=role)
        assert p.has(Permission.COMM_READ), role
        assert p.has(Permission.COMM_MESSAGE), role


def test_only_staff_can_announce():
    for role in (Role.PRINCIPAL, Role.TEACHER):
        assert Principal(user_id="u", school_id="s", role=role).has(Permission.COMM_ANNOUNCE)
    for role in (Role.STUDENT, Role.PARENT, Role.TUTOR, Role.STAFF):
        assert not Principal(user_id="u", school_id="s", role=role).has(Permission.COMM_ANNOUNCE)


def test_principal_manages_billing():
    p = Principal(user_id="u", school_id="s", role=Role.PRINCIPAL)
    assert p.has(Permission.FEE_MANAGE)
    assert p.has(Permission.FEE_READ)
    assert p.has(Permission.FEE_PAY)


def test_student_pays_but_cannot_manage_fees():
    p = Principal(user_id="u", school_id="s", role=Role.STUDENT)
    assert p.has(Permission.FEE_READ)
    assert p.has(Permission.FEE_PAY)
    assert not p.has(Permission.FEE_MANAGE)


def test_teacher_has_no_fee_perms():
    p = Principal(user_id="u", school_id="s", role=Role.TEACHER)
    assert not p.has(Permission.FEE_READ)
    assert not p.has(Permission.FEE_MANAGE)


def test_principal_manages_and_pays_fees():
    # As the school head, the Principal both manages billing and can record payments.
    p = Principal(user_id="u", school_id="s", role=Role.PRINCIPAL)
    assert p.has(Permission.FEE_MANAGE)
    assert p.has(Permission.FEE_PAY)


def test_analytics_is_leadership_only():
    assert Principal(user_id="u", school_id="s", role=Role.PRINCIPAL).has(Permission.ANALYTICS_VIEW)
    for role in (Role.TEACHER, Role.STUDENT, Role.PARENT, Role.TUTOR, Role.STAFF, Role.HR, Role.ACCOUNTANT):
        assert not Principal(user_id="u", school_id="s", role=role).has(Permission.ANALYTICS_VIEW)


def test_accountant_runs_finance_not_academics():
    p = Principal(user_id="u", school_id="s", role=Role.ACCOUNTANT)
    assert p.has(Permission.FEE_MANAGE)
    assert p.has(Permission.STUDENT_READ)      # to bill them
    assert not p.has(Permission.STUDENT_WRITE)
    assert not p.has(Permission.ERP_MANAGE)


def test_hr_manages_staff_not_finance():
    p = Principal(user_id="u", school_id="s", role=Role.HR)
    assert p.has(Permission.STAFF_READ)
    assert p.has(Permission.STAFF_WRITE)
    assert not p.has(Permission.FEE_MANAGE)
    assert not p.has(Permission.STUDENT_WRITE)


def test_staff_is_read_mostly():
    # General staff: read academics + comms, but no writes or management anywhere.
    p = Principal(user_id="u", school_id="s", role=Role.STAFF)
    assert p.has(Permission.ERP_READ)
    assert p.has(Permission.LMS_READ)
    assert p.has(Permission.COMM_READ)
    assert not p.has(Permission.STUDENT_WRITE)
    assert not p.has(Permission.STAFF_WRITE)
    assert not p.has(Permission.FEE_MANAGE)
    assert not p.has(Permission.MEMBERSHIP_MANAGE)


def test_no_legacy_admin_role():
    # The school-level "admin" role was folded into Principal; it must not exist.
    assert not hasattr(Role, "ADMIN")
    assert "admin" not in {r.value for r in Role}


def test_principal_holds_exam_and_attendance_write_guards():
    # The guards on PUT /exams/{id}/papers + POST /exams (LMS_MANAGE, read with
    # LMS_READ) and POST /attendance/bulk (GRADE_WRITE, read with STUDENT_READ).
    # QA saw "Insufficient permissions" on all three as the principal: the role
    # holds them; the token that failed carried no role at all (below).
    p = Principal(user_id="u", school_id="s", role=Role.PRINCIPAL)
    for perm in (Permission.LMS_READ, Permission.LMS_MANAGE,
                 Permission.GRADE_WRITE, Permission.STUDENT_READ):
        assert p.has(perm), perm


def test_identity_token_without_school_role_holds_nothing():
    # What the principal portal used to install when a renewal re-scoped the
    # wrong person's identity: valid signature, no school, no role.
    p = Principal(user_id="u", school_id=None, role=None)
    assert not p.has(Permission.LMS_MANAGE)
    assert not p.has(Permission.GRADE_WRITE)
