"""Library module — books catalogue + issue/return loans with fines.

Revision ID: 0023_library
Revises: 0022_transport
Create Date: 2026-08-08
"""
from alembic import op

revision = "0023_library"
down_revision = "0022_transport"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS library_books (
            id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id        uuid NOT NULL,
            title            varchar(256) NOT NULL,
            author           varchar(200),
            isbn             varchar(32),
            category         varchar(64),
            total_copies     integer NOT NULL DEFAULT 1,
            available_copies integer NOT NULL DEFAULT 1,
            created_at       timestamptz NOT NULL DEFAULT now(),
            updated_at       timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_library_books_school ON library_books (school_id)")
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS library_loans (
            id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            school_id    uuid NOT NULL,
            book_id      uuid NOT NULL,
            student_id   uuid NOT NULL,
            student_name varchar(256),
            issued_at    date NOT NULL DEFAULT current_date,
            due_date     date,
            returned_at  date,
            fine_amount  integer NOT NULL DEFAULT 0,
            status       varchar(16) NOT NULL DEFAULT 'issued',
            created_at   timestamptz NOT NULL DEFAULT now(),
            updated_at   timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_library_loans_student ON library_loans (student_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_library_loans_book ON library_loans (book_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS library_loans")
    op.execute("DROP TABLE IF EXISTS library_books")
