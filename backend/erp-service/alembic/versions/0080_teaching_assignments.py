"""Who teaches what to whom: teaching_assignments.

docs/erp-review ARCHITECTURE §2.2 and flow F4. Nothing recorded "teacher X
teaches subject Y to section Z". The fact was spread over the principal's
subject-mapping page (module_records rows holding class, section and subject
NAMES, matched lower-cased by the timetable generator), staff.profile JSON
lists, and whichever teacher happened to hold a timetable period. So no
student or parent page could say who teaches them each subject, and teacher
scope knew sections but never subjects.

One row is one teacher on one subject in one section. ``role`` is primary (the
subject teacher — at most one current per section and subject), co-teacher or
lab. An assignment that ends gets ``to_date``; it is kept, so report cards and
complaints can still say who taught a subject at the time.

The import, once, from what exists:
1. module_records 'subject-mapping' rows, resolving names to ids: the session
   name to its year, the class name within that year, "All Sections" to every
   section of the class or "Section X" to that section, each subject name to
   the class's subject (or a school-wide one). The first mapping for a section
   and subject becomes its primary teacher; later ones are co-teachers. Rows
   that resolve to nothing are left where they are — GET
   /teaching-assignments/unmatched lists them for the principal.
2. timetable_slots: a section and subject still without a primary teacher
   takes the teacher with the most periods in it, with that count as
   periods_per_week; the other teachers in it become co-teachers.

Revision ID: 0080_teaching_assignments
Revises: 0079_site_html_columns
"""
from __future__ import annotations

from alembic import op

revision = "0080_teaching_assignments"
down_revision = "0079_site_html_columns"
branch_labels = None
depends_on = None

DDL = """
CREATE TABLE IF NOT EXISTS teaching_assignments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL,
    academic_year_id uuid REFERENCES academic_years(id) ON DELETE CASCADE,
    section_id uuid NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
    subject_id uuid NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    staff_id uuid NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    role varchar(16) NOT NULL DEFAULT 'primary'
        CONSTRAINT ck_teaching_role CHECK (role IN ('primary', 'co-teacher', 'lab')),
    periods_per_week integer CONSTRAINT ck_teaching_periods CHECK (periods_per_week IS NULL OR periods_per_week BETWEEN 0 AND 60),
    from_date date,
    to_date date,
    source varchar(24),
    created_by uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_teaching_dates CHECK (to_date IS NULL OR from_date IS NULL OR to_date >= from_date)
)
"""

INDEXES = (
    # One current subject teacher per section and subject.
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_teaching_primary ON teaching_assignments (section_id, subject_id) "
    "WHERE role = 'primary' AND to_date IS NULL",
    # A teacher holds one current role per section and subject.
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_teaching_staff ON teaching_assignments (section_id, subject_id, staff_id) "
    "WHERE to_date IS NULL",
    "CREATE INDEX IF NOT EXISTS ix_teaching_staff ON teaching_assignments (school_id, staff_id)",
    "CREATE INDEX IF NOT EXISTS ix_teaching_section ON teaching_assignments (school_id, section_id)",
)

IMPORT_MAPPING = r"""
WITH m AS (
    SELECT mr.school_id, mr.created_at, mr.data->>'employeeId' AS emp,
           NULLIF(trim(mr.data->>'session'), '') AS session_name,
           lower(trim(mr.data->>'className')) AS class_lc,
           lower(trim(regexp_replace(coalesce(mr.data->>'section', ''), '^\s*section\s+', '', 'i'))) AS section_lc,
           lower(trim(s.subj)) AS subject_lc
      FROM module_records mr
      CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(mr.data->'subjects', '[]'::jsonb)) AS s(subj)
     WHERE mr.module = 'subject-mapping'
), resolved AS (
    SELECT DISTINCT ON (se.id, sb_pick.id, st.id)
           m.school_id, c.academic_year_id, se.id AS section_id, sb_pick.id AS subject_id, st.id AS staff_id, m.created_at
      FROM m
      JOIN staff st ON st.school_id = m.school_id AND st.id::text = m.emp
      LEFT JOIN academic_years ay ON ay.school_id = m.school_id AND ay.name = m.session_name
      JOIN classes c ON c.school_id = m.school_id AND lower(trim(c.name)) = m.class_lc
                    AND (ay.id IS NULL OR c.academic_year_id IS NULL OR c.academic_year_id = ay.id)
      JOIN sections se ON se.class_id = c.id
                      AND (m.section_lc IN ('', 'all sections') OR lower(trim(se.name)) = m.section_lc)
      JOIN LATERAL (
          SELECT sb.id FROM subjects sb
           WHERE sb.school_id = m.school_id AND lower(trim(sb.name)) = m.subject_lc
             AND (sb.class_id = c.id OR sb.class_id IS NULL)
           ORDER BY (sb.class_id IS NULL), sb.created_at
           LIMIT 1
      ) sb_pick ON true
     ORDER BY se.id, sb_pick.id, st.id, m.created_at
), ranked AS (
    SELECT r.*, row_number() OVER (PARTITION BY section_id, subject_id ORDER BY created_at, staff_id) AS rn
      FROM resolved r
)
INSERT INTO teaching_assignments (school_id, academic_year_id, section_id, subject_id, staff_id, role, source)
SELECT school_id, academic_year_id, section_id, subject_id, staff_id,
       CASE WHEN rn = 1 THEN 'primary' ELSE 'co-teacher' END, 'subject-mapping'
  FROM ranked
ON CONFLICT DO NOTHING
"""

IMPORT_TIMETABLE = r"""
WITH t AS (
    SELECT ts.school_id, ts.section_id, ts.subject_id, ts.teacher_id AS staff_id, count(*) AS periods
      FROM timetable_slots ts
     WHERE ts.teacher_id IS NOT NULL AND ts.subject_id IS NOT NULL AND NOT ts.is_break
     GROUP BY 1, 2, 3, 4
), ranked AS (
    SELECT t.*, row_number() OVER (PARTITION BY section_id, subject_id ORDER BY periods DESC, staff_id) AS rn
      FROM t
)
INSERT INTO teaching_assignments (school_id, academic_year_id, section_id, subject_id, staff_id, role, periods_per_week, source)
SELECT r.school_id, c.academic_year_id, r.section_id, r.subject_id, r.staff_id,
       CASE WHEN r.rn = 1 AND NOT EXISTS (
           SELECT 1 FROM teaching_assignments ta
            WHERE ta.section_id = r.section_id AND ta.subject_id = r.subject_id
              AND ta.role = 'primary' AND ta.to_date IS NULL
       ) THEN 'primary' ELSE 'co-teacher' END,
       r.periods, 'timetable'
  FROM ranked r
  JOIN sections se ON se.id = r.section_id
  JOIN classes c ON c.id = se.class_id
ON CONFLICT DO NOTHING
"""


def upgrade() -> None:
    op.execute(DDL)
    op.execute("SELECT tenant_rls_policy('teaching_assignments')")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON teaching_assignments TO skolar_app")
    for ddl in INDEXES:
        op.execute(ddl)
    op.execute(IMPORT_MAPPING)
    op.execute(IMPORT_TIMETABLE)
    # A teacher already imported from the mapping keeps that row; the timetable
    # tells us how many periods they actually have.
    op.execute("""
        UPDATE teaching_assignments ta SET periods_per_week = c.n
          FROM (SELECT section_id, subject_id, teacher_id, count(*) AS n FROM timetable_slots
                 WHERE teacher_id IS NOT NULL AND subject_id IS NOT NULL AND NOT is_break GROUP BY 1, 2, 3) c
         WHERE ta.periods_per_week IS NULL AND ta.section_id = c.section_id
           AND ta.subject_id = c.subject_id AND ta.staff_id = c.teacher_id
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS teaching_assignments CASCADE")
