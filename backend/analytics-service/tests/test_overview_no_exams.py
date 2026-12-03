"""Principal BUG-170, BUG-171: a school with no exam results has no average and
nothing to chart, not 0.0% and a lone point at "—"."""

from __future__ import annotations

import asyncio

from app.reports import engine


def _ctx(acad: dict, monkeypatch) -> dict:
    async def fin(*_a, **_k):
        return {"total_collected": "1000", "outstanding": "0", "collection_rate_pct": 100}

    async def ac(*_a, **_k):
        return acad

    async def count(*_a, **_k):
        return 2

    monkeypatch.setattr(engine, "build_finance", fin)
    monkeypatch.setattr(engine, "build_academic", ac)
    monkeypatch.setattr(engine, "_count", count)

    class _S:
        comm_service_url = "http://x"

    return {"client": None, "settings": _S(), "token": "t", "counts": {"students": 3, "staff": 2, "classes": 1}}


def _card(out: dict, label: str):
    return next(c["value"] for c in out["summary"] if c["label"] == label)


def test_no_exams_no_average_and_an_empty_chart(monkeypatch) -> None:
    out = asyncio.run(engine._h_overview(_ctx({"exam_performance": [], "overall_avg_pct": 0.0}, monkeypatch)))
    assert _card(out, "Avg Exam Score") == "—"
    chart = next(c for c in out["charts"] if c["title"] == "Exam Performance")
    assert chart["points"] == []


def test_with_exams_the_average_shows(monkeypatch) -> None:
    acad = {"exam_performance": [{"title": "Unit Test 1", "avg_pct": 62.5}], "overall_avg_pct": 62.5}
    out = asyncio.run(engine._h_overview(_ctx(acad, monkeypatch)))
    assert _card(out, "Avg Exam Score") == "62.5%"
