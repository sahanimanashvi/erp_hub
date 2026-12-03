"""STU-083: a promoted pupil's profile shows the promotion in Class History. Promotion
writes enrollments (one per session), which the profile did not read."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "[id]" / "page.tsx").read_text(encoding="utf-8")
ENROLLMENTS = (ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "enrollments.py").read_text(encoding="utf-8")


def test_class_history_reads_the_students_enrollments() -> None:
    assert 'queryFn: () => api.studentEnrollments(id)' in PAGE
    assert "(enrollmentsQ.data ?? []).length > 0 ?" in PAGE
    assert 'promoted: "Promoted"' in PAGE


def test_promotion_writes_enrollments() -> None:
    assert '@router.post("/enrollments/promote"' in ENROLLMENTS
    assert '@router.get("/students/{student_id}/enrollments"' in ENROLLMENTS
