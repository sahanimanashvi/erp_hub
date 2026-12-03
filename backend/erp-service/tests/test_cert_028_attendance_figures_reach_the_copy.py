"""CERT-028 — an Attendance Certificate's stored copy carries its figures.

The office issued one for 180 of 200 working days, 90%, and the on-screen
preview showed all three. The stored copy — the thing the school prints and
hands over — read:

    attended school on  of  working days in the session 2026-2027,
    an attendance of %

Nothing resolved `attendance.present`, `attendance.total` or
`attendance.percentage` for a certificate. The default template's body
(doc_defaults.py "attendance") prints all three, and `certificate_data` — the
one place that supplies what the resolver cannot know — only ever returned the
register number, the kind, the class and who approved it. The figures the clerk
typed were never sent anywhere.

They are the clerk's figures by design: this certificate states an agreed count
for a stated period, so nothing is read off the attendance register.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

_HERE = Path(__file__).resolve()
sys.path.insert(0, str(_HERE.parents[1]))
sys.path.insert(0, str(_HERE.parents[3] / "libs" / "py-common"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from types import SimpleNamespace  # noqa: E402

from app.api.routes.certificates import _attendance_data, certificate_data  # noqa: E402
from app.doc_defaults import _BODY  # noqa: E402
from app.schemas import CertificateAttendance  # noqa: E402


def _cert(cert_type: str = "attendance"):
    return SimpleNamespace(
        certificate_no="CERT-2026-00030",
        cert_type=cert_type,
        class_section="Class 5 - A",
    )


def test_the_typed_figures_reach_the_template() -> None:
    data = certificate_data(
        _cert(),
        issued_by="Principal",
        attendance=CertificateAttendance(present=180, total=200, percentage="90"),
    )
    assert data["attendance"] == {"present": "180", "total": "200", "percentage": "90"}


def test_the_body_of_the_default_template_asks_for_exactly_those_three() -> None:
    """If the template's variables are renamed, this pairing has to move with them."""
    body = _BODY["attendance"]
    for variable in ("{{attendance.present}}", "{{attendance.total}}", "{{attendance.percentage}}"):
        assert variable in body, f"the attendance body no longer prints {variable}"


def test_a_typed_percent_sign_is_not_printed_twice() -> None:
    """The template supplies the % itself, so "90%" must not become "90%%"."""
    figures = _attendance_data(CertificateAttendance(present=180, total=200, percentage="90%"))
    assert figures["percentage"] == "90"
    assert "{{attendance.percentage}}%" in _BODY["attendance"]


def test_a_blank_percentage_is_worked_out_from_the_counts() -> None:
    figures = _attendance_data(CertificateAttendance(present=186, total=196, percentage=None))
    assert figures["percentage"] == "94.90"


def test_a_percentage_that_was_typed_is_left_exactly_as_typed() -> None:
    """The clerk's figure is the certified one, even when it disagrees."""
    figures = _attendance_data(CertificateAttendance(present=180, total=200, percentage="88.5"))
    assert figures["percentage"] == "88.5"


def test_nothing_is_invented_when_the_office_left_the_fields_empty() -> None:
    assert _attendance_data(None) == {}
    assert "attendance" not in certificate_data(_cert(), issued_by="Principal")
    # A count on its own does not conjure a percentage.
    assert _attendance_data(CertificateAttendance(present=None, total=200)) == {
        "present": "", "total": "200", "percentage": "",
    }


def test_no_working_days_does_not_divide_by_zero() -> None:
    assert _attendance_data(CertificateAttendance(present=0, total=0))["percentage"] == ""


def test_the_rest_of_a_certificate_s_data_is_untouched() -> None:
    data = certificate_data(_cert("character"), issued_by="Principal")
    assert data["certificate"]["number"] == "CERT-2026-00030"
    assert data["certificate"]["class_section"] == "Class 5 - A"
    assert data["transfer"] == {"conduct": "Good"}
    assert data["document"] == {"issued_by": "Principal"}
