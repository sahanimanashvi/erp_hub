"""The tenant directory says which ERP modules each school's plan gives it.

The Module Adoption report used to print a constant table of adoption
percentages because nothing it could read carried ``schools.modules``.
"""

from __future__ import annotations

from types import SimpleNamespace

from app.api.routes.schools import _out


def _school(**kw):
    base = {"id": "5b1c2f7e-0000-4000-8000-000000000001", "name": "A", "slug": "a", "status": "active",
            "plan": "basic", "phone": None, "city": None, "address": None, "institution_type": "school"}
    return SimpleNamespace(**{**base, **kw})


def test_modules_are_listed_as_stored():
    assert _out(_school(modules=["library", "fees"])).modules == ["library", "fees"]
    assert _out(_school(modules=[])).modules == []


def test_null_stays_null_meaning_every_module():
    assert _out(_school(modules=None)).modules is None
    assert _out(_school()).modules is None
