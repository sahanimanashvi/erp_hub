"""Question-by-question homework: the rules that turn answers into marks.

A task may carry a list of questions. When it does, a student answers each one
separately — typed text, photographed pages, or both — and hands the whole set
in at once. The AI marks each answer against that question's expected answer,
and the teacher can change any question's mark afterwards.

Two readings of every question are kept side by side:

* ``ai_breakdown`` — what the AI gave each question, rewritten on every run.
* ``question_marks`` — what the teacher set, keyed by question id. Written only
  by a person, and never touched by a re-run of the AI.

The mark that counts is the teacher's where there is one and the AI's where
there is not. Everything that prints a total — the student's row, the
teacher's pile, the guardian's notification — reads it through ``merged`` so
they cannot disagree.

Pure functions only: no database, no I/O. The routes and the grader call these.
"""

from __future__ import annotations

import uuid


def fmt_marks(value: float) -> str:
    """16.0 -> "16", 7.5 -> "7.5" — a mark should not read like a float."""
    return str(int(value)) if float(value).is_integer() else str(round(float(value), 2))


def normalise_questions(questions: list[dict]) -> list[dict]:
    """The questions as they will be stored: trimmed, numbered, each with an id.

    An id the teacher's form already carries is kept — a submission refers to
    questions by id, so re-saving a task must not orphan the answers handed in
    against it. A blank question is dropped rather than stored as an empty
    card the student would have to answer.
    """
    out: list[dict] = []
    seen: set[str] = set()
    for q in questions:
        text = str(q.get("text") or "").strip()
        if not text:
            continue
        qid = str(q.get("id") or "").strip()
        if not qid or qid in seen:
            qid = uuid.uuid4().hex[:10]
        seen.add(qid)
        out.append({
            "id": qid,
            "text": text,
            "marks": int(q.get("marks") or 1),
            "answer": str(q.get("answer") or "").strip(),
            "options": [str(o).strip() for o in (q.get("options") or []) if str(o).strip()],
        })
    return out


def total_marks(questions: list[dict]) -> int:
    """What a question-by-question task is out of: the sum of its questions."""
    return sum(int(q.get("marks") or 0) for q in questions)


def for_student(questions: list[dict]) -> list[dict]:
    """The questions without their expected answers — the student's copy."""
    return [{k: v for k, v in q.items() if k != "answer"} for q in questions or []]


def has_answer(answer: dict | None) -> bool:
    return bool(answer) and (
        bool(str(answer.get("text") or "").strip()) or bool(answer.get("attachments"))
    )


def normalise_answers(questions: list[dict], answers: list[dict]) -> list[dict]:
    """The student's answers, one per question, in the task's own order.

    Answers for questions the task does not have are dropped — a stale form
    left open while the teacher edited the task must not store work against a
    question that no longer exists. A question left unanswered is kept as an
    empty answer, so "not attempted" is recorded rather than implied.
    """
    by_id = {str(a.get("question_id")): a for a in answers}
    out = []
    for q in questions:
        a = by_id.get(q["id"]) or {}
        out.append({
            "question_id": q["id"],
            "text": str(a.get("text") or "").strip(),
            "attachments": list(a.get("attachments") or []),
        })
    return out


def answers_as_text(questions: list[dict], answers: list[dict]) -> str:
    """The typed part of a question-by-question hand-in, as one readable text.

    Stored in the submission's ``content`` so every screen written before
    questions existed — the guardian's view, exports — still shows what the
    student wrote, question by question, rather than nothing.
    """
    by_id = {a["question_id"]: a for a in answers}
    lines = []
    for n, q in enumerate(questions, start=1):
        a = by_id.get(q["id"]) or {}
        text = str(a.get("text") or "").strip()
        files = len(a.get("attachments") or [])
        body = text or ("" if files else "(not answered)")
        if files:
            body = (body + "\n" if body else "") + f"[{files} page{'s' if files != 1 else ''} attached]"
        lines.append(f"Q{n}. {body}")
    return "\n\n".join(lines)


def merged(questions: list[dict], ai_breakdown: list[dict] | None, question_marks: dict | None) -> list[dict]:
    """Each question's mark as it stands, and who gave it.

    ``by`` is "teacher", "ai" or None (not marked yet). The teacher's mark wins
    wherever one exists; the AI's fills the rest.
    """
    ai = {str(r.get("question_id")): r for r in (ai_breakdown or [])}
    mine = question_marks or {}
    out = []
    for q in questions:
        t = mine.get(q["id"])
        a = ai.get(q["id"])
        if t is not None and t.get("marks") is not None:
            marks, feedback, by = float(t["marks"]), t.get("feedback") or (a or {}).get("feedback"), "teacher"
        elif a is not None and a.get("marks") is not None:
            marks, feedback, by = float(a["marks"]), a.get("feedback"), "ai"
        else:
            marks, feedback, by = None, None, None
        out.append({
            "question_id": q["id"],
            "max_marks": float(q.get("marks") or 0),
            "marks": marks,
            "feedback": feedback,
            "by": by,
            "ai_marks": float(a["marks"]) if a is not None and a.get("marks") is not None else None,
        })
    return out


def grade_of(rows: list[dict]) -> str | None:
    """"14/20" from a merged breakdown; None until every question has a mark.

    A partial total would print as a finished score — "6/20" for a hand-in
    whose other questions simply have not been read yet.
    """
    if not rows or any(r["marks"] is None for r in rows):
        return None
    got = sum(r["marks"] for r in rows)
    out_of = sum(r["max_marks"] for r in rows)
    return f"{fmt_marks(got)}/{fmt_marks(out_of)}"
