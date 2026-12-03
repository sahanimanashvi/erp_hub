"""Reads and writes on the content bank, for the tutor.

Bank first, then the model, then write back (LMS-Content/ARCHITECTURE.md). The
tutor asks here before it calls a model; on a miss it calls the model and sends
the answer back, stored as a ``candidate`` with ``origin = served_miss``.

A candidate is served to the next student straight away: the bank exists to
stop the same doubt being paid for twice. What keeps that safe is the flag: one
flag takes an unreviewed item off the air until a reviewer publishes or retires
it (``flag_limit_*`` in settings).
"""

from __future__ import annotations

import hashlib
import json
import re
import uuid
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app import match
from app.settings import get_settings

EMBED_MODEL = "text-embedding-3-small"
PROMPT_VERSION = "skolar-ai.tutor.board/1"
_LIVE = ("published", "in_review", "candidate")


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9ऀ-ൿ]+", " ", (s or "").lower()).strip()


def content_hash(kind: str, body: dict) -> str:
    raw = json.dumps({"kind": kind, "body": body}, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def search_text(kind: str, body: dict) -> str:
    """The words an item is found by: a question's stem, a doubt and its wordings."""
    if kind == "faq":
        return " ".join([body.get("question", ""), *body.get("paraphrases", [])])
    if kind == "question":
        return body.get("stem") or body.get("passage") or ""
    if kind == "lesson":
        return " ".join([(body.get("card") or {}).get("title", ""), body.get("chat", "")])
    if kind == "notes":
        return body.get("title", "")
    if kind == "worked_example":
        return body.get("problem", "")
    if kind == "misconception":
        return body.get("mistake", "")
    return ""


def _serveable(alias: str = "i", stats: str = "s") -> str:
    """SQL: an item that may be shown to a student now."""
    return (
        f"{alias}.status IN ('published', 'in_review', 'candidate') AND {alias}.owner_school_id IS NULL "
        f"AND COALESCE({stats}.flags, 0) < CASE WHEN {alias}.status = 'published' "
        f"THEN CAST(:flag_pub AS int) ELSE CAST(:flag_unrev AS int) END"
    )


def _flag_params() -> dict:
    s = get_settings()
    return {"flag_pub": s.flag_limit_published, "flag_unrev": s.flag_limit_unreviewed}


async def _bypass_rls(db: AsyncSession) -> None:
    # Platform rows (owner_school_id NULL) are written only by the bank itself.
    await db.execute(text("SELECT set_config('app.bypass_rls', 'on', true)"))


# ─── where a student is ──────────────────────────────────────────────────────
async def alias_index(db: AsyncSession, table: str) -> dict[str, str]:
    """Every name a board or subject goes by, normalised, onto its code.

    One query for the whole table, because the callers that matter ask about a
    school's whole subject list at once (``library.match_subjects``): matching
    127 names a row at a time was 127 scans of this table.

    First row wins a shared alias, which is the order ``_code_for`` returned in.
    """
    index: dict[str, str] = {}
    rows = (await db.execute(text(f"SELECT code, name, aliases FROM {table}"))).all()
    for code, label, aliases in rows:
        for key in {_norm(code), _norm(label), *(_norm(a) for a in aliases or [])}:
            index.setdefault(key, code)
    return index


async def _code_for(db: AsyncSession, table: str, name: str) -> str | None:
    return (await alias_index(db, table)).get(_norm(name))


async def resolve(db: AsyncSession, *, board: str, class_level: int, subject: str,
                  chapter: str) -> dict | None:
    """The bank's chapter for a school chapter, by board, class, subject and title."""
    board_code = await _code_for(db, "boards", board)
    subject_code = await _code_for(db, "subjects", subject)
    if not board_code or not subject_code:
        return None
    offering = f"{board_code}.{class_level}.{subject_code}"
    rows = (await db.execute(text(
        "SELECT id, code, position, titles FROM chapters "
        "WHERE offering_code = :o AND status <> 'retired' ORDER BY position"), {"o": offering})).all()
    want = match.tokens(chapter)
    best, best_score = None, 0.0
    for row in rows:
        titles = list((row.titles or {}).values())
        if any(_norm(t) == _norm(chapter) for t in titles):
            best, best_score = row, 1.0
            break
        score = match.best_text_score(want, titles)
        if score > best_score:
            best, best_score = row, score
    if best is None or best_score < 0.6:
        return None
    topics = await _topics(db, best.id)
    return {
        "offering": offering,
        "chapter": {"code": best.code, "position": best.position, "title": (best.titles or {}).get("en")},
        "topics": [{"code": t["code"], "title": t["title"], "position": t["position"]} for t in topics],
    }


async def _chapter(db: AsyncSession, code: str):
    return (await db.execute(text("SELECT id, code, titles FROM chapters WHERE code = :c"), {"c": code})).first()


async def _topics(db: AsyncSession, chapter_id) -> list[dict]:
    rows = (await db.execute(text(
        "SELECT id, code, position, titles FROM topics WHERE chapter_id = :c AND status <> 'retired' "
        "ORDER BY position"), {"c": chapter_id})).all()
    return [{"id": r.id, "code": r.code, "position": r.position, "title": (r.titles or {}).get("en", r.code),
             "titles": r.titles or {}} for r in rows]


def find_topic(topics: list[dict], name: str | None) -> dict | None:
    """A topic by its code, or by a name such as a tutor concept's ("Distance formula")."""
    if not name:
        return None
    for t in topics:
        if t["code"] == name or any(_norm(v) == _norm(name) for v in t["titles"].values()):
            return t
    want = match.tokens(name)
    scored = [(match.best_text_score(want, list(t["titles"].values())), t) for t in topics]
    score, best = max(scored, key=lambda x: x[0], default=(0.0, None))
    return best if score >= 0.6 else None


async def _served(db: AsyncSession, item_id) -> None:
    await db.execute(text(
        "INSERT INTO item_stats (item_id, served, last_served_at) VALUES (:i, 1, now()) "
        "ON CONFLICT (item_id) DO UPDATE SET served = item_stats.served + 1, last_served_at = now()"),
        {"i": item_id})


# ─── a doubt ─────────────────────────────────────────────────────────────────
async def _faqs(db: AsyncSession, chapter_id, lang: str) -> list[dict]:
    rows = (await db.execute(text(
        f"SELECT i.id, i.topic_id, i.status, i.origin, i.body FROM items i "
        f"LEFT JOIN item_stats s ON s.item_id = i.id "
        f"WHERE i.chapter_id = :c AND i.kind = 'faq' AND i.lang = :l AND {_serveable()}"),
        {"c": chapter_id, "l": lang, **_flag_params()})).all()
    out = [{"id": r.id, "topic_id": r.topic_id, "status": r.status, "origin": r.origin, "body": r.body,
            "vectors": []} for r in rows]
    if out:
        vecs = (await db.execute(text(
            "SELECT item_id, embedding::real[] AS v FROM item_embeddings "
            "WHERE chapter_id = :c AND model = :m"), {"c": chapter_id, "m": EMBED_MODEL})).all()
        by_id = {f["id"]: f for f in out}
        for item_id, v in vecs:
            if item_id in by_id:
                by_id[item_id]["vectors"].append(list(v))
    return out


def _wordings(f: dict) -> list[str]:
    return [f["body"].get("question", ""), *f["body"].get("paraphrases", [])]


def _exact(faqs: list[dict], question: str) -> dict | None:
    """The stored doubt worded exactly like this one."""
    return next((f for f in faqs if any(match.same_wording(question, t) for t in _wordings(f))), None)


def _best_faq(faqs: list[dict], question: str, embedding: list[float] | None,
              topic_id=None) -> tuple[dict | None, float]:
    """The closest stored doubt above the candidate thresholds, and its score."""
    s = get_settings()
    want = match.tokens(question)
    best, best_score = None, 0.0
    for f in faqs:
        texts = _wordings(f)
        lexical = match.best_text_score(want, texts) / s.faq_match
        semantic = 0.0
        if embedding and f["vectors"] and not (match.numbers(want) - match.numbers(match.tokens(" ".join(texts)))):
            semantic = max(match.cosine(embedding, v) for v in f["vectors"]) / s.embed_match
        score = max(lexical, semantic)  # 1.0 = exactly at the threshold
        if topic_id is not None and f["topic_id"] == topic_id:
            score += 0.01  # a tie goes to the topic the student is on
        if score > best_score:
            best, best_score = f, score
    return (best, best_score) if best_score >= 1.0 else (None, best_score)


async def _lesson(db: AsyncSession, topic_id, lang: str):
    return (await db.execute(text(
        f"SELECT i.id, i.status, i.origin, i.body FROM items i LEFT JOIN item_stats s ON s.item_id = i.id "
        f"WHERE i.topic_id = :t AND i.kind = 'lesson' AND i.lang = :l AND {_serveable()} "
        f"ORDER BY (i.status = 'published') DESC, i.created_at LIMIT 1"),
        {"t": topic_id, "l": lang, **_flag_params()})).first()


async def _grounding(db: AsyncSession, chapter_id, topic: dict | None, lang: str) -> list[str]:
    """Short excerpts for a model call the bank could not answer: the topic's
    lesson card and the chapter notes, so the answer follows the book."""
    out: list[str] = []
    if topic:
        row = await _lesson(db, topic["id"], lang)
        if row:
            card = row.body.get("card") or {}
            out.append("\n".join(filter(None, [card.get("title"), *card.get("points", []), card.get("formula")])))
    notes = (await db.execute(text(
        "SELECT body FROM items WHERE chapter_id = :c AND kind = 'notes' AND topic_id IS NULL AND lang = :l "
        "AND status <> 'retired' ORDER BY (status = 'published') DESC LIMIT 1"),
        {"c": chapter_id, "l": lang})).scalar_one_or_none()
    if notes:
        sections = notes.get("sections", [])
        if topic:
            want = match.tokens(topic["title"])
            sections = sorted(sections, key=lambda s: -match.text_score(want, match.tokens(s.get("heading", ""))))
        for s in sections[:2]:
            out.append(f"{s.get('heading', '')}\n{s.get('body', '')}")
        if notes.get("formulas"):
            out.append("Formulas: " + "; ".join(
                f.get("latex", "") if isinstance(f, dict) else str(f) for f in notes["formulas"]))
    return [x[:1500] for x in out if x.strip()]


async def ask(db: AsyncSession, *, chapter_code: str, topic: str | None, question: str, lang: str,
              embedding: list[float] | None, teach: bool) -> dict:
    """A doubt answered from the bank, or a miss with grounding for the model."""
    chapter = await _chapter(db, chapter_code)
    if chapter is None:
        return {"hit": False, "reason": "unknown_chapter", "grounding": []}
    topics = await _topics(db, chapter.id)
    current = find_topic(topics, topic)

    # "Teach me <topic>": the topic's board lesson. The topic is the one the
    # request names, else the one the student is on when the request names no other.
    if teach or re.match(r"\s*teach\s+me\b", question, re.I):
        want = match.lesson_query(question)
        scored = [(match.title_match(want, t["title"]), t) for t in topics]
        score, target = max(scored, key=lambda x: x[0], default=(0.0, None))
        if score < 0.8:
            target = current if current and set(want) <= set(match.tokens(current["title"])) else None
        if target is not None:
            row = await _lesson(db, target["id"], lang)
            if row is not None:
                await _served(db, row.id)
                await db.commit()
                return {"hit": True, "kind": "lesson", "item_id": str(row.id), "topic": target["code"],
                        "chat": row.body.get("chat", ""), "card": row.body.get("card"),
                        "reviewed": row.status == "published", "origin": row.origin}

    # A stored doubt worded the same is served as it is. A close one is a
    # candidate: the caller confirms it means the same (a yes/no model call, far
    # cheaper than an answer), then calls /confirm, which serves it and keeps the
    # new wording so the next student who words it so needs no check.
    faqs = await _faqs(db, chapter.id, lang)
    faq, score, needs_check = _exact(faqs, question), 1.0, False
    if faq is None:
        faq, score = _best_faq(faqs, question, embedding, current["id"] if current else None)
        needs_check = True
    if faq is not None:
        if not needs_check:
            await _served(db, faq["id"])
            await db.commit()
        topic_code = next((t["code"] for t in topics if t["id"] == faq["topic_id"]), None)
        answer = faq["body"].get("answer", {})
        out = {"hit": True, "kind": "faq", "item_id": str(faq["id"]), "topic": topic_code,
               "chat": answer.get("chat", ""), "card": answer.get("card"),
               "reviewed": faq["status"] == "published", "origin": faq["origin"],
               "score": round(score, 3), "needs_check": needs_check, "matched": faq["body"].get("question")}
        if needs_check:  # for the model call, should the check say no
            out["grounding"] = await _grounding(db, chapter.id, current, lang)
        return out
    return {"hit": False, "topic": current["code"] if current else None,
            "grounding": await _grounding(db, chapter.id, current, lang)}


async def confirm(db: AsyncSession, *, item_id: uuid.UUID, question: str) -> bool:
    """A candidate the caller confirmed means the same as `question`: count it
    served and keep the wording as a paraphrase, so it matches outright next time."""
    row = (await db.execute(text("SELECT kind, body FROM items WHERE id = :i"), {"i": item_id})).first()
    if row is None or row.kind != "faq":
        return False
    body = dict(row.body)
    wording = question.strip()[:300]
    if wording and not any(match.same_wording(wording, t) for t in _wordings({"body": body})):
        body["paraphrases"] = [*body.get("paraphrases", []), wording][-40:]
        await _bypass_rls(db)
        await db.execute(text(
            "UPDATE items SET body = CAST(:b AS jsonb), content_hash = :h, search_text = :s, updated_at = now() "
            "WHERE id = :i"),
            {"i": item_id, "b": json.dumps(body, ensure_ascii=False), "h": content_hash("faq", body),
             "s": search_text("faq", body)})
    await _served(db, item_id)
    await db.commit()
    return True


def _card(card: Any) -> dict | None:
    """A tutor board card in the bank's shape (common.schema.json#/$defs/card), or None."""
    if not isinstance(card, dict):
        return None
    points = [str(p)[:300] for p in card.get("points") or [] if str(p).strip()][:5]
    title = str(card.get("title") or "").strip()[:80]
    if not title or not points:
        return None
    example = card.get("example")
    if isinstance(example, dict):
        example = {"given": str(example.get("given") or "")[:200],
                   "steps": [str(s)[:300] for s in example.get("steps") or []][:8],
                   "answer": str(example.get("answer") or "")[:120]}
    else:
        example = None
    return {"title": title, "points": points, "formula": (str(card["formula"])[:160] if card.get("formula") else None),
            "diagram": card.get("diagram") if isinstance(card.get("diagram"), dict) else None,
            "example": example}


async def _insert_item(db: AsyncSession, *, kind: str, chapter_id, topic_id, lang: str, body: dict,
                       model: str | None, qcols: dict | None = None) -> uuid.UUID | None:
    """A new candidate item from a served miss; None if the same content is already live."""
    q = qcols or {}
    h = content_hash(kind, body)
    await _bypass_rls(db)
    row = (await db.execute(text(
        "INSERT INTO items (kind, chapter_id, topic_id, lang, body, qtype, difficulty, marks, auto_checkable, "
        "status, origin, content_hash, search_text, model, prompt_version) "
        "VALUES (:kind, :chapter, :topic, :lang, CAST(:body AS jsonb), :qtype, :difficulty, :marks, :auto, "
        "'candidate', 'served_miss', :hash, :search, :model, :pv) "
        "ON CONFLICT (content_hash) WHERE status <> 'retired' DO NOTHING RETURNING id"),
        {"kind": kind, "chapter": chapter_id, "topic": topic_id, "lang": lang,
         "body": json.dumps(body, ensure_ascii=False), "qtype": q.get("qtype"), "difficulty": q.get("difficulty"),
         "marks": q.get("marks"), "auto": bool(q.get("auto_checkable")), "hash": h,
         "search": search_text(kind, body), "model": model, "pv": PROMPT_VERSION})).first()
    if row is None:
        return None
    await db.execute(text(
        "INSERT INTO review_log (item_id, action, actor_role, reason) "
        "VALUES (:i, 'submit', 'system', 'answered by the model on a bank miss')"), {"i": row.id})
    return row.id


async def save_answer(db: AsyncSession, *, chapter_code: str, topic: str | None, question: str, lang: str,
                      chat: str, card: Any, embedding: list[float] | None, model: str | None) -> dict:
    """Keep a model's answer to a doubt as an faq, for the next student who asks it."""
    chapter = await _chapter(db, chapter_code)
    if chapter is None:
        return {"saved": False, "reason": "unknown_chapter"}
    if len(set(match.tokens(question))) < 1 or not (chat or "").strip():
        return {"saved": False, "reason": "too_short"}
    # Asked in these words again before this answer landed (two students at
    # once): count it. A merely similar doubt was already judged different.
    faq = _exact(await _faqs(db, chapter.id, lang), question)
    if faq is not None:
        await db.execute(text(
            "INSERT INTO item_stats (item_id, asked) VALUES (:i, 1) "
            "ON CONFLICT (item_id) DO UPDATE SET asked = item_stats.asked + 1"), {"i": faq["id"]})
        await db.commit()
        return {"saved": False, "reason": "already_answered", "item_id": str(faq["id"])}
    topics = await _topics(db, chapter.id)
    current = find_topic(topics, topic)
    body = {"question": question.strip()[:500], "paraphrases": [],
            "answer": {"chat": chat.strip()[:2000], "card": _card(card)}}
    item_id = await _insert_item(db, kind="faq", chapter_id=chapter.id,
                                 topic_id=current["id"] if current else None, lang=lang, body=body, model=model)
    if item_id is None:
        await db.rollback()
        return {"saved": False, "reason": "duplicate"}
    await db.execute(text("INSERT INTO item_stats (item_id, asked) VALUES (:i, 1)"), {"i": item_id})
    if embedding and len(embedding) == 1536:
        await db.execute(text(
            "INSERT INTO item_embeddings (item_id, text_no, model, chapter_id, embedding) "
            "VALUES (:i, 0, :m, :c, CAST(:e AS real[]))"),
            {"i": item_id, "m": EMBED_MODEL, "c": chapter.id, "e": embedding})
    await db.commit()
    return {"saved": True, "item_id": str(item_id)}


# ─── practice ────────────────────────────────────────────────────────────────
_BLANK = re.compile(r"\{\{1\}\}")
_ANSWER_LINE = re.compile(r"\s*Answer:\s*\{\{1\}\}\s*$")


def _fmt(v: float) -> str:
    return str(int(v)) if float(v).is_integer() else f"{v:g}"


def to_practice(item_id, body: dict) -> dict | None:
    """A bank question as the tutor's practice card holds it; None if it cannot be
    answered in one box and checked in code."""
    t = body.get("type")
    stem = body.get("stem", "")
    if t == "numeric":
        a = body.get("answer") or {}
        if "value" not in a:
            return None
        answer, unit, accept = _fmt(a["value"]), a.get("unit"), []
        tolerance = float(a.get("tolerance") or 0)
    elif t == "fill_blank":
        blanks = body.get("blanks") or []
        if len(blanks) != 1 or not blanks[0].get("accept"):
            return None
        accept = list(blanks[0]["accept"])
        answer, unit, tolerance = accept[0], None, 0.0
        stem = _BLANK.sub("____", _ANSWER_LINE.sub("", stem))
    else:
        return None
    return {"bank_id": str(item_id), "question": stem, "answer": answer, "accept": accept, "unit": unit,
            "tolerance": tolerance, "difficulty": body.get("difficulty", "medium"),
            "hints": list(body.get("hints") or [])[:3], "steps": list(body.get("steps") or [])[:12]}


async def practice(db: AsyncSession, *, chapter_code: str, topic: str | None, difficulty: str, lang: str,
                   exclude: list[str]) -> dict:
    """An unseen question on the topic, at the difficulty asked if there is one."""
    chapter = await _chapter(db, chapter_code)
    if chapter is None:
        return {"hit": False, "reason": "unknown_chapter"}
    current = find_topic(await _topics(db, chapter.id), topic)
    if current is None:
        return {"hit": False, "reason": "unknown_topic"}
    skip = [uuid.UUID(x) for x in exclude if re.fullmatch(r"[0-9a-fA-F-]{36}", x or "")]
    rows = (await db.execute(text(
        f"SELECT i.id, i.body FROM items i LEFT JOIN item_stats s ON s.item_id = i.id "
        f"WHERE i.topic_id = :t AND i.kind = 'question' AND i.qtype IN ('numeric', 'fill_blank') "
        f"AND i.lang = :l AND {_serveable()} AND NOT (i.id = ANY(CAST(:skip AS uuid[]))) "
        f"ORDER BY (i.difficulty = :d) DESC, (i.status = 'published') DESC, s.last_served_at NULLS FIRST, "
        f"random() LIMIT 10"),
        {"t": current["id"], "l": lang, "d": difficulty, "skip": skip, **_flag_params()})).all()
    for row in rows:
        q = to_practice(row.id, row.body)
        if q is not None:
            await _served(db, row.id)
            await db.commit()
            return {"hit": True, "topic": current["code"], "practice": q}
    return {"hit": False, "topic": current["code"]}


_NUM = re.compile(r"-?\d+(?:\.\d+)?")


async def save_question(db: AsyncSession, *, chapter_code: str, topic: str | None, lang: str, q: dict,
                        model: str | None) -> dict:
    """Keep a model-written practice question, so the next student practises it free."""
    chapter = await _chapter(db, chapter_code)
    if chapter is None:
        return {"saved": False, "reason": "unknown_chapter"}
    current = find_topic(await _topics(db, chapter.id), topic)
    if current is None:
        return {"saved": False, "reason": "unknown_topic"}
    answer = str(q.get("answer") or "").strip().replace("$", "")
    stem = str(q.get("question") or "").strip()
    if not stem or not answer:
        return {"saved": False, "reason": "incomplete"}
    difficulty = q.get("difficulty") if q.get("difficulty") in ("easy", "medium", "hard") else "medium"
    hints = [str(h) for h in q.get("hints") or []][:3]
    steps = [str(s) for s in q.get("steps") or []][:12]
    base = {"stem": stem, "marks": 1, "difficulty": difficulty, "hints": hints, "steps": steps}
    if _NUM.fullmatch(answer):
        body = {"type": "numeric", **base, "answer": {
            "value": float(answer) if "." in answer else int(answer),
            "tolerance": 0, "unit": q.get("unit") or None, "display": f"${answer}$"}}
    else:
        body = {"type": "fill_blank", **base, "stem": f"{stem}\n\nAnswer: {{{{1}}}}",
                "blanks": [{"n": 1, "accept": [answer]}]}
    item_id = await _insert_item(db, kind="question", chapter_id=chapter.id, topic_id=current["id"], lang=lang,
                                 body=body, model=model,
                                 qcols={"qtype": body["type"], "difficulty": difficulty, "marks": 1,
                                        "auto_checkable": True})
    if item_id is None:
        await db.rollback()
        return {"saved": False, "reason": "duplicate"}
    await db.execute(text("INSERT INTO item_stats (item_id, served, last_served_at) VALUES (:i, 1, now())"),
                     {"i": item_id})
    await db.commit()
    return {"saved": True, "item_id": str(item_id)}


# ─── feedback ────────────────────────────────────────────────────────────────
async def flag(db: AsyncSession, *, item_id: uuid.UUID, reason: str | None, role: str) -> bool:
    exists = (await db.execute(text("SELECT 1 FROM items WHERE id = :i"), {"i": item_id})).first()
    if exists is None:
        return False
    await db.execute(text(
        "INSERT INTO item_stats (item_id, flags) VALUES (:i, 1) "
        "ON CONFLICT (item_id) DO UPDATE SET flags = item_stats.flags + 1"), {"i": item_id})
    await db.execute(text(
        "INSERT INTO review_log (item_id, action, actor_role, reason) VALUES (:i, 'flag', :r, :why)"),
        {"i": item_id, "r": role[:20], "why": (reason or "")[:500] or None})
    await db.commit()
    return True


async def result(db: AsyncSession, *, item_id: uuid.UUID, correct: bool) -> None:
    """A first-try answer to a bank question: feeds the measured difficulty (p_value)."""
    await db.execute(text(
        "INSERT INTO item_stats (item_id, attempts, correct) VALUES (:i, 1, :c) "
        "ON CONFLICT (item_id) DO UPDATE SET attempts = item_stats.attempts + 1, "
        "correct = item_stats.correct + :c"), {"i": item_id, "c": 1 if correct else 0})
    await db.commit()


async def status(db: AsyncSession) -> list[dict]:
    rows = (await db.execute(text(
        "SELECT c.offering_code, c.code, c.position, i.kind, i.status, count(*) AS n "
        "FROM items i JOIN chapters c ON c.id = i.chapter_id "
        "GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 3, 4, 5"))).all()
    return [dict(r._mapping) for r in rows]
