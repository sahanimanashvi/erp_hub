"""Online payments are bound to their order, and credited once.

  payment_orders   every gateway order this server opened: the invoice, school
                   and amount it was opened for. /verify and the webhook credit
                   a payment only against its own order (never another
                   invoice), only for the order's amount, and only once.
  payments.gateway "razorpay" | "simulated" for money taken through the gateway,
                   NULL for counter payments. A unique index on
                   (school_id, gateway, reference) means one gateway payment id
                   can never be recorded twice, whichever path (browser verify,
                   webhook, a retry) gets there first.

Existing data. Online payments recorded before this revision carry no gateway,
so it is backfilled from the reference they were stored with: a Razorpay
payment / order id (``pay_…`` / ``order_…``) or a simulated one (``sim_…``),
method "online". If any such reference is already recorded twice in a school,
the unique index cannot be built and the upgrade stops, listing them: those are
double credits somebody has to look at (revert one receipt), not something a
migration should pick a winner for.

Revision ID: 0009_gateway_orders
Revises: 0008_payments_restrict
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0009_gateway_orders"
down_revision = "0008_payments_restrict"
branch_labels = None
depends_on = None

BACKFILL = r"""
UPDATE payments
   SET gateway = CASE WHEN reference LIKE 'sim\_%' THEN 'simulated' ELSE 'razorpay' END
 WHERE gateway IS NULL
   AND method = 'online'
   AND reference IS NOT NULL
   AND (reference LIKE 'pay\_%' OR reference LIKE 'order\_%' OR reference LIKE 'sim\_%')
"""

DUPLICATES = """
SELECT school_id::text AS school_id, gateway, reference, count(*) AS n,
       string_agg(id::text || ' (invoice ' || invoice_id::text || ', ' || status || ')', '; '
                  ORDER BY created_at) AS rows
  FROM payments
 WHERE gateway IS NOT NULL AND reference IS NOT NULL
 GROUP BY school_id, gateway, reference
HAVING count(*) > 1
 ORDER BY school_id, reference
"""


def upgrade() -> None:
    # Alembic connects as the app role and these tables have FORCE RLS: without
    # this the backfill and the duplicate check would see no rows at all, and
    # the check would pass on a database full of duplicates.
    op.execute("SELECT set_config('app.bypass_rls', 'on', true)")

    op.execute("""
    CREATE TABLE IF NOT EXISTS payment_orders (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
        gateway varchar(16) NOT NULL,
        order_id varchar(64) NOT NULL,
        amount numeric(12,2) NOT NULL,
        amount_paise bigint NOT NULL,
        currency varchar(3) NOT NULL DEFAULT 'INR',
        status varchar(12) NOT NULL DEFAULT 'created',
        gateway_payment_id varchar(64),
        payment_id uuid REFERENCES payments(id) ON DELETE RESTRICT,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_payment_orders_amount CHECK (amount > 0 AND amount_paise > 0),
        CONSTRAINT ck_payment_orders_status CHECK (status IN ('created', 'paid'))
    )
    """)
    op.execute("SELECT tenant_rls_policy('payment_orders')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_payment_orders_school ON payment_orders(school_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_payment_orders_invoice ON payment_orders(invoice_id)")
    # An order id names one order, anywhere; a gateway payment settles one order.
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_orders_order_id ON payment_orders(order_id)")
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_orders_gateway_payment "
        "ON payment_orders(gateway, gateway_payment_id) WHERE gateway_payment_id IS NOT NULL"
    )

    op.execute("ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway varchar(16)")
    op.execute(BACKFILL)

    dupes = op.get_bind().execute(sa.text(DUPLICATES)).all()
    if dupes:
        listing = "\n".join(
            f"  school {d.school_id}: {d.gateway} {d.reference!r} recorded {d.n} times -> {d.rows}"
            for d in dupes
        )
        raise RuntimeError(
            "0009_gateway_orders: cannot add the unique index uq_payments_gateway_reference — "
            f"{len(dupes)} gateway payment reference(s) are already credited more than once:\n"
            f"{listing}\n"
            "Revert the duplicate receipt(s) (POST /api/payments/payments/{id}/revert), then clear "
            "their reference or gateway (UPDATE payments SET gateway = NULL WHERE id = ...) and run "
            "the upgrade again. Nothing was changed."
        )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_gateway_reference "
        "ON payments(school_id, gateway, reference) "
        "WHERE gateway IS NOT NULL AND reference IS NOT NULL"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_payments_gateway_reference")
    op.execute("ALTER TABLE payments DROP COLUMN IF EXISTS gateway")
    op.execute("DROP TABLE IF EXISTS payment_orders")
