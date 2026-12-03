"""RAG helpers: chunking on ingest + full-text retrieval for the tutor.

Retrieval uses Postgres full-text search (``ts_rank`` over a GENERATED ``tsvector``
column with a GIN index). This is real, grounded retrieval that runs live with no
embedding API key. Swapping in pgvector embeddings later only touches this file —
the tutor service is unchanged. All queries run under the RLS-scoped session, so
retrieval is automatically confined to the caller's school.
"""

from __future__ import annotations

import re

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

_PARA = re.compile(r"\n\s*\n")


def chunk_text(content: str, *, max_chars: int = 900) -> list[str]:
    """Split content into retrieval-sized chunks on paragraph boundaries.

    Paragraphs are packed together up to ``max_chars``; an oversized paragraph is
    hard-split so no chunk exceeds the limit.
    """
    paras = [p.strip() for p in _PARA.split(content) if p.strip()]
    chunks: list[str] = []
    buf = ""
    for para in paras:
        while len(para) > max_chars:
            head, para = para[:max_chars], para[max_chars:]
            if buf:
                chunks.append(buf)
                buf = ""
            chunks.append(head.strip())
        if not buf:
            buf = para
        elif len(buf) + len(para) + 2 <= max_chars:
            buf = f"{buf}\n\n{para}"
        else:
            chunks.append(buf)
            buf = para
    if buf:
        chunks.append(buf)
    return chunks or [content.strip()[:max_chars]]


# NOTE: use CAST(... AS uuid), not `:param::uuid` — SQLAlchemy's text() bind parser
# misreads the second colon of `::` as the start of a bind name.
_SCOPE = """
      AND (CAST(:course_id AS uuid) IS NULL OR d.course_id = CAST(:course_id AS uuid))
      AND (CAST(:section_id AS uuid) IS NULL OR d.section_id = CAST(:section_id AS uuid)
           OR d.section_id IS NULL)
      AND (CAST(:subject_id AS uuid) IS NULL OR d.subject_id = CAST(:subject_id AS uuid)
           OR d.subject_id IS NULL)
      AND (CAST(:mids AS uuid[]) IS NULL OR d.material_id = ANY(CAST(:mids AS uuid[])))
"""

_RETRIEVE_SQL = text(
    """
    SELECT CAST(c.document_id AS text) AS document_id,
           c.content                   AS content,
           d.title                     AS title,
           ts_rank(c.search_vector, plainto_tsquery('english', :q)) AS rank
    FROM ai_document_chunks c
    JOIN ai_documents d ON d.id = c.document_id
    WHERE c.search_vector @@ plainto_tsquery('english', :q)
    """ + _SCOPE + """
    ORDER BY rank DESC
    LIMIT :k
    """
)

# The opening chunks of the chosen notes, in reading order — used when the
# teacher picked notes but their topic words match nothing inside them.
_LEADING_SQL = text(
    """
    SELECT CAST(c.document_id AS text) AS document_id, c.content AS content, d.title AS title
    FROM ai_document_chunks c
    JOIN ai_documents d ON d.id = c.document_id
    WHERE TRUE
    """ + _SCOPE + """
    ORDER BY d.created_at DESC, c.ordinal ASC
    LIMIT :k
    """
)


def _params(query: str, k: int, course_id, section_id, subject_id, material_ids) -> dict:
    return {
        "q": query, "k": k, "course_id": course_id, "section_id": section_id,
        "subject_id": subject_id, "mids": [str(m) for m in material_ids] if material_ids else None,
    }


async def retrieve(
    session: AsyncSession, *, query: str, course_id: str | None = None, k: int = 4,
    section_id: str | None = None, subject_id: str | None = None,
    material_ids: list[str] | None = None,
) -> list[dict]:
    """Return the top-k most relevant chunks: [{document_id, title, content}].

    ``section_id`` / ``subject_id`` narrow to one class's notes (school-wide
    documents with no class or subject still count); ``material_ids`` narrows to
    specific teacher notes.
    """
    rows = await session.execute(
        _RETRIEVE_SQL, _params(query, k, course_id, section_id, subject_id, material_ids)
    )
    return [
        {"document_id": r.document_id, "title": r.title, "content": r.content}
        for r in rows
    ]


async def grounding(
    session: AsyncSession, *, query: str, k: int = 6, section_id: str | None = None,
    subject_id: str | None = None, material_ids: list[str] | None = None,
) -> list[dict]:
    """What to ground a generated quiz or assignment on.

    The best-matching chunks for the topic; failing any match, and when the
    teacher chose specific notes, the opening of those notes — a quiz "from my
    Photosynthesis notes" must use them even when the topic is phrased in words
    the notes never use.
    """
    hits = await retrieve(session, query=query, k=k, section_id=section_id,
                          subject_id=subject_id, material_ids=material_ids) if query.strip() else []
    if hits or not material_ids:
        return hits
    rows = await session.execute(
        _LEADING_SQL, _params(query, k, None, section_id, subject_id, material_ids)
    )
    return [{"document_id": r.document_id, "title": r.title, "content": r.content} for r in rows]
