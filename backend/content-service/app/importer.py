"""Load chapter bundles (LMS-Content/formats/bundle.schema.json) into the bank.

    cd ERP_SMS/backend/content-service
    python -m app.importer                      # every bundle under LMS-Content/bundles/
    python -m app.importer path/to/chapter.json

Run it after validating (LMS-Content/tools/validate.py). It upserts the board and
subject codes, the offering, book, chapter and topics, then the items by id. An
item a reviewer has already acted on (published, retired) or one written back
from a served miss is never overwritten by a bundle; a bundle item whose content
is already live under another id is skipped.
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from app.bank import content_hash, search_text
from app.settings import get_settings

ROOT = Path(__file__).resolve().parents[4]
LMS = ROOT / "LMS-Content"
_QUESTION_COLS = ("qtype", "difficulty", "bloom", "marks")
_AUTO = {"mcq", "multi_select", "true_false", "assertion_reason", "numeric", "fill_blank", "match"}


async def _taxonomy(conn: AsyncConnection) -> None:
    boards = json.loads((LMS / "taxonomy" / "boards.json").read_text(encoding="utf-8"))["boards"]
    for i, b in enumerate(boards):
        await conn.execute(text(
            "INSERT INTO boards (code, name, kind, aliases, position) VALUES (:c, :n, :k, :a, :p) "
            "ON CONFLICT (code) DO UPDATE SET name = :n, kind = :k, aliases = :a, position = :p"),
            {"c": b["code"], "n": b["name"], "k": b.get("kind", "school"), "a": b.get("aliases", []), "p": i})
    subjects = json.loads((LMS / "taxonomy" / "subjects.json").read_text(encoding="utf-8"))["subjects"]
    for s in subjects:
        await conn.execute(text(
            "INSERT INTO subjects (code, name, aliases) VALUES (:c, :n, :a) "
            "ON CONFLICT (code) DO UPDATE SET name = :n, aliases = :a"),
            {"c": s["code"], "n": s["name"], "a": s.get("aliases", [])})


def _j(v) -> str:
    return json.dumps(v, ensure_ascii=False)


async def load_bundle(conn: AsyncConnection, bundle: dict) -> dict:
    o, ch = bundle["offering"], bundle["chapter"]
    await conn.execute(text(
        "INSERT INTO offerings (code, board_code, class_level, subject_code, titles, languages) "
        "VALUES (:c, :b, :l, :s, CAST(:t AS jsonb), :langs) "
        "ON CONFLICT (code) DO UPDATE SET titles = EXCLUDED.titles, languages = EXCLUDED.languages"),
        {"c": o["code"], "b": o["board"], "l": o["class_level"], "s": o["subject"], "t": _j(o["titles"]),
         "langs": o.get("languages", ["en"])})
    book = bundle.get("book")
    if book:
        await conn.execute(text(
            "INSERT INTO books (code, offering_code, title, publisher, lang, edition, official, source_url) "
            "VALUES (:c, :o, :t, :p, :l, :e, :off, :u) ON CONFLICT (code) DO UPDATE SET title = :t, "
            "edition = :e, source_url = :u"),
            {"c": book["code"], "o": o["code"], "t": book["title"], "p": book["publisher"],
             "l": book.get("lang", "en"), "e": book.get("edition"), "off": book.get("official", False),
             "u": book.get("source_url")})
    chapter_id = (await conn.execute(text(
        "INSERT INTO chapters (id, code, offering_code, book_code, position, titles, summary, weightage, periods, "
        "session_from, session_to, status) VALUES (:id, :c, :o, :b, :p, CAST(:t AS jsonb), :s, :w, :per, :sf, "
        ":st, :status) ON CONFLICT (code) DO UPDATE SET position = :p, titles = EXCLUDED.titles, summary = :s, "
        "weightage = :w, periods = :per, session_to = :st, updated_at = now() RETURNING id"),
        {"id": ch["id"], "c": ch["code"], "o": o["code"], "b": book["code"] if book else None,
         "p": ch["position"], "t": _j(ch["titles"]), "s": ch.get("summary"), "w": ch.get("weightage"),
         "per": ch.get("periods"), "sf": ch["session_from"], "st": ch.get("session_to"),
         "status": ch.get("status", "draft")})).scalar_one()

    topic_ids: dict[str, object] = {}
    for t in bundle.get("topics", []):
        topic_ids[t["code"]] = (await conn.execute(text(
            "INSERT INTO topics (id, code, chapter_id, position, titles, learning_objectives, prerequisites, "
            "session_from, session_to, status) VALUES (:id, :c, :ch, :p, CAST(:t AS jsonb), CAST(:lo AS jsonb), "
            ":pre, :sf, :st, :status) ON CONFLICT (code) DO UPDATE SET position = :p, titles = EXCLUDED.titles, "
            "learning_objectives = EXCLUDED.learning_objectives, prerequisites = :pre, session_to = :st "
            "RETURNING id"),
            {"id": t["id"], "c": t["code"], "ch": chapter_id, "p": t["position"], "t": _j(t["titles"]),
             "lo": _j(t.get("learning_objectives", [])), "pre": t.get("prerequisites", []),
             "sf": t.get("session_from", ch["session_from"]), "st": t.get("session_to"),
             "status": t.get("status", "draft")})).scalar_one()

    counts = {"inserted": 0, "updated": 0, "kept": 0, "duplicate": 0}
    for item in bundle.get("items", []):
        kind, body = item["kind"], item["body"]
        h = content_hash(kind, body)
        clash = (await conn.execute(text(
            "SELECT id FROM items WHERE content_hash = :h AND status <> 'retired' AND id <> :id"),
            {"h": h, "id": item["id"]})).first()
        if clash is not None:
            counts["duplicate"] += 1
            continue
        q = {k: body.get(k) if kind == "question" else None for k in _QUESTION_COLS}
        q["qtype"] = body.get("type") if kind == "question" else None
        params = {
            "id": item["id"], "kind": kind, "chapter": chapter_id,
            "topic": topic_ids.get(item["topic"]) if item.get("topic") else None,
            "lang": item["lang"], "vg": item.get("variant_group") or item["id"],
            "sv": item["schema_version"], "body": _j(body), **q,
            "auto": kind == "question" and q["qtype"] in _AUTO,
            "status": item["status"], "origin": item["origin"], "source": _j(item.get("source", {"type": "original"})),
            "license": item.get("license", "skolar"), "hash": h, "search": search_text(kind, body),
            "version": item.get("version", 1), "supersedes": item.get("supersedes"),
        }
        row = (await conn.execute(text(
            "INSERT INTO items (id, kind, chapter_id, topic_id, lang, variant_group, schema_version, body, qtype, "
            "difficulty, bloom, marks, auto_checkable, status, origin, source, license, content_hash, search_text, "
            "version, supersedes) VALUES (:id, :kind, :chapter, :topic, :lang, :vg, :sv, CAST(:body AS jsonb), "
            ":qtype, :difficulty, :bloom, :marks, :auto, :status, :origin, CAST(:source AS jsonb), :license, "
            ":hash, :search, :version, :supersedes) "
            "ON CONFLICT (id) DO UPDATE SET topic_id = EXCLUDED.topic_id, body = EXCLUDED.body, "
            "qtype = EXCLUDED.qtype, difficulty = EXCLUDED.difficulty, bloom = EXCLUDED.bloom, "
            "marks = EXCLUDED.marks, auto_checkable = EXCLUDED.auto_checkable, status = EXCLUDED.status, "
            "source = EXCLUDED.source, content_hash = EXCLUDED.content_hash, search_text = EXCLUDED.search_text, "
            "updated_at = now() "
            "WHERE items.status IN ('draft', 'in_review') AND items.origin <> 'served_miss' "
            "AND items.content_hash <> EXCLUDED.content_hash "
            "RETURNING (xmax = 0) AS inserted"), params)).first()
        if row is None:
            counts["kept"] += 1
        else:
            counts["inserted" if row.inserted else "updated"] += 1
        await conn.execute(text("INSERT INTO item_stats (item_id) VALUES (:i) ON CONFLICT DO NOTHING"),
                           {"i": item["id"]})
        for extra in item.get("extra_topics", []):
            if extra in topic_ids:
                await conn.execute(text(
                    "INSERT INTO item_topics (item_id, topic_id) VALUES (:i, :t) ON CONFLICT DO NOTHING"),
                    {"i": item["id"], "t": topic_ids[extra]})
    return counts


async def main(paths: list[Path]) -> int:
    url = get_settings().content_database_url
    if not url:
        print("CONTENT_DATABASE_URL is not set: nothing to import into", file=sys.stderr)
        return 1
    engine = create_async_engine(url)
    try:
        async with engine.begin() as conn:
            await conn.execute(text("SET LOCAL search_path = content, public"))
            await conn.execute(text("SELECT set_config('app.bypass_rls', 'on', true)"))
            await _taxonomy(conn)
            for path in paths:
                counts = await load_bundle(conn, json.loads(path.read_text(encoding="utf-8")))
                print(f"{path.relative_to(ROOT) if path.is_relative_to(ROOT) else path}: "
                      + ", ".join(f"{v} {k}" for k, v in counts.items()))
    finally:
        await engine.dispose()
    return 0


if __name__ == "__main__":
    args = [Path(a).resolve() for a in sys.argv[1:]]
    sys.exit(asyncio.run(main(args or sorted((LMS / "bundles").rglob("*.json")))))
