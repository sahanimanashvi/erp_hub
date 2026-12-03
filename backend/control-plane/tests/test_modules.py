"""Which ERP modules a plan gives a school, and which module an API call belongs to."""

from __future__ import annotations

import os
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

from app import policy  # noqa: E402
from skolar_common.modules import MODULE_KEYS, module_for_path  # noqa: E402


def test_null_means_every_module_and_empty_means_core_only():
    assert policy.modules_for(SimpleNamespace(modules=None)) is None
    assert policy.modules_for(SimpleNamespace(modules=[])) == []


def test_unknown_keys_are_dropped_from_the_push():
    assert policy.modules_for(SimpleNamespace(modules=["library", "gone"])) == ["library"]


def test_api_paths_map_to_their_module():
    assert module_for_path("/api/erp/lib/books") == "library"
    assert module_for_path("/api/payments/fee-submissions") == "fees"
    assert module_for_path("/api/erp/hr/payroll/runs") == "payroll"
    assert module_for_path("/api/erp/transport") == "transport"


def test_record_kinds_map_by_prefix():
    assert module_for_path("/api/erp/records/inv-product") == "inventory"
    assert module_for_path("/api/erp/records/hostel-block/abc") == "hostel"
    assert module_for_path("/api/erp/records/fee-class-fee-type") == "fees"
    # "fees" must not swallow a kind that merely starts with the same letters.
    assert module_for_path("/api/erp/records/feedback") is None


def test_core_erp_is_never_gated():
    for path in (
        "/api/erp/students",
        "/api/erp/hr/leave",
        "/api/erp/records/notices",
        "/api/erp/attendance",
        "/api/comm/notifications/unread-count",
        "/api/tenancy/memberships/me",
    ):
        assert module_for_path(path) is None, path


def test_a_prefix_is_not_matched_mid_segment():
    assert module_for_path("/api/erp/library-card") is None
    assert "library" in MODULE_KEYS
