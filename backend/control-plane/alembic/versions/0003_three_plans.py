"""The three plans, and prices per student.

1. basic      — ERP + AI assistant: the ERP with the chatbot in every portal.
2. premium    — ERP + Smart Board AI: plan 1 plus the teachers' AI tools.
3. enterprise — ERP + Smart Board + AI Tutor: everything, including the
   Student AI tutor. Only this plan's students get into Skolar AI.

The codes stay, so every school keeps its plan; what each plan includes is
redefined. Prices are the super admin's to set — none are written here.
``price_per_student`` makes ``price_monthly`` a price per student per month.

Revision ID: 0003_three_plans
Revises: 0002_plan_modules
Create Date: 2026-10-04
"""

import json

from alembic import op
from sqlalchemy import text

revision = "0003_three_plans"
down_revision = "0002_plan_modules"
branch_labels = None
depends_on = None

# Frozen here, not read from skolar_common.ai_features: a migration must mean
# the same thing whenever it runs.
_TEACHER_AI = ["assistant", "quiz", "assignment", "grading", "notes", "board", "reports",
               "voice", "images"]

_PLANS = [
    # code, name, description, ai_features ([] = every feature), trial chats (0 = no cap)
    ("basic", "ERP + AI Assistant",
     "The ERP, with the AI assistant in every portal.", ["assistant"], 0),
    ("premium", "ERP + Smart Board AI",
     "ERP + AI Assistant, plus the teachers' AI: the smart board, quizzes, "
     "assignments, checking, notes and reports.", _TEACHER_AI, 0),
    ("enterprise", "ERP + Smart Board + AI Tutor",
     "Everything in ERP + Smart Board AI, plus the Student AI tutor (Skolar AI) "
     "for every student.", [], 0),
]


def upgrade() -> None:
    op.execute(
        "ALTER TABLE cp_plans ADD COLUMN IF NOT EXISTS price_per_student boolean NOT NULL DEFAULT false"
    )
    bind = op.get_bind()
    for code, name, description, features, trial in _PLANS:
        bind.execute(
            text("""
                INSERT INTO cp_plans (code, name, description, ai_enabled, ai_features, ai_trial_chats, sort)
                VALUES (:code, :name, :description, true, CAST(:features AS jsonb), :trial, :sort)
                ON CONFLICT (code) DO UPDATE
                   SET name = EXCLUDED.name, description = EXCLUDED.description,
                       ai_enabled = true, ai_features = EXCLUDED.ai_features,
                       ai_trial_chats = EXCLUDED.ai_trial_chats, sort = EXCLUDED.sort,
                       updated_at = now()"""),
            {"code": code, "name": name, "description": description,
             "features": json.dumps(features), "trial": trial,
             "sort": [p[0] for p in _PLANS].index(code) + 1},
        )
    # Any other plan the super admin made keeps its tools but not the tutor,
    # which only the third plan sells. "Every feature" is spelled out to do it.
    every = ["assistant", "tutor", "quiz", "assignment", "grading", "notes", "board",
             "reports", "voice", "images"]
    bind.execute(
        text("""
            UPDATE cp_plans
               SET ai_features = CASE WHEN ai_features = '[]'::jsonb
                                      THEN CAST(:no_tutor AS jsonb)
                                      ELSE ai_features - 'tutor' END,
                   updated_at = now()
             WHERE code NOT IN ('basic', 'premium', 'enterprise')
               AND (ai_features = '[]'::jsonb OR ai_features ? 'tutor')"""),
        {"no_tutor": json.dumps([g for g in every if g != "tutor"])},
    )


def downgrade() -> None:
    # Back to the seeds of 0001; other plans keep the features they now have.
    op.execute("""
        UPDATE cp_plans SET ai_features = '[]'::jsonb, name = initcap(code),
               ai_trial_chats = CASE code WHEN 'basic' THEN 4 ELSE 0 END
         WHERE code IN ('basic', 'premium', 'enterprise')""")
    op.execute("ALTER TABLE cp_plans DROP COLUMN IF EXISTS price_per_student")
