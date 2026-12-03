"""The fee configuration engine: components, structures, concessions, refunds.

Master spec §15, §16 and §17. The fee catalog was one flat row — a name, one
amount, one due date — which a school cannot express its fees in: no components
of its own, no structure per class or stream, no frequency, no installments, no
late-fee rule, no concessions, and no refunds at all.

New:
  fee_components              what a school charges for, defined by the school
  fee_structures              the amount, per (session, class, stream, section,
                              category, component), with its frequency, its due
                              rule and its late-fee rule
  fee_structure_installments  a CUSTOM structure's own dates and amounts
  fee_concessions             a discount, scholarship, sibling or staff-ward rule
  student_concessions         which students hold which, and who approved it
  invoice_items               an invoice's lines — §16's fee items, quantity,
                              unit amount, discount, tax
  fee_refunds                 §17's refund, with its own approval

Existing invoices and payments keep working untouched: every new column is
nullable or defaulted, `invoices.amount` stays the net payable it always was, and
an invoice with no lines is still a valid single-amount invoice. The numbers
(invoice_no, receipt_no) are backfilled from the derived forms already shown on
screen, so nothing a parent is holding changes.

Revision ID: 0004_fee_engine
Revises: 0003_invoice_discount_fine
Create Date: 2026-09-26
"""
from alembic import op

revision = "0004_fee_engine"
down_revision = "0003_invoice_discount_fine"
branch_labels = None
depends_on = None

TABLES = (
    "fee_components", "fee_structures", "fee_structure_installments",
    "fee_concessions", "student_concessions", "invoice_items", "fee_refunds",
)

DDL = [
    """
    CREATE TABLE IF NOT EXISTS fee_components (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        code varchar(32) NOT NULL,
        name varchar(120) NOT NULL,
        description text,
        -- A school's own grouping for its reports (tuition, transport, …). Free
        -- text on purpose: §15 says schools must be able to create their own.
        category varchar(40),
        -- Whether a refund of this component is even offered (§17). An admission
        -- fee usually is not.
        refundable boolean NOT NULL DEFAULT false,
        taxable boolean NOT NULL DEFAULT false,
        tax_rate numeric(5,2) NOT NULL DEFAULT 0,
        display_order integer NOT NULL DEFAULT 0,
        is_active boolean NOT NULL DEFAULT true,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_fee_component_code UNIQUE (school_id, code),
        CONSTRAINT ck_fee_component_tax CHECK (tax_rate >= 0 AND tax_rate <= 100)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fee_structures (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        component_id uuid NOT NULL REFERENCES fee_components(id) ON DELETE RESTRICT,
        -- The dimensions §15 lists. NULL means "any": a structure with only a
        -- session set prices that component for the whole school, and a more
        -- specific one wins (see app/fee_engine and the resolver in routes).
        academic_year_id uuid,
        class_id uuid,
        stream_id uuid,
        section_id uuid,
        student_category varchar(32),
        frequency varchar(16) NOT NULL DEFAULT 'YEARLY',
        amount numeric(12,2) NOT NULL,
        -- Day of the month a recurring charge falls due; NULL takes the session
        -- start's day.
        due_day integer,
        effective_from date,
        effective_to date,
        late_fee_type varchar(12) NOT NULL DEFAULT 'none',
        late_fee_value numeric(12,2) NOT NULL DEFAULT 0,
        late_fee_cap numeric(12,2) NOT NULL DEFAULT 0,
        grace_days integer NOT NULL DEFAULT 0,
        is_active boolean NOT NULL DEFAULT true,
        notes text,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_fee_structure_amount CHECK (amount >= 0),
        CONSTRAINT ck_fee_structure_freq CHECK (frequency IN (
            'ONE_TIME','MONTHLY','QUARTERLY','HALF_YEARLY','YEARLY','CUSTOM'
        )),
        CONSTRAINT ck_fee_structure_late CHECK (late_fee_type IN (
            'none','fixed','percent','per_day'
        )),
        CONSTRAINT ck_fee_structure_due_day CHECK (due_day IS NULL OR due_day BETWEEN 1 AND 31),
        CONSTRAINT ck_fee_structure_dates CHECK (
            effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from
        )
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fee_structure_installments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        structure_id uuid NOT NULL REFERENCES fee_structures(id) ON DELETE CASCADE,
        seq integer NOT NULL,
        label varchar(64) NOT NULL,
        amount numeric(12,2) NOT NULL,
        due_date date,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_fee_installment_seq UNIQUE (structure_id, seq),
        CONSTRAINT ck_fee_installment_amount CHECK (amount >= 0)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fee_concessions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        code varchar(32) NOT NULL,
        name varchar(120) NOT NULL,
        kind varchar(16) NOT NULL DEFAULT 'discount',
        value_type varchar(8) NOT NULL DEFAULT 'percent',
        value numeric(12,2) NOT NULL DEFAULT 0,
        -- A cap on what a percentage may take off. 0 = uncapped.
        max_amount numeric(12,2) NOT NULL DEFAULT 0,
        -- NULL = every component; otherwise only this one.
        component_id uuid REFERENCES fee_components(id) ON DELETE CASCADE,
        academic_year_id uuid,
        class_id uuid,
        student_category varchar(32),
        -- Whether a person must approve each award (§39's workflow, in miniature).
        needs_approval boolean NOT NULL DEFAULT true,
        is_active boolean NOT NULL DEFAULT true,
        notes text,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_fee_concession_code UNIQUE (school_id, code),
        CONSTRAINT ck_fee_concession_kind CHECK (kind IN (
            'discount','scholarship','sibling','staff_ward','waiver','other'
        )),
        CONSTRAINT ck_fee_concession_value_type CHECK (value_type IN ('percent','fixed')),
        CONSTRAINT ck_fee_concession_value CHECK (value >= 0),
        CONSTRAINT ck_fee_concession_percent CHECK (
            value_type <> 'percent' OR value <= 100
        )
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS student_concessions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        student_id uuid NOT NULL,
        concession_id uuid NOT NULL REFERENCES fee_concessions(id) ON DELETE CASCADE,
        academic_year_id uuid,
        -- pending | approved | rejected | withdrawn. Only 'approved' reduces a bill,
        -- so an award waiting for a signature never quietly discounts anything.
        status varchar(12) NOT NULL DEFAULT 'pending',
        approved_by uuid,
        approved_on date,
        reason text,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_student_concession UNIQUE (school_id, student_id, concession_id, academic_year_id),
        CONSTRAINT ck_student_concession_status CHECK (status IN (
            'pending','approved','rejected','withdrawn'
        ))
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS invoice_items (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        component_id uuid REFERENCES fee_components(id) ON DELETE SET NULL,
        structure_id uuid REFERENCES fee_structures(id) ON DELETE SET NULL,
        description varchar(240) NOT NULL,
        quantity numeric(10,2) NOT NULL DEFAULT 1,
        unit_amount numeric(12,2) NOT NULL DEFAULT 0,
        discount numeric(12,2) NOT NULL DEFAULT 0,
        tax_rate numeric(5,2) NOT NULL DEFAULT 0,
        tax_amount numeric(12,2) NOT NULL DEFAULT 0,
        amount numeric(12,2) NOT NULL DEFAULT 0,
        -- The concessions that reduced this line, by name, so the invoice can
        -- explain itself without a support call.
        concessions jsonb NOT NULL DEFAULT '[]'::jsonb,
        due_date date,
        seq integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS fee_refunds (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id uuid NOT NULL,
        refund_no varchar(40),
        invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
        payment_id uuid REFERENCES payments(id) ON DELETE SET NULL,
        student_id uuid,
        amount numeric(12,2) NOT NULL,
        reason text NOT NULL,
        -- cash | cheque | bank | upi | card | gateway | adjustment
        method varchar(16) NOT NULL DEFAULT 'bank',
        reference varchar(120),
        -- requested | approved | paid | rejected. Money leaves only at 'paid',
        -- and that transition is the one that writes the audit row.
        status varchar(12) NOT NULL DEFAULT 'requested',
        requested_by uuid,
        approved_by uuid,
        approved_on date,
        paid_on date,
        notes text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_fee_refund_amount CHECK (amount > 0),
        CONSTRAINT ck_fee_refund_status CHECK (status IN (
            'requested','approved','paid','rejected'
        ))
    )
    """,
]

INDEXES = [
    "CREATE INDEX IF NOT EXISTS ix_fee_component_school ON fee_components (school_id, is_active)",
    # The resolver's query: everything priced for this session, then narrowed in
    # Python because "most specific wins" is not expressible as an index.
    "CREATE INDEX IF NOT EXISTS ix_fee_structure_lookup "
    "ON fee_structures (school_id, academic_year_id, is_active)",
    "CREATE INDEX IF NOT EXISTS ix_fee_structure_component ON fee_structures (component_id)",
    "CREATE INDEX IF NOT EXISTS ix_fee_installment_structure "
    "ON fee_structure_installments (structure_id, seq)",
    "CREATE INDEX IF NOT EXISTS ix_student_concession_student "
    "ON student_concessions (school_id, student_id, status)",
    "CREATE INDEX IF NOT EXISTS ix_invoice_item_invoice ON invoice_items (invoice_id, seq)",
    "CREATE INDEX IF NOT EXISTS ix_fee_refund_invoice ON fee_refunds (invoice_id)",
    "CREATE INDEX IF NOT EXISTS ix_fee_refund_school_status "
    "ON fee_refunds (school_id, status, created_at DESC)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_no "
    "ON invoices (school_id, invoice_no) WHERE invoice_no IS NOT NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_receipt_no "
    "ON payments (school_id, receipt_no) WHERE receipt_no IS NOT NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_refund_no "
    "ON fee_refunds (school_id, refund_no) WHERE refund_no IS NOT NULL",
    # "What does this family owe" — the query the parent portal and every reminder
    # run, and the one that had no index for it.
    "CREATE INDEX IF NOT EXISTS ix_invoice_student_status "
    "ON invoices (school_id, student_id, status)",
    "CREATE INDEX IF NOT EXISTS ix_invoice_due ON invoices (school_id, due_date)",
]

INVOICE_COLUMNS = [
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS invoice_no varchar(40)",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS academic_year_id uuid",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS class_id uuid",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS section_id uuid",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS enrollment_id uuid",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS subtotal numeric(12,2) NOT NULL DEFAULT 0",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_total numeric(12,2) NOT NULL DEFAULT 0",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS refunded numeric(12,2) NOT NULL DEFAULT 0",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS issued_on date",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS period_label varchar(64)",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS notes text",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS terms text",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cancelled_reason text",
    "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS late_fee_applied_on date",
]

PAYMENT_COLUMNS = [
    "ALTER TABLE payments ADD COLUMN IF NOT EXISTS receipt_no varchar(40)",
    "ALTER TABLE payments ADD COLUMN IF NOT EXISTS paid_on date",
    "ALTER TABLE payments ADD COLUMN IF NOT EXISTS refunded numeric(12,2) NOT NULL DEFAULT 0",
    "ALTER TABLE payments ADD COLUMN IF NOT EXISTS notes text",
    "ALTER TABLE payments ADD COLUMN IF NOT EXISTS collected_by_name varchar(120)",
]


def upgrade() -> None:
    for stmt in DDL:
        op.execute(stmt)
    for table in TABLES:
        op.execute(f"SELECT tenant_rls_policy('{table}')")
    for stmt in INVOICE_COLUMNS + PAYMENT_COLUMNS:
        op.execute(stmt)
    for stmt in INDEXES:
        op.execute(stmt)

    # Existing invoices priced before lines existed: the subtotal is what the
    # invoice was before the discount and the fine, which is how the old columns
    # were defined (amount is the NET payable).
    op.execute(
        "UPDATE invoices SET subtotal = amount + discount - fine WHERE subtotal = 0"
    )
    op.execute("UPDATE invoices SET issued_on = created_at::date WHERE issued_on IS NULL")
    op.execute("UPDATE payments SET paid_on = created_at::date WHERE paid_on IS NULL")
    # Backfill the numbers from the derived forms already on screen and in the
    # audit trail, so no receipt a parent is holding changes its number.
    op.execute(
        "UPDATE payments SET receipt_no = 'RCP/' || upper(left(id::text, 8)) "
        "WHERE receipt_no IS NULL"
    )
    op.execute(
        "UPDATE invoices SET invoice_no = 'INV/' || upper(left(id::text, 8)) "
        "WHERE invoice_no IS NULL"
    )


def downgrade() -> None:
    for table in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")
    for col in ("invoice_no", "academic_year_id", "class_id", "section_id", "enrollment_id",
                "subtotal", "tax_total", "refunded", "issued_on", "period_label", "notes",
                "terms", "cancelled_reason", "late_fee_applied_on"):
        op.execute(f"ALTER TABLE invoices DROP COLUMN IF EXISTS {col}")
    for col in ("receipt_no", "paid_on", "refunded", "notes", "collected_by_name"):
        op.execute(f"ALTER TABLE payments DROP COLUMN IF EXISTS {col}")
