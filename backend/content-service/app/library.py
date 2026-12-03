"""The shared library: the syllabus index, and the notes a school reads from it.

This is the half of the bank that schools see directly, as opposed to the half
the tutor reasons over. Two things come out of it:

* **The syllabus index** — board, class, subject, chapter, topic. It is already
  the bank's taxonomy, so a school that is mapped to a board does not type its
  own chapter list for every class: one bank serves every school.
* **Notes** — the structured ``notes`` items generated for a chapter, and the
  files a platform reviewer uploaded for it (``content.resources``: the NCERT
  chapter PDF, a board's notes, a syllabus).

Everything here is platform content with no school data in it, so none of it is
tenant-scoped. What a *particular* school uploaded for its own class stays in
the ERP's course_materials, which is tenant-scoped and untouched by this.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app import bank, match

# How close a subject name has to be to a bank subject before it is worth
# offering as a guess, and how far clear of the runner-up. A false positive here
# shows a class another subject's syllabus, which is far worse than the one
# click it saves, so the bar is high and nothing matched this way is ever
# applied without a person confirming it (see match_subjects).
_FUZZY_MIN = 0.80
_FUZZY_MARGIN = 0.15


def _title(titles: dict | None, lang: str) -> str:
    """A title in the caller's language, falling back to English then anything."""
    t = titles or {}
    return t.get(lang) or t.get("en") or next(iter(t.values()), "")


# ─── the syllabus index ──────────────────────────────────────────────────────

async def boards(db: AsyncSession) -> list[dict]:
    rows = (await db.execute(text(
        "SELECT code, name, kind, aliases FROM boards ORDER BY position, name"))).all()
    return [{"code": r.code, "name": r.name, "kind": r.kind, "aliases": list(r.aliases or [])} for r in rows]


async def classes(db: AsyncSession, *, board: str) -> list[int]:
    """The classes this board has any published chapter for."""
    rows = (await db.execute(text(
        "SELECT DISTINCT o.class_level FROM offerings o "
        "JOIN chapters c ON c.offering_code = o.code AND c.status <> 'retired' "
        "WHERE o.board_code = :b ORDER BY 1"), {"b": board})).all()
    return [r.class_level for r in rows]


async def offerings_for(db: AsyncSession, *, board: str, class_levels: Sequence[int],
                        lang: str = "en") -> dict[tuple[int, str], dict]:
    """(class level, subject code) -> the offering, for several classes at once.

    Only offerings that actually have a live chapter: an offering the bank lists
    but has written nothing for is not something to point a school at. That rule
    is written here alone — ``subjects`` and ``match_subjects`` both read it from
    here rather than repeating the HAVING.
    """
    if not class_levels:
        return {}
    rows = (await db.execute(text(
        "SELECT o.code, o.class_level, o.subject_code, o.titles, o.languages, "
        "       count(c.id) FILTER (WHERE c.status <> 'retired') AS chapters "
        "FROM offerings o LEFT JOIN chapters c ON c.offering_code = o.code "
        "WHERE o.board_code = :b AND o.class_level = ANY(:l) "
        "GROUP BY o.code, o.class_level, o.subject_code, o.titles, o.languages "
        "HAVING count(c.id) FILTER (WHERE c.status <> 'retired') > 0 "
        "ORDER BY o.titles->>'en'"), {"b": board, "l": list(dict.fromkeys(class_levels))})).all()
    return {(r.class_level, r.subject_code): {
        "offering": r.code, "subject": r.subject_code, "title": _title(r.titles, lang),
        "languages": list(r.languages or []), "chapters": r.chapters} for r in rows}


async def subjects(db: AsyncSession, *, board: str, class_level: int, lang: str = "en") -> list[dict]:
    """The subjects the bank covers for one board and class, with their chapter counts."""
    found = await offerings_for(db, board=board, class_levels=[class_level], lang=lang)
    return sorted(found.values(), key=lambda s: s["title"])


async def _fuzzy_subject(db: AsyncSession, name: str) -> str | None:
    """The bank subject a name probably means, when no alias matches it exactly.

    Dice overlap of content words against each subject's name and aliases, which
    catches "Mathematics-I" and leaves "Computer Science" well clear of
    "Science". Deliberately not character-level: a transposed letter is cheap to
    fix by hand, and a wrong syllabus shown to a class is not.
    """
    want = match.tokens(name)
    if not want:
        return None
    rows = (await db.execute(text("SELECT code, name, aliases FROM subjects"))).all()
    scored = sorted(
        ((match.best_text_score(want, [r.name, *(r.aliases or [])]), r.code) for r in rows),
        reverse=True)
    if not scored or scored[0][0] < _FUZZY_MIN:
        return None
    runner_up = scored[1][0] if len(scored) > 1 else 0.0
    return scored[0][1] if scored[0][0] - runner_up >= _FUZZY_MARGIN else None


async def match_subjects(db: AsyncSession, *, board: str, items: Sequence[dict],
                         lang: str = "en") -> dict:
    """Which bank offering each of a school's free-text subject names is.

    The school's names are its own ("Maths", "सामाजिक विज्ञान"); the bank's
    aliases are what connects them. Each item carries an opaque ``key`` the
    caller lines its own rows up by — never a school id, because nothing here
    is allowed to learn whose subjects these are.

    ``confidence`` is "exact" when an alias matched and "fuzzy" when only
    _fuzzy_subject did. Only "exact" is safe to apply without a person.
    """
    board_code = (await bank.alias_index(db, "boards")).get(bank._norm(board))
    if not board_code:
        return {"board": None, "matches": [
            {"key": i.get("key"), "offering": None, "subject": None, "title": None,
             "chapters": 0, "confidence": None, "reason": "unknown_board"} for i in items]}

    aliases = await bank.alias_index(db, "subjects")
    levels = [i["class_level"] for i in items if i.get("class_level")]
    found = await offerings_for(db, board=board_code, class_levels=levels, lang=lang)

    matches = []
    for item in items:
        out = {"key": item.get("key"), "offering": None, "subject": None, "title": None,
               "chapters": 0, "confidence": None, "reason": None}
        code = aliases.get(bank._norm(item["name"]))
        if code:
            out["confidence"] = "exact"
        else:
            code = await _fuzzy_subject(db, item["name"])
            out["confidence"] = "fuzzy" if code else None
        if not code:
            out["reason"] = "unknown_subject"
            matches.append(out)
            continue
        out["subject"] = code
        offering = found.get((item["class_level"], code))
        if offering is None:
            # The bank knows the subject but teaches it in other classes, or has
            # the offering with nothing written for it. Say which.
            out["reason"] = "not_offered"
        else:
            out.update(offering=offering["offering"], title=offering["title"],
                       chapters=offering["chapters"])
        matches.append(out)
    return {"board": board_code, "matches": matches}


async def offerings_status(db: AsyncSession, *, codes: Sequence[str]) -> dict[str, str]:
    """Each offering code as "ok", "empty" (no live chapter) or "unknown".

    What a write validates against, so a mapping can never point at something
    the bank does not serve.
    """
    wanted = list(dict.fromkeys(codes))
    if not wanted:
        return {}
    rows = (await db.execute(text(
        "SELECT o.code, count(c.id) FILTER (WHERE c.status <> 'retired') AS chapters "
        "FROM offerings o LEFT JOIN chapters c ON c.offering_code = o.code "
        "WHERE o.code = ANY(:codes) GROUP BY o.code"), {"codes": wanted})).all()
    live = {r.code: r.chapters for r in rows}
    return {code: ("ok" if live.get(code) else "empty" if code in live else "unknown")
            for code in wanted}


async def syllabus(db: AsyncSession, *, offering: str, lang: str = "en") -> dict | None:
    """One subject's whole index: its chapters in order, each with its topics.

    This is what a school would otherwise enter by hand, once per class per year.
    """
    off = (await db.execute(text(
        "SELECT o.code, o.board_code, o.class_level, o.titles, b.name AS board_name "
        "FROM offerings o JOIN boards b ON b.code = o.board_code WHERE o.code = :o"),
        {"o": offering})).first()
    if off is None:
        return None
    chapters = (await db.execute(text(
        "SELECT id, code, position, titles, summary, weightage, periods, session_from, session_to "
        "FROM chapters WHERE offering_code = :o AND status <> 'retired' ORDER BY position"),
        {"o": offering})).all()
    topics = (await db.execute(text(
        "SELECT t.chapter_id, t.code, t.position, t.titles FROM topics t "
        "JOIN chapters c ON c.id = t.chapter_id "
        "WHERE c.offering_code = :o AND t.status <> 'retired' ORDER BY t.position"),
        {"o": offering})).all()
    by_chapter: dict[Any, list] = {}
    for t in topics:
        by_chapter.setdefault(t.chapter_id, []).append(
            {"code": t.code, "position": t.position, "title": _title(t.titles, lang)})
    return {
        "offering": off.code,
        "board": {"code": off.board_code, "name": off.board_name},
        "class_level": off.class_level,
        "subject": _title(off.titles, lang),
        "chapters": [{
            "id": str(c.id), "code": c.code, "position": c.position,
            "title": _title(c.titles, lang), "summary": c.summary,
            "weightage": c.weightage, "periods": c.periods,
            "session": c.session_from if not c.session_to else f"{c.session_from}..{c.session_to}",
            "topics": by_chapter.get(c.id, []),
        } for c in chapters],
    }


# ─── notes ───────────────────────────────────────────────────────────────────

# A teacher sees everything; a student never sees the teacher's copy.
def _audiences(role: str) -> tuple[str, ...]:
    return ("both", "student") if role == "student" else ("both", "student", "teacher")


async def chapter_notes(db: AsyncSession, *, chapter_id: str, role: str, lang: str = "en") -> list[dict]:
    """The structured notes items written for one chapter (kind = 'notes')."""
    rows = (await db.execute(text(
        "SELECT id, lang, body, status, updated_at FROM items "
        "WHERE chapter_id = :c AND kind = 'notes' AND status IN ('published', 'in_review') "
        "AND lang = :lang ORDER BY updated_at DESC"),
        {"c": chapter_id, "lang": lang})).all()
    return [{"id": str(r.id), "lang": r.lang, "status": r.status, "body": r.body,
             "updated_at": r.updated_at.isoformat()} for r in rows]


async def resources(db: AsyncSession, *, offering: str, chapter_id: str | None, role: str,
                    lang: str | None = None) -> list[dict]:
    """The uploaded files for a subject, or for one chapter of it.

    With no chapter, the subject-wide files (``chapter_id IS NULL``) come back —
    the syllabus document, a whole-book PDF. With one, that chapter's files.
    """
    sql = ("SELECT r.id, r.title, r.description, r.lang, r.resource_kind, r.source, r.audience, "
           "       r.mime, r.size_bytes, r.file_name, r.position, r.created_at, "
           "       r.chapter_id, c.code AS chapter_code, c.titles AS chapter_titles "
           "FROM resources r LEFT JOIN chapters c ON c.id = r.chapter_id "
           "WHERE r.offering_code = :o AND r.status = 'published' "
           "AND r.audience = ANY(:aud) ")
    params: dict[str, Any] = {"o": offering, "aud": list(_audiences(role))}
    if chapter_id is None:
        sql += "AND r.chapter_id IS NULL "
    else:
        sql += "AND r.chapter_id = :c "
        params["c"] = chapter_id
    if lang:
        sql += "AND r.lang = :lang "
        params["lang"] = lang
    sql += "ORDER BY r.position, r.created_at"
    rows = (await db.execute(text(sql), params)).all()
    return [{
        "id": str(r.id), "title": r.title, "description": r.description, "lang": r.lang,
        "kind": r.resource_kind, "source": r.source, "audience": r.audience,
        "mime": r.mime, "size_bytes": r.size_bytes, "file_name": r.file_name,
        "chapter": {"id": str(r.chapter_id), "code": r.chapter_code,
                    "title": _title(r.chapter_titles, lang or "en")} if r.chapter_id else None,
        "created_at": r.created_at.isoformat(),
    } for r in rows]


async def resource_file(db: AsyncSession, *, resource_id: str, role: str) -> dict | None:
    """The row behind a download, or None when it is not this caller's to read."""
    row = (await db.execute(text(
        "SELECT id, storage_ref, mime, file_name, size_bytes, audience, status FROM resources "
        "WHERE id = :i"), {"i": resource_id})).first()
    if row is None or row.status != "published" or row.audience not in _audiences(role):
        return None
    return {"storage_ref": row.storage_ref, "mime": row.mime, "file_name": row.file_name,
            "size_bytes": row.size_bytes}


# ─── writes (platform reviewer only) ─────────────────────────────────────────

async def create_resource(db: AsyncSession, *, offering: str, chapter_id: str | None, topic_id: str | None,
                          title: str, description: str | None, lang: str, resource_kind: str, source: str,
                          audience: str, storage_ref: str, mime: str, size_bytes: int, sha256: str,
                          file_name: str, uploaded_by: str | None) -> dict:
    row = (await db.execute(text(
        "INSERT INTO resources (offering_code, chapter_id, topic_id, title, description, lang, "
        "  resource_kind, source, audience, storage_ref, mime, size_bytes, sha256, file_name, uploaded_by) "
        "VALUES (:o, :c, :t, :title, :d, :lang, :k, :src, :aud, :ref, :mime, :size, :sha, :fn, :by) "
        "RETURNING id, created_at"),
        {"o": offering, "c": chapter_id, "t": topic_id, "title": title, "d": description, "lang": lang,
         "k": resource_kind, "src": source, "aud": audience, "ref": storage_ref, "mime": mime,
         "size": size_bytes, "sha": sha256, "fn": file_name,
         "by": uuid.UUID(uploaded_by) if uploaded_by else None})).first()
    await db.commit()
    return {"id": str(row.id), "created_at": row.created_at.isoformat()}


async def existing_sha(db: AsyncSession, *, sha256: str) -> str | None:
    """The live row already holding this file, if any — the upload is refused then."""
    row = (await db.execute(text(
        "SELECT id FROM resources WHERE sha256 = :s AND status <> 'retired'"), {"s": sha256})).first()
    return str(row.id) if row else None


async def retire_resource(db: AsyncSession, *, resource_id: str) -> str | None:
    """Take a file off the air. The bytes are deleted by the caller, not here."""
    row = (await db.execute(text(
        "UPDATE resources SET status = 'retired', updated_at = now() "
        "WHERE id = :i AND status <> 'retired' RETURNING storage_ref"), {"i": resource_id})).first()
    await db.commit()
    return row.storage_ref if row else None


async def admin_resources(db: AsyncSession, *, offering: str | None) -> list[dict]:
    """Every file a reviewer has uploaded, retired ones included."""
    sql = ("SELECT r.id, r.offering_code, r.title, r.resource_kind, r.source, r.audience, r.lang, "
           "       r.mime, r.size_bytes, r.file_name, r.status, r.created_at, c.code AS chapter_code "
           "FROM resources r LEFT JOIN chapters c ON c.id = r.chapter_id ")
    params: dict[str, Any] = {}
    if offering:
        sql += "WHERE r.offering_code = :o "
        params["o"] = offering
    sql += "ORDER BY r.created_at DESC LIMIT 500"
    rows = (await db.execute(text(sql), params)).all()
    return [{"id": str(r.id), "offering": r.offering_code, "title": r.title, "kind": r.resource_kind,
             "source": r.source, "audience": r.audience, "lang": r.lang, "mime": r.mime,
             "size_bytes": r.size_bytes, "file_name": r.file_name, "status": r.status,
             "chapter_code": r.chapter_code, "created_at": r.created_at.isoformat()} for r in rows]
