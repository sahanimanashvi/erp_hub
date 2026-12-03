"""The AI teacher's lesson script: whatever the model returns, the app gets a
script it can play — and a school's plan decides the voice and the pictures."""

from __future__ import annotations

import os
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import httpx  # noqa: E402
import pytest  # noqa: E402
from app import lesson, media  # noqa: E402
from app.llm import AiRefused, MockProvider, OpenAIProvider  # noqa: E402
from app.settings import AiSettings  # noqa: E402
from skolar_common.exceptions import AppError  # noqa: E402


def _op(kind: str, **kw) -> dict:
    base = {"kind": kind, "text": "", "latex": "", "color": "ink", "picture_prompt": "",
            "target": "none", "style": "underline",
            "figure": {"xmin": 0, "xmax": 1, "ymin": 0, "ymax": 1, "axes": False,
                       "grid": False, "items": []}}
    base.update(kw)
    return base


def _item(kind: str, points=(), **kw) -> dict:
    base = {"type": kind, "points": [{"x": x, "y": y, "label": ""} for x, y in points],
            "fn": "", "radius": 0, "label": "", "color": "ink"}
    base.update(kw)
    return base


def test_a_worked_solution_survives_whole():
    data = {
        "title": "Solving x^2 - 5x + 6 = 0",
        "check_question": "What are the roots of x^2 - 7x + 12?",
        "steps": [
            {"say": "Let us write the equation.",
             "ops": [_op("title", text="Quadratic equations"), _op("math", latex="x^2-5x+6=0")]},
            {"say": "Split the middle term.",
             "ops": [_op("math", latex="x^2-2x-3x+6=0", text="split -5x"),
                     _op("mark", target="previous", style="underline", color="orange")]},
            {"say": "Here is its graph.",
             "ops": [_op("figure", figure={
                 "xmin": -1, "xmax": 5, "ymin": -1, "ymax": 6, "axes": True, "grid": True,
                 "items": [_item("function", fn="x^2-5*x+6"),
                           _item("point", [(2, 0)], label="2"),
                           _item("point", [(3, 0)], label="3")]})]},
        ],
    }
    out = lesson.script_out(data, pictures=False, selection=False)
    assert out["title"] == "Solving x^2 - 5x + 6 = 0"
    assert [len(s["ops"]) for s in out["steps"]] == [2, 2, 1]
    math = out["steps"][1]["ops"][0]
    assert math["latex"] == "x^2-2x-3x+6=0" and math["text"] == "split -5x"
    mark = out["steps"][1]["ops"][1]
    assert mark["target"] == "previous" and mark["color"] == "orange"
    fig = out["steps"][2]["ops"][0]["figure"]
    assert fig["axes"] and [i["type"] for i in fig["items"]] == ["function", "point", "point"]
    # Every op carries every field, typed, so the app can decode strictly.
    for step in out["steps"]:
        for op in step["ops"]:
            assert set(op) == {"kind", "text", "latex", "color", "figure", "picture_prompt",
                               "target", "style"}


def test_unknown_or_empty_operations_are_dropped_not_played():
    out = lesson.script_out({"title": "", "steps": [{"say": "Hi", "ops": [
        _op("hologram", text="x"),
        _op("write", text="   "),
        _op("math"),
        _op("figure", figure={"xmin": 0, "xmax": 1, "ymin": 0, "ymax": 1, "items": [
            _item("polygon", [(0, 0), (1, 1)]),       # a polygon needs three points
            _item("circle", [(0, 0)], radius=0),      # and a circle a radius
        ]}),
        "junk",
        _op("mark", target="none"),
    ]}]}, pictures=True, selection=False)
    assert out["title"] == "Lesson" and out["steps"] == [{"say": "Hi", "ops": []}]


def test_an_equation_written_in_text_is_still_written():
    op = lesson.op_out(_op("math", text="a^2+b^2=c^2"), pictures=False, selection=False)
    assert op["latex"] == "a^2+b^2=c^2" and op["text"] == ""


def test_a_script_with_nothing_to_play_is_an_error_for_the_student():
    with pytest.raises(AppError):
        lesson.script_out({"steps": [{"say": "", "ops": []}]}, pictures=False, selection=False)
    with pytest.raises(AppError):
        lesson.script_out({"steps": "no"}, pictures=False, selection=False)


def test_pictures_follow_the_plan_and_are_capped():
    pics = [_op("picture", picture_prompt=f"a leaf {i}", text="Leaf") for i in range(4)]
    data = {"title": "Leaves", "steps": [{"say": "Look.", "ops": pics}]}
    assert lesson.script_out(data, pictures=False, selection=False)["steps"][0]["ops"] == []
    kept = lesson.script_out(data, pictures=True, selection=False)["steps"][0]["ops"]
    assert len(kept) == lesson.MAX_PICTURES
    assert "never use them" in lesson.system_prompt(language_code="en", level=None,
                                                    pictures=False)


def test_marking_the_selection_needs_a_selection():
    op = _op("mark", target="selection", style="box")
    assert lesson.op_out(op, pictures=False, selection=True)["target"] == "selection"
    assert lesson.op_out(op, pictures=False, selection=False)["target"] == "previous"


def test_lengths_and_numbers_are_bounded():
    many = {"title": "x" * 500, "steps": [
        {"say": "s" * 5000, "ops": [_op("write", text="w")] * 20}] * 40}
    out = lesson.script_out(many, pictures=False, selection=False)
    assert len(out["title"]) == 120 and len(out["steps"]) == lesson.MAX_STEPS
    assert len(out["steps"][0]["ops"]) == lesson.MAX_OPS and len(out["steps"][0]["say"]) == 900
    fig = lesson.figure_out({"xmin": "nan", "xmax": float("inf"), "ymin": 3, "ymax": 3,
                             "axes": True, "items": []})
    assert fig["xmin"] < fig["xmax"] and fig["ymin"] < fig["ymax"]


@pytest.mark.parametrize(("raw", "clean"), [
    ("x^2-5*x+6", "x^2-5*x+6"),
    ("y = 2*x + 1", "2*x + 1"),
    ("f(x)=sin(x)", "sin(x)"),
    ("x**3", "x^3"),
    ("sqrt(x)+abs(x-pi)", "sqrt(x)+abs(x-pi)"),
    ("__import__('os')", ""),
    ("system(x)", ""),
    ("(x+1", ""),
    ("x; rm -rf", ""),
])
def test_only_plain_functions_of_x_are_plotted(raw, clean):
    assert lesson.clean_fn(raw) == clean


def test_every_language_has_a_voice_and_an_unknown_one_is_english():
    for code, (label, voice, rule) in lesson.LANGUAGES.items():
        assert label and voice.endswith("-IN") and rule
    assert lesson.language("klingon")[0] == "en"
    assert lesson.language("HI")[1][1] == "hi-IN"
    assert "ROMAN" in lesson.system_prompt(language_code="hinglish", level="Class 8",
                                           pictures=True)


def test_a_follow_up_continues_the_board():
    prompt = lesson.user_prompt(
        question="I did not get step 2", subject="Maths", page_text=None, has_image=False,
        history=[{"question": "Solve x^2-5x+6=0", "said": "We split the middle term."}],
        context=None)
    assert "do not repeat the title" in prompt and "We split the middle term." in prompt


# ─── voice and pictures ──────────────────────────────────────────────────────
def _gateway() -> OpenAIProvider:
    return OpenAIProvider(api_key="cell-key", model="auto", name="gateway",
                          base_url="https://cp.test/api/cp/ai/v1/")


def test_what_is_ready_depends_on_the_path():
    s = AiSettings()
    assert media.voice_ready(_gateway(), s) and media.pictures_ready(_gateway())
    mock = MockProvider(model="m")
    assert not media.voice_ready(mock, s) and not media.pictures_ready(mock)
    assert media.voice_ready(mock, AiSettings(sarvam_api_key="k"))
    gemini = OpenAIProvider(api_key="k", model="g", name="gemini")
    assert not media.pictures_ready(gemini)


async def test_a_direct_server_without_a_sarvam_key_says_so():
    with pytest.raises(media.MediaUnavailable) as e:
        await media.speech(MockProvider(model="m"), AiSettings(), text="Hello", language="en-IN")
    assert e.value.status_code == 503


async def test_the_gateways_refusal_reaches_the_student(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/images/generations")
        return httpx.Response(403, json={"error": {
            "code": "ai_feature_not_in_plan",
            "message": "AI pictures (generated images in lessons) is not included in your "
                       "school's plan."}})

    real = httpx.AsyncClient
    monkeypatch.setattr(media.httpx, "AsyncClient",
                        lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    with pytest.raises(AiRefused) as e:
        await media.picture(_gateway(), AiSettings(), prompt="a leaf")
    assert e.value.status == 403 and "not included" in str(e.value)


async def test_gateway_speech_carries_the_language_and_returns_the_audio(monkeypatch):
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        seen.update(json.loads(request.content))
        seen["auth"] = request.headers["authorization"]
        return httpx.Response(200, content=b"ID3mp3", headers={"content-type": "audio/mpeg"})

    real = httpx.AsyncClient
    monkeypatch.setattr(media.httpx, "AsyncClient",
                        lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    audio = await media.speech(_gateway(), AiSettings(), text="Namaste", language="hi-IN")
    assert audio == b"ID3mp3"
    assert seen["language"] == "hi-IN" and seen["input"] == "Namaste"
    assert seen["auth"] == "Bearer cell-key"


async def test_direct_pictures_use_the_configured_image_model(monkeypatch):
    provider = OpenAIProvider(api_key="sk", model="gpt-4o")
    calls = {}

    async def generate(**kw):
        calls.update(kw)
        return SimpleNamespace(data=[SimpleNamespace(b64_json="iVBOR")],
                               usage=SimpleNamespace(input_tokens=40, output_tokens=4000))

    monkeypatch.setattr(provider.raw.images, "generate", generate)
    url = await media.picture(provider, AiSettings(ai_image_quality="low"), prompt="a volcano")
    assert url == "data:image/png;base64,iVBOR"
    assert calls["model"] == "gpt-image-1" and calls["quality"] == "low"
    assert calls["prompt"].startswith("a volcano") and "no text" in calls["prompt"]
