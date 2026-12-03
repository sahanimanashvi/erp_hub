"""Load a board's published chapter index into the bank's taxonomy.

    cd ERP_SMS/backend/content-service
    python -m app.index_importer                    # every LMS-Content/index/*/*/master/*.json
    python -m app.index_importer path/to/index.json
    python -m app.index_importer --dry-run          # say what would change, write nothing

An index file (``LMS-Content/index/<board>/<session>/master/``) is the board's own
chapter list -- class, subject, book, chapter -- with no content behind it. It fills
``offerings``, ``books`` and ``chapters`` only. Topics are the 4-8 concepts a chapter
is taught in (ARCHITECTURE.md "Topics are the unit everything hangs off"); an index
whose ``index_granularity`` is ``chapter_as_topic`` names one topic per chapter, which
is the chapter again, not those concepts, so ``topics`` is left to the generation
pipeline and to bundles.

Re-running is safe. A chapter is matched by its code, so a second run of a corrected
index updates the printed number and the title in place and nothing is duplicated. It
never writes ``session_from`` again (that is when the chapter entered the syllabus) and
never touches ``summary``, ``weightage`` or ``periods``, which reviewers fill in. A
chapter the bank holds and the index no longer lists is reported, not retired: closing
a chapter ends the assignments that resolve through it, so a person decides it.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
import unicodedata
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from app.importer import LMS, ROOT, _j, _taxonomy
from app.settings import get_settings

# ─── codes ───────────────────────────────────────────────────────────────────

# Devanagari romanised for chapter codes (Hindi readers, classes 1-2). Codes are
# identity and have to be ASCII, so "मीना का परिवार" becomes mina-ka-parivar; the
# title keeps the Devanagari under "hi". Long vowels fold onto the short Latin
# letter -- this spells a code, not a pronunciation.
_CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "ny",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "ळ": "l", "व": "v",
    "श": "sh", "ष": "sh", "स": "s", "ह": "h",
    "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f",
}
_VOWELS = {"अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u", "ऋ": "ri",
           "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o"}
_MATRAS = {"ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri",
           "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o"}
_VIRAMA, _NUKTA = "्", "़"
_SIGNS = {"ं": "n", "ँ": "n", "ः": "h"}


def _devanagari(ch: str) -> bool:
    return "\u0900" <= ch[0] <= "\u097f"


def romanise(s: str) -> str:
    """Devanagari to ASCII letters, enough to spell a code with."""
    out: list[str] = []
    pending_a = False  # a consonant was written and still carries its inherent "a"
    i = 0
    while i < len(s):
        ch = s[i]
        if i + 1 < len(s) and s[i + 1] == _NUKTA and ch + _NUKTA in _CONSONANTS:
            ch, i = ch + _NUKTA, i + 1
        if ch in _MATRAS:
            out.append(_MATRAS[ch])
            pending_a = False
        elif ch == _VIRAMA:
            pending_a = False
        elif ch == _NUKTA or ch == "ऽ":
            pass
        else:
            if pending_a:
                # Hindi drops the inherent vowel at the end of a word: the "a" is
                # written only when the word carries on. घर is ghar, not ghara.
                if _devanagari(ch):
                    out.append("a")
                pending_a = False
            if ch in _CONSONANTS:
                out.append(_CONSONANTS[ch])
                pending_a = True
            elif ch in _VOWELS:
                out.append(_VOWELS[ch])
            elif ch in _SIGNS:
                out.append(_SIGNS[ch])
            elif "०" <= ch <= "९":
                out.append(str(ord(ch) - ord("०")))
            else:
                out.append(ch)
        i += 1
    return "".join(out)


def slug(s: str) -> str:
    """A chapter or book slug: ASCII words joined by hyphens."""
    s = romanise(s).replace("’", "").replace("'", "")
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))
    return re.sub(r"-{2,}", "-", re.sub(r"[^A-Za-z0-9]+", "-", s)).strip("-").lower()


def _lang_of(title: str) -> str:
    return "hi" if any("ऀ" <= c <= "ॿ" for c in title) else "en"


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def subject_codes() -> dict[str, str]:
    """Every name a subject goes by, normalised, onto its code (taxonomy/subjects.json)."""
    out: dict[str, str] = {}
    for s in json.loads((LMS / "taxonomy" / "subjects.json").read_text(encoding="utf-8"))["subjects"]:
        for name in [s["code"], s["name"], *s.get("aliases", [])]:
            out[_norm(name)] = s["code"]
    return out


def board_codes() -> dict[str, str]:
    out: dict[str, str] = {}
    for b in json.loads((LMS / "taxonomy" / "boards.json").read_text(encoding="utf-8"))["boards"]:
        for name in [b["code"], b["name"], *b.get("aliases", [])]:
            out[_norm(name)] = b["code"]
    return out


# ─── reading an index ────────────────────────────────────────────────────────

def read_index(doc: dict) -> tuple[str, str, list[dict]]:
    """(board code, session, chapter rows) from one index file."""
    boards, subjects = board_codes(), subject_codes()
    board = boards.get(_norm(doc["board"]))
    if not board:
        raise SystemExit(f"index board {doc['board']!r} is in no taxonomy/boards.json alias")
    session = doc["academic_year"]
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}", session):
        raise SystemExit(f"academic_year {session!r} is not a session like 2026-27")

    unmapped, rows = set(), []
    for cls in doc["classes"]:
        for subj in cls["subjects"]:
            code = subjects.get(_norm(subj["subject"]))
            if not code:
                unmapped.add(subj["subject"])
                continue
            offering = f"{board}.{cls['class']}.{code}"
            book = subj.get("book_name") or None
            seen: dict[str, int] = {}
            for ch in subj["chapters"]:
                name = ch["chapter_name"].strip()
                s = slug(name) or f"ch-{ch['chapter_no']}"
                # Two chapters of one subject that spell the same code: keep the
                # first, number the rest, so neither overwrites the other.
                seen[s] = seen.get(s, 0) + 1
                if seen[s] > 1:
                    s = f"{s}-{seen[s]}"
                rows.append({
                    "offering": offering, "class_level": cls["class"], "subject": code,
                    "subject_title": subj["subject"], "book_name": book,
                    "code": f"{offering}.{s}", "position": ch["chapter_no"],
                    "titles": {_lang_of(name): name},
                })
    if unmapped:
        raise SystemExit("these index subjects match no code in taxonomy/subjects.json; add an "
                         "alias there and re-run:\n  " + "\n  ".join(sorted(unmapped)))
    return board, session, rows


# ─── writing it ──────────────────────────────────────────────────────────────

async def load_index(conn: AsyncConnection, doc: dict, *, dry_run: bool = False) -> dict:
    board, session, rows = read_index(doc)
    counts = {"offerings": 0, "books": 0, "inserted": 0, "updated": 0, "unchanged": 0}

    for offering in dict.fromkeys(r["offering"] for r in rows):
        mine = [r for r in rows if r["offering"] == offering]
        first = mine[0]
        # Two different things: the medium the subject is taught in, and the script
        # its name is written in. A Hindi reader is a Hindi-medium offering whose
        # title the index still spells "Hindi".
        medium = "hi" if first["subject"] == "hindi" else "en"
        if not dry_run:
            # || keeps a title another language already has: an offering titled
            # {"en": ..., "hi": ...} does not lose its Hindi to an English index.
            await conn.execute(text(
                "INSERT INTO offerings (code, board_code, class_level, subject_code, titles, languages) "
                "VALUES (:c, :b, :l, :s, CAST(:t AS jsonb), :langs) "
                "ON CONFLICT (code) DO UPDATE SET titles = offerings.titles || EXCLUDED.titles"),
                {"c": offering, "b": board, "l": first["class_level"], "s": first["subject"],
                 "t": _j({_lang_of(first["subject_title"]): first["subject_title"]}),
                 "langs": [medium]})
        counts["offerings"] += 1

        # The book the index names, unless the bank already has one for this subject:
        # a bundle's book is the real edition ("Mathematics - Textbook for Class X"),
        # and an index's generic "NCERT Mathematics" must not split a chapter list
        # across two books.
        book_code = None
        if first["book_name"]:
            existing = (await conn.execute(text(
                "SELECT code FROM books WHERE offering_code = :o ORDER BY code"), {"o": offering})).all()
            if len(existing) == 1:
                book_code = existing[0].code
            else:
                book_code = f"{offering}.{slug(first['book_name'])}"
                if not dry_run:
                    await conn.execute(text(
                        "INSERT INTO books (code, offering_code, title, publisher, lang, edition, official, "
                        "source_url) VALUES (:c, :o, :t, :p, :l, :e, true, :u) "
                        "ON CONFLICT (code) DO UPDATE SET title = :t, edition = :e, source_url = :u"),
                        {"c": book_code, "o": offering, "t": first["book_name"],
                         "p": doc.get("publisher", "NCERT"), "l": medium, "e": session,
                         "u": (doc.get("source_url")
                               or next((c.get("source_url") for c in doc["classes"]
                                        for s in c["subjects"] if s.get("source_url")), None))})
                counts["books"] += 1

        for r in mine:
            if dry_run:
                was = (await conn.execute(text(
                    "SELECT position, titles, status, book_code FROM chapters WHERE code = :c"),
                    {"c": r["code"]})).first()
                if was is None:
                    counts["inserted"] += 1
                elif ((was.position, {**(was.titles or {}), **r["titles"]}, was.status, was.book_code)
                      != (r["position"], was.titles or {}, "published", was.book_code or book_code)):
                    # The titles comparison is the merge the upsert below does: a
                    # chapter whose Hindi title the index does not carry keeps it,
                    # and is not a change.
                    counts["updated"] += 1
                else:
                    counts["unchanged"] += 1
                continue
            # session_from is when the chapter entered the syllabus, so it is written
            # once; summary, weightage and periods are a reviewer's and never cleared.
            row = (await conn.execute(text(
                "INSERT INTO chapters (code, offering_code, book_code, position, titles, session_from, status) "
                "VALUES (:c, :o, :b, :p, CAST(:t AS jsonb), :sf, 'published') "
                "ON CONFLICT (code) DO UPDATE SET position = EXCLUDED.position, "
                "titles = chapters.titles || EXCLUDED.titles, "
                "book_code = COALESCE(chapters.book_code, EXCLUDED.book_code), "
                "status = 'published', updated_at = now() "
                "WHERE (chapters.position, chapters.titles, chapters.status) IS DISTINCT FROM "
                "      (EXCLUDED.position, chapters.titles || EXCLUDED.titles, 'published') "
                "   OR chapters.book_code IS NULL "
                "RETURNING (xmax = 0) AS inserted"),
                {"c": r["code"], "o": r["offering"], "b": book_code, "p": r["position"],
                 "t": _j(r["titles"]), "sf": session})).first()
            if row is None:
                counts["unchanged"] += 1
            else:
                counts["inserted" if row.inserted else "updated"] += 1

    # A chapter the bank holds in an offering this index covers, that the index no
    # longer lists: reported for a person, never retired here.
    dropped = (await conn.execute(text(
        "SELECT code FROM chapters WHERE offering_code = ANY(:o) AND NOT (code = ANY(:c)) "
        "AND status <> 'retired' ORDER BY code"),
        {"o": list(dict.fromkeys(r["offering"] for r in rows)), "c": [r["code"] for r in rows]})).all()
    counts["not_in_index"] = len(dropped)
    if dropped:
        print("  in the bank but not in this index (left as they are): "
              + ", ".join(r.code for r in dropped), file=sys.stderr)
    return counts


async def main(paths: list[Path], *, dry_run: bool = False) -> int:
    url = get_settings().content_database_url
    if not url:
        print("CONTENT_DATABASE_URL is not set: nothing to import into", file=sys.stderr)
        return 1
    engine = create_async_engine(url)
    try:
        async with engine.begin() as conn:
            await conn.execute(text("SET LOCAL search_path = content, public"))
            await conn.execute(text("SELECT set_config('app.bypass_rls', 'on', true)"))
            if not dry_run:
                await _taxonomy(conn)
            for path in paths:
                counts = await load_index(conn, json.loads(path.read_text(encoding="utf-8")), dry_run=dry_run)
                name = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
                print(f"{name}: " + ", ".join(f"{v} {k}" for k, v in counts.items()))
            if dry_run:
                raise _Rollback
    except _Rollback:
        print("--dry-run: nothing was written")
    finally:
        await engine.dispose()
    return 0


class _Rollback(Exception):
    """Ends the transaction without committing (--dry-run)."""


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("paths", nargs="*", type=Path, help="index files (default: every master index)")
    ap.add_argument("--dry-run", action="store_true", help="say what would change, write nothing")
    args = ap.parse_args()
    files = [p.resolve() for p in args.paths] or sorted((LMS / "index").glob("*/*/master/*.json"))
    if not files:
        sys.exit("no index files found under LMS-Content/index/")
    sys.exit(asyncio.run(main(files, dry_run=args.dry_run)))
