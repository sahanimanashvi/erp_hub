"""Small authorization helpers specific to tenancy resource rules."""

from __future__ import annotations

from skolar_common.exceptions import ForbiddenError
from skolar_common.rbac import Principal, Role


def assert_school_admin(principal: Principal, school_id: str) -> None:
    """Allow superadmin (any school) or the PRINCIPAL scoped to THIS school.

    The Principal is the top school-scoped authority (the former "admin" role was
    folded into it), so it is the school-level manager for tenancy operations.
    """
    if principal.is_superadmin:
        return
    if principal.role is Role.PRINCIPAL and str(principal.school_id) == str(school_id):
        return
    raise ForbiddenError("Requires the school principal for this school")


def assert_school_member(principal: Principal, school_id: str) -> None:
    """Allow superadmin or anyone whose active token is scoped to this school."""
    if principal.is_superadmin:
        return
    if str(principal.school_id) == str(school_id):
        return
    raise ForbiddenError("Not a member of this school")
