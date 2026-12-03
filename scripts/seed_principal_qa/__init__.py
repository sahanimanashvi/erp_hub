"""Fixtures the principal-portal QA pass needs and no other seed produces.

One module per report section group; each exposes ``run(conn, school_id)`` and is
idempotent and additive (QA rows are prefixed ``QA-``). ``__main__`` runs them all.
"""
