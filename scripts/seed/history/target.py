"""Which school the seeds fill, and who its principal is.

By default Green Valley School, which the seeds build whole, its principal's
login included. To fill a school that already exists instead (one made in the
super admin console, say Demo School), set:

  SEED_SCHOOL_SLUG      the school's code (demoschool)
  SEED_SCHOOL_NAME      its name: kept on the school and printed on its documents
  SEED_PRINCIPAL_EMAIL  its principal's own login. Never created, reset or
                        renamed; their staff record gets work facts only, and
                        nothing personal (birthday, address, family) is made up
                        about a real person.
  SEED_PRINCIPAL_NAME   that principal's name, as their login shows it
  SEED_LOGIN_PASSWORD   the password of every test login the seeds make, 12+
                        characters. Use it on any server the internet can reach:
                        the default is the published demo password.
"""
from __future__ import annotations

import os

DEFAULT_SLUG = "green-valley"
DEFAULT_PRINCIPAL = "principal@greenvalley.edu"

SCHOOL_SLUG = (os.environ.get("SEED_SCHOOL_SLUG") or DEFAULT_SLUG).strip().lower()
SCHOOL_NAME = (os.environ.get("SEED_SCHOOL_NAME") or "Green Valley School").strip()
PRINCIPAL_EMAIL = (os.environ.get("SEED_PRINCIPAL_EMAIL") or DEFAULT_PRINCIPAL).strip().lower()
# A real person's login, rather than the seeds' own Dr. Sunanda Rao.
REAL_PRINCIPAL = PRINCIPAL_EMAIL != DEFAULT_PRINCIPAL
PRINCIPAL_NAME = (os.environ.get("SEED_PRINCIPAL_NAME") or "").strip()
LOGIN_PASSWORD = os.environ.get("SEED_LOGIN_PASSWORD") or None


def check() -> None:
    """Stop before writing anything if the settings above do not add up."""
    problems = []
    if SCHOOL_SLUG != DEFAULT_SLUG:
        if not os.environ.get("SEED_SCHOOL_NAME"):
            problems.append("SEED_SCHOOL_NAME: the name of the school being filled")
        if not REAL_PRINCIPAL:
            problems.append("SEED_PRINCIPAL_EMAIL: that school's principal login")
    if REAL_PRINCIPAL and not PRINCIPAL_NAME:
        problems.append("SEED_PRINCIPAL_NAME: the principal's name, as their login shows it")
    if LOGIN_PASSWORD is not None and len(LOGIN_PASSWORD) < 12:
        problems.append("SEED_LOGIN_PASSWORD: 12 or more characters")
    if problems:
        raise SystemExit("seed settings missing or wrong:\n  " + "\n  ".join(problems))


def login_password(default: str) -> str:
    """A test login's password: SEED_LOGIN_PASSWORD when set, else its demo one."""
    return LOGIN_PASSWORD or default
