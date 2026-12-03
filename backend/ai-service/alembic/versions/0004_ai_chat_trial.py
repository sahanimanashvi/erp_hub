"""ai_chat_trials + ai_upgrade_leads — the four-chat free trial and its funnel.

Every assistant chat measured at $0.011-$0.029, against a Rs. 49 per-student-year
price: the assistant cannot be unmetered. This is the gate — four chats per
person per portal, then an upgrade prompt.

The interesting column is ``identity``, and why it is not ``user_id``. Everyone
who installs the demo APK signs into the same seeded portal account, so the
portal's user id is a single shared value and cannot meter anybody. ``identity``
is instead the subject of the token minted when the person signed in with their
own Google account at the app's gate screen — one value per human, verified
server-side.

Trials are counted for the life of the account, not per day: the fifth question
is the whole point of the feature, and a nightly reset would never produce one.

Revision ID: 0004_ai_chat_trial
Revises: 0003_report_signoff
Create Date: 2026-09-14
"""
from alembic import op

revision = "0004_ai_chat_trial"
down_revision = "0003_report_signoff"
branch_labels = None
depends_on = None


def _rls(table: str) -> list[str]:
    """Tenant isolation, in the same shape every other table in this service uses."""
    return [
        f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY",
        f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY",
        f"DROP POLICY IF EXISTS tenant_isolation ON {table}",
        f"""
        CREATE POLICY tenant_isolation ON {table}
        USING (
            school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
        WITH CHECK (
            school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
            OR current_setting('app.bypass_rls', true) = 'on'
        )
        """,
    ]


STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS ai_chat_trials (
        id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id  uuid NOT NULL,
        identity   varchar(200) NOT NULL,
        persona    varchar(16) NOT NULL,
        used       integer NOT NULL DEFAULT 0,
        plan       varchar(24) NOT NULL DEFAULT 'free',
        email      varchar(320),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    # The hot read AND the write are both on this triple, and the uniqueness is
    # what makes the counter safe: the increment is an UPSERT, so two chats sent
    # at once cannot create two rows and hand the caller eight free questions.
    """
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_trial_identity
    ON ai_chat_trials (school_id, identity, persona)
    """,
    "CREATE INDEX IF NOT EXISTS ix_ai_chat_trials_school ON ai_chat_trials (school_id)",
    *_rls("ai_chat_trials"),
    """
    CREATE TABLE IF NOT EXISTS ai_upgrade_leads (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id   uuid NOT NULL,
        identity    varchar(200) NOT NULL,
        persona     varchar(16) NOT NULL,
        intent      varchar(16) NOT NULL,
        name        varchar(200) NOT NULL,
        phone       varchar(32) NOT NULL,
        email       varchar(320),
        school_name varchar(200),
        note        text,
        status      varchar(16) NOT NULL DEFAULT 'new',
        created_at  timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_ai_leads_school_created ON ai_upgrade_leads (school_id, created_at DESC)",
    "CREATE INDEX IF NOT EXISTS ix_ai_leads_identity ON ai_upgrade_leads (identity)",
    *_rls("ai_upgrade_leads"),
]


def upgrade() -> None:
    for stmt in STATEMENTS:
        op.execute(stmt)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS ai_upgrade_leads")
    op.execute("DROP TABLE IF EXISTS ai_chat_trials")
