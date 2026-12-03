"""STU-141: the student ID card prints the contact number the profile shows, and an
emergency contact nobody filled in reads "Not on file" instead of dashes."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
ROSTER = (ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "students" / "page.tsx").read_text(encoding="utf-8")
CARD = (ERP / "packages" / "shared-ui" / "src" / "id-card.tsx").read_text(encoding="utf-8")


def test_phone_follows_the_profile_contact_number() -> None:
    assert 'phone: s.guardian_phone || (p.contact as string) || (p.phone as string) || "—",' in ROSTER


def test_an_unknown_emergency_contact_is_not_dashes() -> None:
    assert "({data.emergency.relation}) · {data.emergency.phone}" not in CARD
    assert ': "Not on file"}' in CARD
    assert 'return t !== "" && t !== "\\u2014";' in CARD
