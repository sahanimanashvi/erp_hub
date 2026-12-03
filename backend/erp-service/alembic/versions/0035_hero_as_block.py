"""Move the site-wide hero into a hero block on each home page.

The banner used to be template chrome: markup inside each of the six templates,
fed by ``site_settings.content`` keys under ``hero.*``. One hero for the whole
site, rendered whether you wanted it or not, with nothing in the data to select
or delete. It is now an ordinary block on the page — per page, removable, and
switchable between the template's own design and the carousel/split layouts.

This carries every school across. The block lands on the **home page only**,
because that is the only page whose banner was ever driven by ``hero.*``; other
pages rendered the same markup with their own title, and still do when they have
no hero block of their own.

``hero.*`` keys are removed from site content in the same step. Leaving them
would mean two places claiming to hold the banner, which is the exact confusion
this migration exists to end. The downgrade puts them back.

Revision ID: 0035_hero_as_block
Revises: 0034_site_page_sections
"""
from __future__ import annotations

import json
import uuid

import sqlalchemy as sa
from alembic import op

revision = "0035_hero_as_block"
down_revision = "0034_site_page_sections"
branch_labels = None
depends_on = None


# Deliberately inlined rather than imported from app.site_templates: a migration
# has to keep running against the code as it will be years from now, and that
# helper is free to change shape. This is the mapping as of this revision.
def _to_block(site_content: dict) -> dict:
    """The "hero.*" half of a site's content, in hero-block shape."""
    out: dict = {}
    slides: list[dict] = []
    for key, value in (site_content or {}).items():
        if not key.startswith("hero."):
            continue
        name = key[len("hero."):]
        if name == "badge":
            out.setdefault("eyebrow", value)
        elif name == "image":
            if value:
                slides.insert(0, {"image": value, "caption": ""})
        elif name == "gallery":
            for row in value if isinstance(value, list) else []:
                if isinstance(row, dict):
                    slides.append({"image": row.get("image", ""), "caption": row.get("caption", "")})
        else:
            out[name] = value
    if slides:
        out["slides"] = slides
    return out


def _strip_hero(site_content: dict) -> dict:
    return {k: v for k, v in (site_content or {}).items() if not k.startswith("hero.")}


def upgrade() -> None:
    conn = op.get_bind()
    rows = conn.execute(sa.text("""
        select ss.school_id, ss.content, ss.published_content
        from site_settings ss
    """)).mappings().all()

    for row in rows:
        school_id = row["school_id"]
        # Only clear a column once its banner is safely somewhere else. Clearing
        # unconditionally would delete a school's authored copy in every case
        # this loop declines to migrate — most importantly the one where a hero
        # block already exists, which is exactly the school that has been using
        # the feature most.
        moved = {"content": False, "published_content": False}
        for column, source in (("content", row["content"]), ("published_content", row["published_content"])):
            content = source or {}
            if isinstance(content, str):
                content = json.loads(content)
            block_content = _to_block(content)
            if not block_content:
                moved[column] = True  # nothing there to lose
                continue

            # The draft's hero goes on the draft sections, the published one on
            # the published sections, so publishing state is preserved exactly.
            page_col = "sections" if column == "content" else "published_sections"
            home = conn.execute(sa.text(f"""
                select id, {page_col} as secs from site_pages
                where school_id = :sid and is_home limit 1
            """), {"sid": school_id}).mappings().first()
            if home is None:
                continue

            secs = home["secs"] or []
            if isinstance(secs, str):
                secs = json.loads(secs)
            # Idempotent, and never displaces a hero a school has already built.
            # Their own block wins, and the old site-wide copy is left in place
            # rather than dropped — dead, but recoverable, which is the right way
            # round for content someone wrote.
            if any(isinstance(b, dict) and b.get("type") == "hero" for b in secs):
                continue

            block = {
                "id": f"s_{uuid.uuid4().hex[:8]}",
                "type": "hero",
                # The template's own design — this migration must not change how
                # a single site looks, only what can be done to it.
                "content": {**block_content, "layout": "banner"},
                "visible": True,
            }
            conn.execute(
                sa.text(f"update site_pages set {page_col} = :s where id = :id"),
                {"s": json.dumps([block, *secs]), "id": home["id"]},
            )
            moved[column] = True

        def _as_dict(v):
            if v is None:
                return None
            return v if isinstance(v, dict) else json.loads(v or "{}")

        if moved["content"]:
            conn.execute(
                sa.text("update site_settings set content = :c where school_id = :sid"),
                {"c": json.dumps(_strip_hero(_as_dict(row["content"]) or {})), "sid": school_id},
            )
        if moved["published_content"] and row["published_content"] is not None:
            conn.execute(
                sa.text("update site_settings set published_content = :p where school_id = :sid"),
                {"p": json.dumps(_strip_hero(_as_dict(row["published_content"]))), "sid": school_id},
            )


def downgrade() -> None:
    """Fold each home page's hero block back into site-wide content."""
    conn = op.get_bind()
    rows = conn.execute(sa.text("""
        select p.id, p.school_id, p.sections, p.published_sections
        from site_pages p where p.is_home
    """)).mappings().all()

    for row in rows:
        for page_col, settings_col in (("sections", "content"), ("published_sections", "published_content")):
            secs = row[page_col] or []
            if isinstance(secs, str):
                secs = json.loads(secs)
            hero = next((b for b in secs if isinstance(b, dict) and b.get("type") == "hero"), None)
            if hero is None:
                continue
            c = hero.get("content") or {}
            back = {}
            for key, value in c.items():
                if key == "layout":
                    continue
                if key == "slides":
                    first = (value or [{}])[0] if isinstance(value, list) else {}
                    if first.get("image"):
                        back["hero.image"] = first["image"]
                    continue
                back[f"hero.{key}"] = value
            existing = conn.execute(
                sa.text(f"select {settings_col} as c from site_settings where school_id = :sid"),
                {"sid": row["school_id"]},
            ).scalar()
            if isinstance(existing, str):
                existing = json.loads(existing)
            merged = {**(existing or {}), **back}
            conn.execute(
                sa.text(f"update site_settings set {settings_col} = :c where school_id = :sid"),
                {"c": json.dumps(merged), "sid": row["school_id"]},
            )
            rest = [b for b in secs if not (isinstance(b, dict) and b.get("type") == "hero")]
            conn.execute(
                sa.text(f"update site_pages set {page_col} = :s where id = :id"),
                {"s": json.dumps(rest), "id": row["id"]},
            )
