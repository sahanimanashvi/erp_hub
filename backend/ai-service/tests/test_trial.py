"""The four-chat trial: who gets counted, and when the wall comes down.

The identity tests are the important ones. The counter is arithmetic; deciding
WHO it counts is the part that decides whether the feature works at all, because
every phone running the demo build signs into the same seeded portal account.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from datetime import UTC, datetime, timedelta  # noqa: E402

from app import trial  # noqa: E402
import jwt  # noqa: E402  (PyJWT)
from skolar_common.rbac import Principal  # noqa: E402

SECRET = "test-secret-key-0123456789abcdef"
ALGO = "HS256"


def _token(sub: str, *, kind: str = "access", email: str | None = None,
           expired: bool = False, secret: str = SECRET) -> str:
    now = datetime.now(UTC)
    claims = {
        "sub": sub,
        "type": kind,
        "iat": now,
        "exp": now - timedelta(minutes=5) if expired else now + timedelta(minutes=15),
    }
    if email:
        claims["email"] = email
    return jwt.encode(claims, secret, algorithm=ALGO)


class _Req:
    """The one thing identity_of reads off a request."""

    def __init__(self, headers: dict[str, str] | None = None) -> None:
        self.headers = headers or {}


def _principal(user_id: str = "shared-demo-user") -> Principal:
    return Principal(user_id=user_id, school_id="school-1")


# --------------------------------------------------------------- identity ----

def test_identity_prefers_the_verified_token_over_the_shared_account():
    req = _Req({trial.IDENTITY_HEADER: f"Bearer {_token('person-1', email='a@gmail.com')}"})
    who = trial.identity_of(req, _principal(), secret=SECRET, algorithm=ALGO)
    assert who.key == "u:person-1"     # the user's own key, as signed in
    assert who.email == "a@gmail.com"
    assert who.verified


def test_two_people_on_the_same_seeded_login_are_two_identities():
    """The whole point: one portal account, two humans, two separate trials."""
    p = _principal()                       # identical for both — the seeded demo login
    a = trial.identity_of(_Req({trial.IDENTITY_HEADER: _token("person-a")}),
                          p, secret=SECRET, algorithm=ALGO)
    b = trial.identity_of(_Req({trial.IDENTITY_HEADER: _token("person-b")}),
                          p, secret=SECRET, algorithm=ALGO)
    assert a.key != b.key


def test_bearer_prefix_is_optional():
    bare = trial.identity_of(_Req({trial.IDENTITY_HEADER: _token("p1")}),
                             _principal(), secret=SECRET, algorithm=ALGO)
    assert bare.key == "u:p1"


def test_a_forged_token_falls_back_to_the_shared_bucket_not_a_fresh_one():
    """Signed with the wrong key: the meter must not move, and must not reset."""
    forged = _token("attacker", secret="not-the-platform-secret")
    who = trial.identity_of(_Req({trial.IDENTITY_HEADER: forged}),
                            _principal(), secret=SECRET, algorithm=ALGO)
    assert who.key == "u:shared-demo-user"
    assert not who.verified


def test_expired_and_refresh_tokens_do_not_count_as_an_identity():
    for bad in (_token("p", expired=True), _token("p", kind="refresh")):
        who = trial.identity_of(_Req({trial.IDENTITY_HEADER: bad}),
                                _principal(), secret=SECRET, algorithm=ALGO)
        assert who.key == "u:shared-demo-user"


def test_no_header_means_the_shared_account():
    who = trial.identity_of(_Req(), _principal(), secret=SECRET, algorithm=ALGO)
    assert who.key == "u:shared-demo-user"
    assert not who.verified


def test_identity_namespaces_cannot_collide():
    """A portal user id must never be able to impersonate a demo visitor.

    (A user's own access token is the same person as their portal sign-in, and
    shares its key on purpose: see test_security_trial_one_key.py.)"""
    token_sub = trial.identity_of(_Req({trial.IDENTITY_HEADER: _token("abc", kind="identity")}),
                                  _principal(), secret=SECRET, algorithm=ALGO)
    portal = trial.identity_of(_Req(), _principal("abc"), secret=SECRET, algorithm=ALGO)
    assert token_sub.key != portal.key


# ------------------------------------------------------------------ state ----

def test_the_wall_lands_on_the_fifth_question():
    assert not trial.TrialState(used=3, limit=4).locked
    assert trial.TrialState(used=3, limit=4).remaining == 1
    assert trial.TrialState(used=4, limit=4).locked
    assert trial.TrialState(used=4, limit=4).remaining == 0


def test_a_paid_plan_is_never_locked():
    s = trial.TrialState(used=99, limit=4, plan="plus")
    assert s.unlimited and not s.locked
    # -1, not 0: 0 has to keep meaning "none left".
    assert s.remaining == -1


def test_a_zero_limit_disables_the_gate():
    s = trial.TrialState(used=50, limit=0)
    assert s.unlimited and not s.locked


def test_reported_use_never_exceeds_the_limit():
    """A blocked attempt must not show as '5 of 4 used'."""
    assert trial.TrialState(used=9, limit=4).as_dict()["used"] == 4


# ------------------------------------------------- credits, cost, ledger ----

def test_a_credit_is_a_question_whatever_it_costs_us():
    """The promise is countable; the variance lives in the ledger, not the UI."""
    s = trial.TrialState(used=1, limit=4)
    assert s.remaining == 3          # after one question, cheap or expensive


def test_locked_message_names_the_real_limit():
    assert "4" in trial.locked_message("student", 4)
    assert "10" in trial.locked_message("student", 10)
    assert "credit" in trial.locked_message("student", 4).lower()


# ------------------------------------------------- the demo-door identity ----

def test_a_demo_visitor_token_identifies_a_person():
    """The website's door mints type='identity'; it must be metered, not ignored."""
    tok = _token("visitor:abc-123", kind="identity", email="aditi@example.com")
    who = trial.identity_of(_Req({trial.IDENTITY_HEADER: tok}),
                            _principal(), secret=SECRET, algorithm=ALGO)
    assert who.key == "v:visitor:abc-123"
    assert who.email == "aditi@example.com"
    assert who.verified


def test_two_demo_visitors_on_the_same_seeded_login_are_two_people():
    """The whole reason the door exists."""
    p = _principal()      # identical: both signed into the shared demo account
    a = trial.identity_of(_Req({trial.IDENTITY_HEADER: _token("visitor:a", kind="identity")}),
                          p, secret=SECRET, algorithm=ALGO)
    b = trial.identity_of(_Req({trial.IDENTITY_HEADER: _token("visitor:b", kind="identity")}),
                          p, secret=SECRET, algorithm=ALGO)
    assert a.key != b.key


def test_visitor_and_signin_identities_cannot_collide():
    """Same subject, different token type, must still be different buckets."""
    ident = trial.identity_of(_Req({trial.IDENTITY_HEADER: _token("x", kind="identity")}),
                              _principal(), secret=SECRET, algorithm=ALGO)
    access = trial.identity_of(_Req({trial.IDENTITY_HEADER: _token("x", kind="access")}),
                               _principal(), secret=SECRET, algorithm=ALGO)
    assert ident.key != access.key


def test_a_forged_identity_token_is_still_refused():
    forged = _token("visitor:attacker", kind="identity", secret="not-the-platform-secret")
    who = trial.identity_of(_Req({trial.IDENTITY_HEADER: forged}),
                            _principal(), secret=SECRET, algorithm=ALGO)
    assert who.key == "u:shared-demo-user"
    assert not who.verified


def test_a_refresh_token_is_still_not_an_identity():
    who = trial.identity_of(_Req({trial.IDENTITY_HEADER: _token("x", kind="refresh")}),
                            _principal(), secret=SECRET, algorithm=ALGO)
    assert who.key == "u:shared-demo-user"


# --- the demo school is not gated ------------------------------------------

def test_an_unmetered_school_has_no_limit_and_others_keep_theirs():
    from app.settings import AiSettings

    s = AiSettings(ai_unmetered_school_ids=" BDD24F2A-6eb0-4a75-a4ec-ad3edea6e9e9 , ")
    assert s.free_chats_for("bdd24f2a-6eb0-4a75-a4ec-ad3edea6e9e9") == 0
    assert s.free_chats_for("11111111-1111-1111-1111-111111111111") == 4
    # and the gate is off for nobody unless someone says so
    assert AiSettings().free_chats_for("bdd24f2a-6eb0-4a75-a4ec-ad3edea6e9e9") == 4


def test_someone_already_out_of_credits_is_unlocked_by_a_zero_limit():
    # The state a demo visitor is in today: four used, on the free plan.
    assert trial.TrialState(used=4, limit=4).locked
    freed = trial.TrialState(used=4, limit=0)
    assert not freed.locked and freed.unlimited and freed.remaining == -1


def test_the_claim_statement_grants_when_there_is_no_limit():
    # claim() runs SQL, so the unit suite cannot execute it — but the bug was in
    # the text of that statement, so assert the text: a zero limit must be one of
    # the ways the conditional update is allowed through.
    import inspect

    sql = inspect.getsource(trial.claim)
    assert ":limit <= 0" in sql
