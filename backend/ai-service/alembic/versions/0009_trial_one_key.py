"""Fold the trial's old ``g:`` rows into the user's ``u:`` row.

A user who sent an ``access`` token in X-Skolar-Identity was counted as
``g:<user id>``, and the same user without the header as ``u:<user id>``: two
trials for one person. ``app.trial.identity_of`` now counts both as ``u:``;
this adds what each user already spent under ``g:`` to their ``u:`` row, so
the fix does not hand anyone a fresh allowance, and keeps a paid plan if either
row had one.

The table carries the tenant RLS policy, hence the bypass, which lasts for
this migration's transaction only.

Revision ID: 0009_trial_one_key
Revises: 0008_forget_hidden_notes
Create Date: 2026-12-04
"""
from alembic import op

revision = "0009_trial_one_key"
down_revision = "0008_forget_hidden_notes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL app.bypass_rls = 'on'")
    op.execute("""
        INSERT INTO ai_chat_trials AS t (school_id, identity, persona, used, plan, email)
        SELECT school_id, 'u:' || substr(identity, 3), persona, used, plan, email
          FROM ai_chat_trials
         WHERE identity LIKE 'g:%'
        ON CONFLICT (school_id, identity, persona) DO UPDATE
           SET used = t.used + EXCLUDED.used,
               plan = CASE WHEN t.plan <> 'free' THEN t.plan ELSE EXCLUDED.plan END,
               email = COALESCE(t.email, EXCLUDED.email),
               updated_at = now()
    """)
    op.execute("DELETE FROM ai_chat_trials WHERE identity LIKE 'g:%'")


def downgrade() -> None:
    # The two counts are summed and cannot be split again.
    pass
