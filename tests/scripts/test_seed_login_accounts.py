"""Security regression: the demo login seed never opens or creates a platform admin.

deploy.sh runs scripts/seed/seed_login_accounts.py on every production deploy.
It used to upsert superadmin@skolarbot.com with the published demo password and
copy ``is_superadmin`` onto whichever login held that address, so each deploy
reset production's platform admin to a known password, and anyone who had
registered that address first was made a platform admin.

    PYTHONPATH=libs/py-common .venv/Scripts/python -m pytest tests/scripts
"""

from __future__ import annotations

import importlib.util
import uuid
from pathlib import Path

import pytest
from skolar_common.security import verify_password

_PATH = Path(__file__).resolve().parents[2] / "scripts" / "seed" / "seed_login_accounts.py"
_spec = importlib.util.spec_from_file_location("seed_login_accounts", _PATH)
seed = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(seed)

SCHOOL = uuid.uuid4()
OTHER = uuid.uuid4()


class _Cur:
    """Just enough of a psycopg cursor: users and memberships in memory."""

    def __init__(self, users=None, memberships=None) -> None:
        self.users = users or {}            # email -> dict(id, is_superadmin, hashed_password, ...)
        self.memberships = memberships or []  # (user_id, school_id)
        self._row = None
        self.writes: list[str] = []

    def execute(self, sql, args=()):
        q = " ".join(sql.split())
        if q.startswith("SELECT id, is_superadmin FROM users"):
            u = self.users.get(args[0])
            self._row = (u["id"], u["is_superadmin"]) if u else None
        elif q.startswith("INSERT INTO users"):
            self.writes.append(q)
            cols = [c.strip() for c in q.split("(", 1)[1].split(")", 1)[0].split(",")]
            row = dict(zip(cols, [args[0], args[1], args[2], True, True, args[3], "local"]
                           + list(args[4:]), strict=False))
            row["id"] = uuid.uuid4()
            row["is_superadmin"] = args[3]
            if "managed_by_school_id" in cols:
                row["managed_by_school_id"] = args[4]
            self.users[args[0]] = row
            self._row = (row["id"],)
        elif q.startswith("SELECT count(*) FROM memberships"):
            uid, school = args
            self._row = (sum(1 for u, s in self.memberships if u == uid and s != school),)
        elif q.startswith("UPDATE users SET hashed_password"):
            self.writes.append(q)
            for u in self.users.values():
                if u["id"] == args[1]:
                    u["hashed_password"] = args[0]
            self._row = None
        else:
            raise AssertionError(q)

    def fetchone(self):
        return self._row


def _ensure(cur, email, *, is_super, production=False, password="skolar123"):
    return seed._ensure_login(cur, email=email, password=password, full_name="X",
                              is_super=is_super, school_id=SCHOOL, production=production,
                              owner_col=True)


def test_an_existing_platform_admin_is_left_exactly_as_it_is() -> None:
    admin = {"id": uuid.uuid4(), "is_superadmin": True, "hashed_password": "OWNER-CHOSEN"}
    cur = _Cur(users={"superadmin@skolarbot.com": admin})
    uid, note = _ensure(cur, "superadmin@skolarbot.com", is_super=True)
    assert uid == admin["id"] and "left as it is" in note
    assert admin["hashed_password"] == "OWNER-CHOSEN"
    assert cur.writes == []


def test_a_login_registered_at_the_admin_address_is_never_promoted() -> None:
    squatter = {"id": uuid.uuid4(), "is_superadmin": False, "hashed_password": "SQUATTER"}
    cur = _Cur(users={"superadmin@skolarbot.com": squatter})
    uid, note = _ensure(cur, "superadmin@skolarbot.com", is_super=True)
    assert uid is None and "not promoted" in note
    assert squatter["is_superadmin"] is False
    assert cur.writes == []


def test_production_creates_no_platform_admin_with_a_known_password(monkeypatch) -> None:
    monkeypatch.delenv("SEED_SUPERADMIN_PASSWORD", raising=False)
    cur = _Cur()
    uid, note = _ensure(cur, "superadmin@skolarbot.com", is_super=True, production=True)
    assert uid is None and "SEED_SUPERADMIN_PASSWORD" in note
    assert cur.users == {}


def test_production_creates_the_admin_only_from_a_strong_supplied_password(monkeypatch) -> None:
    monkeypatch.setenv("SEED_SUPERADMIN_PASSWORD", "short")
    assert _ensure(_Cur(), "superadmin@skolarbot.com", is_super=True, production=True)[0] is None
    monkeypatch.setenv("SEED_SUPERADMIN_PASSWORD", "a-long-operator-chosen-secret")
    cur = _Cur()
    uid, note = _ensure(cur, "superadmin@skolarbot.com", is_super=True, production=True)
    assert uid is not None and note == "created"
    made = cur.users["superadmin@skolarbot.com"]
    assert verify_password("a-long-operator-chosen-secret", made["hashed_password"])
    assert not verify_password("skolar123", made["hashed_password"])
    assert made["managed_by_school_id"] is None


def test_a_demo_login_is_restored_only_while_the_demo_school_alone_uses_it() -> None:
    mine = {"id": uuid.uuid4(), "is_superadmin": False, "hashed_password": "CHANGED-BY-VISITOR"}
    shared = {"id": uuid.uuid4(), "is_superadmin": False, "hashed_password": "REAL-PERSON"}
    cur = _Cur(users={"principal@greenvalley.edu": mine, "teacher@demo.skolarbot.com": shared},
               memberships=[(shared["id"], OTHER)])
    uid, note = _ensure(cur, "principal@greenvalley.edu", is_super=False)
    assert uid == mine["id"] and note == "demo password restored"
    assert mine["hashed_password"] != "CHANGED-BY-VISITOR"
    uid, note = _ensure(cur, "teacher@demo.skolarbot.com", is_super=False)
    assert uid is None and "another school" in note
    assert shared["hashed_password"] == "REAL-PERSON"


def test_a_demo_address_held_by_a_platform_admin_is_not_touched() -> None:
    admin = {"id": uuid.uuid4(), "is_superadmin": True, "hashed_password": "ADMIN"}
    cur = _Cur(users={"teacher@demo.skolarbot.com": admin})
    uid, _note = _ensure(cur, "teacher@demo.skolarbot.com", is_super=False)
    assert uid is None and admin["hashed_password"] == "ADMIN"


def test_new_demo_logins_are_issued_by_the_demo_school() -> None:
    cur = _Cur()
    uid, note = _ensure(cur, "student@greenvalley.edu", is_super=False)
    assert note == "created"
    assert cur.users["student@greenvalley.edu"]["managed_by_school_id"] == SCHOOL


@pytest.mark.parametrize("value,expected", [("production", "production"), ("", "development")])
def test_the_environment_is_read_like_the_app_reads_it(monkeypatch, value, expected) -> None:
    if value:
        monkeypatch.setenv("ENVIRONMENT", value)
        assert seed._environment() == expected
    else:
        monkeypatch.delenv("ENVIRONMENT", raising=False)
        assert seed._environment() in ("development", "staging", "production")
