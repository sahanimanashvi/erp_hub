"""outbound_messages — the record every send leaves behind.

The principal portal has five "send" screens — Student, Employee, Student App,
WhatsApp and Daily Diary — and none of them posted anything. Submit validated
the form, raised a green toast and dropped the message on the floor: no
recipients resolved, nothing delivered, nothing to look back at when a parent
says they were never told.

This is the ledger half of the fix. One row per send: which channel it went out
on, who it was addressed to, how many people it actually reached in-app, and
what the outbound provider (SMS / e-mail / WhatsApp) did with it. The delivery
half reuses the notifications table via ``skolar_common.notify``, so a send
lands on the recipient's bell in every portal.

``provider_status`` is recorded rather than inferred, because "nobody has
connected an SMS provider yet" and "the provider rejected it" are different
answers and a school needs to be able to tell them apart.

Revision ID: 0005_outbound_messages
Revises: 0004_device_tokens
Create Date: 2026-09-15
"""
from alembic import op

revision = "0005_outbound_messages"
down_revision = "0004_device_tokens"
branch_labels = None
depends_on = None

STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS outbound_messages (
        id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id       uuid NOT NULL,
        sent_by         uuid,
        channel         varchar(16) NOT NULL,
        audience_type   varchar(16) NOT NULL,
        audience_value  varchar(64),
        audience_label  varchar(160) NOT NULL DEFAULT '',
        template        varchar(120),
        subject         varchar(200),
        body            text NOT NULL,
        recipient_count integer NOT NULL DEFAULT 0,
        delivered_count integer NOT NULL DEFAULT 0,
        provider_status varchar(24) NOT NULL DEFAULT 'not_configured',
        provider_detail text,
        created_at      timestamptz NOT NULL DEFAULT now(),
        updated_at      timestamptz NOT NULL DEFAULT now()
    )
    """,
    # An empty body is the one thing a send must never carry — a blank SMS still
    # costs the school money and tells the parent nothing. The API rejects it,
    # and so does the table, because the API is one of several callers.
    "ALTER TABLE outbound_messages DROP CONSTRAINT IF EXISTS ck_outbound_messages_body",
    """
    ALTER TABLE outbound_messages ADD CONSTRAINT ck_outbound_messages_body
        CHECK (length(btrim(body)) > 0)
    """,
    # The only read: this school's log, newest first, optionally one channel.
    "CREATE INDEX IF NOT EXISTS ix_outbound_messages_log "
    "ON outbound_messages (school_id, created_at DESC)",
    "SELECT tenant_rls_policy('outbound_messages')",
]


def upgrade() -> None:
    for stmt in STATEMENTS:  # one statement per execute (asyncpg)
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON outbound_messages")
    op.execute("DROP TABLE IF EXISTS outbound_messages")
