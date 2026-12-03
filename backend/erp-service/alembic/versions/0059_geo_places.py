"""Where pincodes and towns are on the map, for the admissions catchment map.

  geo_places  a place key ("pin:560001" or "city:mysuru") and its coordinates, as
              OpenStreetMap's geocoder returned them (or that it found nothing)

Public geography, the same for every school, so it is shared and not tenant-scoped.
Filled a few places at a time (the geocoder allows one request a second) and kept,
so a place is looked up once.

Revision ID: 0059_geo_places
Revises: 0058_admission_campaigns
Create Date: 2026-10-13
"""
from alembic import op

revision = "0059_geo_places"
down_revision = "0058_admission_campaigns"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS geo_places (
            key varchar(140) PRIMARY KEY,
            lat double precision,
            lng double precision,
            label varchar(300),
            found boolean NOT NULL DEFAULT false,
            looked_up_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS geo_places")
