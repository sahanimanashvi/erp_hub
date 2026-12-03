"""The AI teacher's lesson script: what it says, and what it draws, step by step.

The student's AI teacher (the app's "Teach me on the board") does not ask the
model for pixels or coordinates on a page. It asks for a *script*: a list of
steps, each with the narration to speak and a few board operations — write a
line, write an equation, draw a figure, mark something already on the board.
The app lays the operations out down the page the way a teacher fills a board
and animates them while the narration plays, so the model decides *what comes
next* and never *where it goes*. A model choosing page coordinates produces
overlapping, drifting boards; a model choosing the next line of working does
not.

A figure is the one place with coordinates, and they are the figure's own —
maths coordinates in a box the figure declares (a graph from -2 to 6, a
triangle in a 0-10 square) — which the app scales into the space it gives the
figure. Graphs name their function (``x^2-5x+6``) rather than a list of points,
so the app plots them exactly; a model's hand-computed points are where a
wrong parabola comes from.

Everything the model returns is coerced here (``script_out``): unknown kinds
dropped, lengths capped, numbers made finite, functions checked against a small
grammar, pictures removed when the school's plan does not include them. The app
decodes strictly, and a malformed step must never reach a student mid-lesson.
"""

from __future__ import annotations

import json
import math
import re

from skolar_common.exceptions import AppError

from app import ai_context
from app.llm import AnthropicProvider, OpenAIProvider, parse_json_object

FEATURE = "tutor.lesson"

MAX_STEPS = 14
MAX_OPS = 6
MAX_FIGURE_ITEMS = 40
MAX_POINTS = 60
MAX_PICTURES = 2
MAX_PAGE_TEXT = 6000

# ─── languages ───────────────────────────────────────────────────────────────
#: code -> (label, Sarvam voice language, how the model must write).
#:
#: The voice language is what Sarvam reads the narration in. Hinglish is written
#: in Roman script and read by the Hindi voice, which is how Indian students
#: speak it. Board text follows the same script as the narration, but maths
#: notation, formulas and symbols stay universal in every language.
LANGUAGES: dict[str, tuple[str, str, str]] = {
    "en": ("English", "en-IN", "Write and speak ONLY in clear, simple English."),
    "hinglish": (
        "Hinglish",
        "hi-IN",
        "Write and speak in natural Hinglish — Hindi and English mixed, in ROMAN script, "
        "the way Indian students talk. Never Devanagari.",
    ),
    "hi": (
        "Hindi",
        "hi-IN",
        "Write and speak ONLY in Hindi, in Devanagari script. Only unavoidable technical "
        "terms may stay in English.",
    ),
    "bn": ("Bengali", "bn-IN", "Write and speak ONLY in Bengali, in Bengali script."),
    "ta": ("Tamil", "ta-IN", "Write and speak ONLY in Tamil, in Tamil script."),
    "te": ("Telugu", "te-IN", "Write and speak ONLY in Telugu, in Telugu script."),
    "kn": ("Kannada", "kn-IN", "Write and speak ONLY in Kannada, in Kannada script."),
    "ml": ("Malayalam", "ml-IN", "Write and speak ONLY in Malayalam, in Malayalam script."),
    "mr": ("Marathi", "mr-IN", "Write and speak ONLY in Marathi, in Devanagari script."),
    "gu": ("Gujarati", "gu-IN", "Write and speak ONLY in Gujarati, in Gujarati script."),
    "pa": ("Punjabi", "pa-IN", "Write and speak ONLY in Punjabi, in Gurmukhi script."),
    "od": ("Odia", "od-IN", "Write and speak ONLY in Odia, in Odia script."),
}
DEFAULT_LANGUAGE = "en"


def language(code: str | None) -> tuple[str, tuple[str, str, str]]:
    """(code, entry) for a language code; an unknown code is English, not an error."""
    c = (code or "").strip().lower()
    return (c, LANGUAGES[c]) if c in LANGUAGES else (DEFAULT_LANGUAGE, LANGUAGES[DEFAULT_LANGUAGE])


# ─── the script's shape ──────────────────────────────────────────────────────
KINDS = ("title", "write", "math", "bullet", "figure", "picture", "mark", "new_page")
COLORS = ("ink", "blue", "orange", "green", "red")
ITEM_TYPES = (
    "point", "segment", "line", "arrow", "ray", "polygon", "circle", "rect",
    "function", "label", "angle",
)
MARK_TARGETS = ("previous", "selection", "none")
MARK_STYLES = ("underline", "circle", "box", "highlight")

_POINT = {
    "type": "object",
    "properties": {
        "x": {"type": "number"},
        "y": {"type": "number"},
        "label": {"type": "string"},
    },
    "required": ["x", "y", "label"],
    "additionalProperties": False,
}
_ITEM = {
    "type": "object",
    "properties": {
        "type": {"type": "string", "enum": list(ITEM_TYPES)},
        "points": {"type": "array", "items": _POINT},
        "fn": {"type": "string"},
        "radius": {"type": "number"},
        "label": {"type": "string"},
        "color": {"type": "string", "enum": list(COLORS)},
    },
    "required": ["type", "points", "fn", "radius", "label", "color"],
    "additionalProperties": False,
}
_FIGURE = {
    "type": "object",
    "properties": {
        "xmin": {"type": "number"},
        "xmax": {"type": "number"},
        "ymin": {"type": "number"},
        "ymax": {"type": "number"},
        "axes": {"type": "boolean"},
        "grid": {"type": "boolean"},
        "items": {"type": "array", "items": _ITEM},
    },
    "required": ["xmin", "xmax", "ymin", "ymax", "axes", "grid", "items"],
    "additionalProperties": False,
}
_OP = {
    "type": "object",
    "properties": {
        "kind": {"type": "string", "enum": list(KINDS)},
        "text": {"type": "string"},
        "latex": {"type": "string"},
        "color": {"type": "string", "enum": list(COLORS)},
        "figure": _FIGURE,
        "picture_prompt": {"type": "string"},
        "target": {"type": "string", "enum": list(MARK_TARGETS)},
        "style": {"type": "string", "enum": list(MARK_STYLES)},
    },
    "required": ["kind", "text", "latex", "color", "figure", "picture_prompt", "target", "style"],
    "additionalProperties": False,
}
SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "steps": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "say": {"type": "string"},
                    "ops": {"type": "array", "items": _OP},
                },
                "required": ["say", "ops"],
                "additionalProperties": False,
            },
        },
        "check_question": {"type": "string"},
    },
    "required": ["title", "steps", "check_question"],
    "additionalProperties": False,
}

# ─── the prompt ──────────────────────────────────────────────────────────────
SYSTEM = """You are Skolar's AI teacher. You teach one school student on a whiteboard,
out loud, the way a patient human teacher does: you speak, and while you speak you
write and draw on the board. Your output is a LESSON SCRIPT, not an essay.

THE SCRIPT
- "steps": 4 to 12 steps. Each step is one thing the teacher says ("say") while doing
  0-4 things on the board ("ops"). One idea per step.
- "say" is spoken aloud by a voice: natural spoken sentences, 1-3 of them, no
  markdown, no LaTeX, no symbols a voice cannot read ("x squared", not "x^2").
- The board holds what a teacher would WRITE: short lines, key words, the working.
  Never copy the whole narration onto the board.
- End with "check_question": one short question that checks the student understood.

BOARD OPERATIONS ("ops"); every field must be present, use "" / [] / "none" / "ink"
for the ones a kind does not use:
- title: the lesson heading, once, in step 1. "text".
- write: one short line of handwriting. "text".
- bullet: one point of a list. "text".
- math: one line of mathematics as LaTeX in "latex" (e.g. "x^2-5x+6=0",
  "\\frac{a}{b}"). Worked solutions go line by line, ONE equation per op, each line
  following from the last. "text" may hold a very short side note ("taking common").
- figure: a diagram, in its OWN coordinate box xmin..xmax, ymin..ymax (maths
  coordinates, y up). Set "axes" true for graphs and number lines. Items:
    point (1 point, may be labelled), segment / arrow / ray / line (2 points),
    polygon (3+ points, each vertex labelled like "A"), circle (centre point + radius),
    rect (2 corner points; label goes inside — use for flowchart boxes and blocks),
    function ("fn" in x such as "x^2-5*x+6", "sin(x)", "2*x+1"; plotted exactly
    across the box — never list its points yourself), label (1 point + text),
    angle (3 points: arm, vertex, arm; label the size).
  Keep figures simple and correct: 1-12 items. Choose a box that shows the
  interesting part (roots, intersections, the vertex).
- picture: ONLY when a real-world image genuinely helps (a plant cell, a volcano,
  the Taj Mahal). "picture_prompt" describes it; "text" is its short caption.
  Never for maths. At most one per lesson. PICTURES_RULE
- mark: point at something already on the board. "target": "previous" (the op
  just before it) or "selection" (the part of the page the student selected);
  "style": underline, circle, box or highlight; "text": an optional short note
  written beside it.
- new_page: start a fresh page when the board is full (after about 10 lines).

COLOURS: "ink" for normal writing, "blue" for the answer and key results,
"orange" for what to notice, "green" for correct/checked, "red" for common mistakes.

TEACHING
- Teach at the student's level (STUDENT_LEVEL). Build from what they know.
- Maths: show every step of the working; state the rule you use before you use it;
  finish by writing the answer in blue and checking it.
- Explaining a passage or page: say what it is about in one sentence, mark the key
  lines, explain the hard words and ideas one by one, then sum up.
- Be accurate. If you are unsure of a fact, say so rather than invent it.
- LANGUAGE_RULE Board text uses the same language and script as the narration;
  mathematical notation stays standard."""


def system_prompt(*, language_code: str, level: str | None, pictures: bool) -> str:
    _, (_label, _voice, rule) = language(language_code)
    return (
        SYSTEM.replace("LANGUAGE_RULE", rule)
        .replace("STUDENT_LEVEL", level or "a school student; keep it simple")
        .replace(
            "PICTURES_RULE",
            "" if pictures else "Pictures are NOT available for this student: never use them.",
        )
    )


def user_prompt(
    *,
    question: str,
    subject: str | None,
    page_text: str | None,
    has_image: bool,
    history: list[dict] | None,
    context: list[dict] | None,
) -> str:
    parts: list[str] = []
    if context:
        joined = "\n\n".join(f"[{c['title']}]\n{c['content']}" for c in context)
        parts.append(f"The school's course material on this (use it where it applies):\n{joined}")
    if history:
        lines = []
        for h in history[-6:]:
            lines.append(f"- The student asked: {h.get('question', '')}")
            if h.get("said"):
                lines.append(f"  You taught: {h['said']}")
        parts.append(
            "This board already holds your earlier teaching, and the student is following "
            "up. Continue on the same board — do not repeat the title or re-teach what is "
            "there; answer the follow-up directly.\n" + "\n".join(lines)
        )
    if has_image:
        parts.append(
            "The image is what the student has in front of them: a photo or a part of a "
            "page they selected. Read it carefully and teach from what it actually shows. "
            "Use mark with target \"selection\" to point at it."
        )
    if page_text:
        parts.append(f"Text of the selected part of the page:\n{page_text[:MAX_PAGE_TEXT]}")
    if subject:
        parts.append(f"Subject: {subject}")
    parts.append(f"The student says: {question}")
    return "\n\n".join(parts)


# ─── coercion ────────────────────────────────────────────────────────────────
def _text(value: object, limit: int) -> str:
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


def _num(value: object, default: float = 0.0, bound: float = 1e6) -> float:
    try:
        f = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    return max(-bound, min(bound, f))


def _pick(value: object, allowed: tuple[str, ...], default: str) -> str:
    v = value.strip().lower() if isinstance(value, str) else ""
    return v if v in allowed else default


#: What a plotted function may contain: numbers, x, arithmetic, brackets and a
#: short list of named functions. The app evaluates it with its own parser; this
#: keeps anything else from ever reaching it.
_FN_WORDS = {"x", "sin", "cos", "tan", "sqrt", "abs", "log", "ln", "exp", "pi", "e"}
_FN_CHARS = re.compile(r"^[0-9x+\-*/^().,\s a-z]*$")


def clean_fn(fn: object) -> str:
    """A plottable function of x, or "" when it is not one."""
    s = _text(fn, 120).lower().replace("**", "^").replace("·", "*").replace("−", "-")
    s = re.sub(r"^(y|f\(x\))\s*=\s*", "", s).strip()
    if not s or not _FN_CHARS.match(s) or s.count("(") != s.count(")"):
        return ""
    if any(w not in _FN_WORDS for w in re.findall(r"[a-z]+", s)):
        return ""
    return s


def _points(raw: object, limit: int = MAX_POINTS) -> list[dict]:
    out = []
    for p in (raw if isinstance(raw, list) else [])[:limit]:
        if isinstance(p, dict):
            out.append({"x": _num(p.get("x")), "y": _num(p.get("y")),
                        "label": _text(p.get("label"), 24)})
    return out


#: How many points each item type needs, at least.
_MIN_POINTS = {"point": 1, "label": 1, "circle": 1, "segment": 2, "arrow": 2, "ray": 2,
               "line": 2, "rect": 2, "polygon": 3, "angle": 3, "function": 0}


def figure_out(raw: object) -> dict | None:
    """A drawable figure, or None when nothing in it can be drawn."""
    f = raw if isinstance(raw, dict) else {}
    xmin, xmax = _num(f.get("xmin"), -10, 1e4), _num(f.get("xmax"), 10, 1e4)
    ymin, ymax = _num(f.get("ymin"), -10, 1e4), _num(f.get("ymax"), 10, 1e4)
    if xmax - xmin < 1e-6:
        xmin, xmax = xmin - 5, xmin + 5
    if ymax - ymin < 1e-6:
        ymin, ymax = ymin - 5, ymin + 5
    items = []
    for it in (f.get("items") if isinstance(f.get("items"), list) else [])[:MAX_FIGURE_ITEMS]:
        if not isinstance(it, dict):
            continue
        kind = _pick(it.get("type"), ITEM_TYPES, "")
        if not kind:
            continue
        pts = _points(it.get("points"))
        fn = clean_fn(it.get("fn")) if kind == "function" else ""
        if kind == "function" and not fn:
            continue
        if len(pts) < _MIN_POINTS[kind]:
            continue
        radius = abs(_num(it.get("radius"), 0, 1e4))
        if kind == "circle" and radius <= 0:
            continue
        items.append({
            "type": kind, "points": pts, "fn": fn, "radius": radius,
            "label": _text(it.get("label"), 60), "color": _pick(it.get("color"), COLORS, "ink"),
        })
    if not items and not f.get("axes"):
        return None
    return {"xmin": min(xmin, xmax), "xmax": max(xmin, xmax),
            "ymin": min(ymin, ymax), "ymax": max(ymin, ymax),
            "axes": bool(f.get("axes")), "grid": bool(f.get("grid")), "items": items}


def op_out(raw: object, *, pictures: bool, selection: bool) -> dict | None:
    """One board operation, complete and typed, or None to drop it."""
    if not isinstance(raw, dict):
        return None
    kind = _pick(raw.get("kind"), KINDS, "")
    if not kind:
        return None
    op = {
        "kind": kind,
        "text": _text(raw.get("text"), 300),
        "latex": _text(raw.get("latex"), 400) if kind == "math" else "",
        "color": _pick(raw.get("color"), COLORS, "ink"),
        "figure": None,
        "picture_prompt": "",
        "target": "none",
        "style": "underline",
    }
    if kind in ("title", "write", "bullet") and not op["text"]:
        return None
    if kind == "math" and not op["latex"]:
        # A model that put the equation in "text" still gets it written.
        if not op["text"]:
            return None
        op["latex"], op["text"] = op["text"], ""
    if kind == "figure":
        op["figure"] = figure_out(raw.get("figure"))
        if op["figure"] is None:
            return None
    if kind == "picture":
        prompt = _text(raw.get("picture_prompt"), 400)
        if not pictures or not prompt:
            return None
        op["picture_prompt"] = prompt
    if kind == "mark":
        target = _pick(raw.get("target"), MARK_TARGETS, "previous")
        if target == "selection" and not selection:
            target = "previous"
        if target == "none":
            return None
        op["target"] = target
        op["style"] = _pick(raw.get("style"), MARK_STYLES, "underline")
    return op


class ScriptBuilder:
    """The script made safe to play one step at a time, as the model writes it.

    ``script_out`` runs a whole script through this; the streamed lesson feeds it
    each step the moment the step is complete. Both coerce identically, so a
    streamed lesson is the same lesson.
    """

    def __init__(self, *, pictures: bool, selection: bool) -> None:
        self._pictures, self._selection = pictures, selection
        self._picture_count = 0
        #: How many of the model's steps have been seen, kept or not.
        self.seen = 0
        self.steps: list[dict] = []

    def step(self, raw: object) -> dict | None:
        """The model's next step, coerced — or None when it is dropped."""
        if self.seen >= MAX_STEPS:
            return None
        self.seen += 1
        if not isinstance(raw, dict):
            return None
        ops = []
        for o in (raw.get("ops") if isinstance(raw.get("ops"), list) else [])[:MAX_OPS]:
            op = op_out(o, pictures=self._pictures and self._picture_count < MAX_PICTURES,
                        selection=self._selection)
            if op is None:
                continue
            self._picture_count += op["kind"] == "picture"
            ops.append(op)
        say = _text(raw.get("say"), 900)
        if not (say or ops):
            return None
        step = {"say": say, "ops": ops}
        self.steps.append(step)
        return step

    def rest(self, data: dict) -> list[dict]:
        """Coerce the steps of the finished ``data`` not yet seen; returns those kept."""
        raw = data.get("steps") if isinstance(data.get("steps"), list) else []
        return [s for s in (self.step(r) for r in raw[self.seen:]) if s is not None]

    def script(self, data: dict) -> dict:
        """The whole script, from the steps kept and the finished ``data``."""
        if not self.steps:
            raise AppError(
                "The AI teacher could not put a lesson together. Try asking another way."
            )
        return {
            "title": _text(data.get("title"), 120) or "Lesson",
            "steps": self.steps,
            "check_question": _text(data.get("check_question"), 300),
        }


def script_out(data: dict, *, pictures: bool, selection: bool) -> dict:
    """The model's script, made safe to play. Always has a title and >= 1 step."""
    b = ScriptBuilder(pictures=pictures, selection=selection)
    b.rest(data)
    return b.script(data)


class StepScanner:
    """Finds the script's title and each whole step in its JSON as it is written.

    The model writes the script top to bottom — title, then steps, then the
    check question — so step one is complete long before the last is begun.
    This reads the text as it arrives and hands back each ``steps`` item the
    moment its closing brace is written, and the title once its string closes.
    Anything it cannot place is simply left for the finished text, which is
    parsed whole at the end (``ScriptBuilder.rest``).
    """

    def __init__(self) -> None:
        self._text = ""
        self._pos = 0
        self._stack: list[str] = []
        self._in_string = self._escape = False
        self._string_start = 0
        self._expect_key = False
        self._key: str | None = None
        self._step_start: int | None = None
        self._title_seen = False

    def feed(self, piece: str) -> list[tuple[str, object]]:
        """``("title", str)`` and ``("step", dict)`` events completed by ``piece``."""
        self._text += piece
        text = self._text
        out: list[tuple[str, object]] = []
        for i in range(self._pos, len(text)):
            c = text[i]
            if self._in_string:
                if self._escape:
                    self._escape = False
                elif c == "\\":
                    self._escape = True
                elif c == '"':
                    self._in_string = False
                    self._string_done(text, i, out)
                continue
            if c == '"':
                self._in_string, self._string_start = True, i
            elif c in "{[":
                self._stack.append(c)
                if c == "{" and len(self._stack) == 1:
                    self._expect_key = True
                if c == "{" and self._stack == ["{", "[", "{"] and self._key == "steps":
                    self._step_start = i
            elif c in "}]":
                if self._stack:
                    self._stack.pop()
                if c == "}" and self._stack == ["{", "["] and self._step_start is not None:
                    try:
                        out.append(("step", json.loads(text[self._step_start:i + 1])))
                    except ValueError:
                        pass
                    self._step_start = None
            elif c == "," and len(self._stack) == 1:
                self._expect_key = True
        self._pos = len(text)
        return out

    def _string_done(self, text: str, end: int, out: list) -> None:
        if len(self._stack) != 1:
            return
        try:
            value = json.loads(text[self._string_start:end + 1])
        except ValueError:
            return
        if self._expect_key:
            self._key, self._expect_key = value, False
        elif self._key == "title" and not self._title_seen:
            self._title_seen = True
            if _text(value, 120):
                out.append(("title", _text(value, 120)))


def spoken_summary(script: dict, limit: int = 600) -> str:
    """What the lesson said, short — kept as the conversation's record and sent
    back as history when the student follows up on the same board."""
    return _text(" ".join(s["say"] for s in script["steps"]), limit)


# ─── the call ────────────────────────────────────────────────────────────────
def _openai_content(prompt: str, image: str | None) -> object:
    if not image:
        return prompt
    return [
        {"type": "text", "text": prompt},
        {"type": "image_url", "image_url": {"url": image, "detail": "high"}},
    ]


def _anthropic_blocks(prompt: str, image: str | None) -> list[dict]:
    blocks: list[dict] = []
    if image:
        media, b64 = image[5:].split(";base64,", 1)
        blocks.append({"type": "image",
                       "source": {"type": "base64", "media_type": media, "data": b64}})
    blocks.append({"type": "text", "text": prompt})
    return blocks


async def structured(
    provider,
    *,
    system: str,
    prompt: str,
    image: str | None,
    max_tokens: int,
) -> tuple[dict, str]:
    """One structured call, with or without an image. Returns (data, model)."""
    if isinstance(provider, OpenAIProvider):
        data = await provider.json_chat(system=system, content=_openai_content(prompt, image),
                                        schema_name="lesson", schema=SCHEMA,
                                        max_tokens=max_tokens)
        return data, ai_context.last_model() or provider.model
    if isinstance(provider, AnthropicProvider):
        resp = await provider.raw.messages.create(
            model=provider.model,
            max_tokens=max_tokens,
            system=system,
            output_config={"format": {"type": "json_schema", "schema": SCHEMA}},
            messages=[{"role": "user", "content": _anthropic_blocks(prompt, image)}],
        )
        ai_context.record(*AnthropicProvider._tokens(resp), model=provider.model)
        text = next((b.text for b in resp.content if getattr(b, "type", None) == "text"), "")
        return parse_json_object(text), provider.model
    raise AppError("AI is not set up for this school yet, so the AI teacher cannot teach.")


async def stream(
    provider,
    *,
    system: str,
    prompt: str,
    image: str | None,
    max_tokens: int,
):
    """``structured``, read as it is written: yields the script's JSON text in pieces.

    Token usage is recorded (``app.ai_context``) once the stream is read to its end.
    """
    if isinstance(provider, OpenAIProvider):
        async for piece in provider.stream(
            max_completion_tokens=max_tokens,
            messages=[{"role": "system", "content": system},
                      {"role": "user", "content": _openai_content(prompt, image)}],
            response_format={"type": "json_schema", "json_schema": {
                "name": "lesson", "strict": True, "schema": SCHEMA}},
        ):
            yield piece
        return
    if isinstance(provider, AnthropicProvider):
        async with provider.raw.messages.stream(
            model=provider.model,
            max_tokens=max_tokens,
            system=system,
            output_config={"format": {"type": "json_schema", "schema": SCHEMA}},
            messages=[{"role": "user", "content": _anthropic_blocks(prompt, image)}],
        ) as s:
            async for piece in s.text_stream:
                yield piece
            final = await s.get_final_message()
        ai_context.record(*AnthropicProvider._tokens(final), model=provider.model)
        return
    raise AppError("AI is not set up for this school yet, so the AI teacher cannot teach.")


__all__ = [
    "FEATURE",
    "LANGUAGES",
    "SCHEMA",
    "ScriptBuilder",
    "StepScanner",
    "clean_fn",
    "figure_out",
    "language",
    "op_out",
    "script_out",
    "spoken_summary",
    "stream",
    "structured",
    "system_prompt",
    "user_prompt",
]
