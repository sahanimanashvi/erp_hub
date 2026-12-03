"""erp-service entrypoint.

Module 6: ERP core — academic years, classes, sections, subjects, staff,
students, guardians, and timetable. All tenant-scoped via RLS.
"""

from skolar_common.app_factory import create_app
from skolar_common.database import create_engine, create_session_factory
from skolar_common.health import build_health_router
from skolar_common.redis import create_redis

from app.api import deps
from app.api.routes import (
    apaar,
    academics,
    admission_analytics,
    admission_payments,
    admissions,
    attendance,
    audit,
    certificates,
    completeness,
    content_context,
    course_materials,
    custom_fields,
    diary,
    documents,
    enrollments,
    exam_papers,
    exam_tools,
    exams,
    files,
    homework,
    hostel,
    hr,
    budget,
    college,
    college_academics,
    college_attendance,
    college_teaching,
    college_progression,
    college_examiners,
    college_placement,
    college_grievances,
    college_alumni,
    college_obe,
    college_naac,
    college_aishe,
    ledger,
    library,
    loans,
    migration,
    numbering,
    live_classes,
    online_classes,
    online_exams,
    payroll_files,
    parent_logins,
    people,
    period_attendance,
    pincode,
    ptm,
    holidays,
    newsletters,
    records,
    salary_revisions,
    staff_moves,
    report_cards,
    search,
    setup,
    site,
    student_leave,
    student_logins,
    student_ratings,
    student_files,
    student_records,
    teaching,
    timetable,
    transport,
    transport_requests,
    transport_driver,
    udise,
)
from app import class_reminders  # noqa: F401 — started by server.py (see its _startup)
from app.settings import get_settings

settings = get_settings()

engine = create_engine(settings.database_url)
session_factory = create_session_factory(engine)
redis_client = create_redis(settings.redis_url)

deps.configure(session_factory=session_factory)


async def _shutdown() -> None:
    await engine.dispose()
    await redis_client.aclose()


app = create_app(settings=settings, version="0.6.0", on_shutdown=_shutdown,
                 redis=redis_client)
app.include_router(
    build_health_router(service_name=settings.service_name, version="0.6.0",
                        engine=engine, redis_client=redis_client)
)
app.include_router(academics.router)
app.include_router(admissions.router)
app.include_router(audit.router)
app.include_router(attendance.router)
app.include_router(certificates.router)
app.include_router(completeness.router)
app.include_router(content_context.router)
app.include_router(course_materials.router)
app.include_router(custom_fields.router)
app.include_router(documents.router)
app.include_router(enrollments.router)
app.include_router(exam_tools.router)  # before exams: /merit-list and /analysis are not exam ids
app.include_router(exams.router)
app.include_router(files.router)
app.include_router(student_leave.router)
app.include_router(transport_requests.router)  # before transport: /requests is not a route id
app.include_router(student_ratings.router)
app.include_router(exam_papers.router)
app.include_router(exam_papers.scheme_router)
app.include_router(homework.router)
app.include_router(hostel.router)
app.include_router(hr.router)
app.include_router(payroll_files.router)
app.include_router(salary_revisions.router)
app.include_router(staff_moves.router)
app.include_router(admission_analytics.router)
app.include_router(admission_payments.router)
app.include_router(ledger.router)
app.include_router(budget.router)
app.include_router(college.router)
app.include_router(college_academics.router)
app.include_router(college_attendance.router)
app.include_router(college_teaching.router)
app.include_router(college_progression.router)
app.include_router(college_examiners.router)
app.include_router(college_placement.router)
app.include_router(college_grievances.router)
app.include_router(college_alumni.router)
app.include_router(college_obe.router)
app.include_router(college_naac.router)
app.include_router(college_aishe.router)
app.include_router(apaar.router)
app.include_router(library.router)
app.include_router(loans.router)
app.include_router(online_classes.router)
app.include_router(live_classes.router)
app.include_router(online_exams.router)
app.include_router(parent_logins.router)
app.include_router(student_logins.router)
app.include_router(period_attendance.router)
app.include_router(student_files.router)  # before people: /students/fee-dues is not a student id
app.include_router(people.router)
app.include_router(teaching.router)
app.include_router(teaching.family_router)
app.include_router(holidays.router)
app.include_router(newsletters.router)
app.include_router(records.router)
app.include_router(diary.router)
app.include_router(report_cards.router)
app.include_router(search.router)
app.include_router(ptm.router)
app.include_router(student_records.router)
app.include_router(pincode.router)
app.include_router(timetable.router)
app.include_router(migration.router)
app.include_router(numbering.router)
app.include_router(setup.router)
app.include_router(site.router)
app.include_router(transport.router)
app.include_router(transport_driver.router)
app.include_router(udise.router)


@app.get("/", tags=["meta"])
async def root() -> dict:
    return {"service": settings.service_name, "status": "running", "docs": "/docs"}
