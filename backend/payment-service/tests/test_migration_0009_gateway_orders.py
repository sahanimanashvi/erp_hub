"""0009_gateway_orders: the unique gateway-reference index, built safely on live data.

It must see every row (FORCE RLS hides them all from the app role unless the
bypass is set), backfill the gateway of legacy online payments before checking,
and refuse — listing them — rather than build the index over duplicates.
"""

from __future__ import annotations

import importlib.util
import os
import types
from pathlib import Path

import pytest

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

_PATH = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0009_gateway_orders.py"


def _load():
    assert _PATH.exists(), "migration 0009_gateway_orders is missing"
    spec = importlib.util.spec_from_file_location("mig_0009_gateway_orders", _PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class _Op:
    def __init__(self, dupes):
        self.sql: list[str] = []
        self._dupes = dupes

    def execute(self, sql):
        self.sql.append(" ".join(str(sql).split()))

    def get_bind(self):
        op = self

        class _Conn:
            def execute(self, stmt):
                op.sql.append("CHECK " + " ".join(str(stmt).split()))
                return types.SimpleNamespace(all=lambda: list(op._dupes))

        return _Conn()


def _index_sql(sql):
    return [s for s in sql if "uq_payments_gateway_reference" in s and s.startswith("CREATE UNIQUE INDEX")]


def test_chain_follows_0008():
    mod = _load()
    assert mod.down_revision == "0008_payments_restrict"


def test_index_is_built_after_backfill_and_check_when_there_are_no_duplicates(monkeypatch):
    mod = _load()
    op = _Op(dupes=[])
    monkeypatch.setattr(mod, "op", op)
    mod.upgrade()
    sql = op.sql
    assert "app.bypass_rls" in sql[0]  # sees every school's rows
    backfill = next(i for i, s in enumerate(sql) if s.startswith("UPDATE payments SET gateway"))
    check = next(i for i, s in enumerate(sql) if s.startswith("CHECK"))
    built = _index_sql(sql)
    assert len(built) == 1
    assert backfill < check < sql.index(built[0])
    assert "(school_id, gateway, reference)" in built[0]
    assert "WHERE gateway IS NOT NULL AND reference IS NOT NULL" in built[0]
    assert any("CREATE TABLE IF NOT EXISTS payment_orders" in s for s in sql)
    assert any("uq_payment_orders_order_id" in s for s in sql)
    assert any("tenant_rls_policy('payment_orders')" in s for s in sql)


def test_duplicates_stop_the_upgrade_and_are_listed(monkeypatch):
    mod = _load()
    dup = types.SimpleNamespace(school_id="11111111-1111-1111-1111-111111111111", gateway="razorpay",
                                reference="pay_DUPLICATE0001", n=2,
                                rows="aaaa (invoice bbbb, success); cccc (invoice dddd, success)")
    op = _Op(dupes=[dup])
    monkeypatch.setattr(mod, "op", op)
    with pytest.raises(RuntimeError) as e:
        mod.upgrade()
    msg = str(e.value)
    assert "pay_DUPLICATE0001" in msg and "aaaa" in msg and "cccc" in msg and "2 times" in msg
    assert _index_sql(op.sql) == []
