"""LLM provider abstraction for the AI Engine.

Three providers implement the same task-specific interface:

* ``OpenAIProvider`` — any OpenAI-compatible chat-completions API. It serves
  three backends with one class: OpenAI itself (the default), Google Gemini
  through its OpenAI-compatible endpoint, and the platform's own central AI
  gateway, which a school server uses so that no provider key sits on it.
* ``AnthropicProvider`` — Claude through the official Anthropic SDK, for a
  deployment that chooses it explicitly.
* ``MockProvider`` — a deterministic, offline provider that produces genuinely
  useful, grounded output from the retrieved context / supplied scores, so every
  endpoint still runs with no key configured.

Token counts and the model that actually answered are recorded per request in
``app.ai_context`` rather than on the provider, which is a process-wide
singleton shared by every request in flight.
"""

from __future__ import annotations

from typing import Protocol

from skolar_common.exceptions import AppError
from skolar_common.llm_compat import BASE_URLS, adapt_request, usage_of

from app import ai_context
from app.settings import AiSettings

TUTOR_SYSTEM = (
    "You are Skolar AI Tutor, a patient, encouraging teacher for school students. "
    "Answer using the student's course material when it is provided, and say so when "
    "you are drawing on general knowledge instead. Explain step by step, in clear, "
    "age-appropriate language. Keep answers focused and never fabricate facts."
)

REPORT_SYSTEM = (
    "You are Skolar AI, writing concise, constructive academic performance reports "
    "for schools. Be specific and encouraging, highlight strengths and concrete areas "
    "to improve, and base every statement on the marks provided. No fabricated data."
)


class AiRefused(AppError):
    """AI refused by policy: a plan without this feature, AI off, or a token limit.

    Raised by the central AI gateway's answer, or by this server's own check of
    the policy the control plane pushed. Distinct from an outage. Its message is
    written for the person asking and is shown to them as-is; it answers with
    its own status (403 or 429) because it is an AppError.
    """

    is_ai_refusal = True

    def __init__(self, message: str, *, status: int, code: str) -> None:
        super().__init__(message)
        self.status = self.status_code = status
        self.code = code

    @classmethod
    def from_gateway(cls, exc: Exception) -> AiRefused | None:
        status = getattr(exc, "status_code", None)
        body = getattr(exc, "body", None)
        # The SDK hands over the inner "error" object when the body has one, and
        # the whole body otherwise — accept either.
        err = body.get("error", body) if isinstance(body, dict) else None
        code = str(err.get("code", "")) if isinstance(err, dict) else ""
        if status in (403, 429) and code.startswith("ai_"):
            return cls(str(err.get("message") or "AI is not available for this request."),
                       status=int(status), code=str(err["code"]))
        return None


class LLMProvider(Protocol):
    name: str
    model: str
    live: bool

    async def tutor_answer(self, *, question: str, context: list[dict]) -> str: ...

    async def report(
        self, *, student_name: str, kind: str, subjects: list[dict], notes: str | None
    ) -> str: ...


# --------------------------------------------------------------------------- #
# Real provider — Claude via the official Anthropic SDK.
# --------------------------------------------------------------------------- #
class AnthropicProvider:
    name = "anthropic"
    live = True

    def __init__(self, *, api_key: str, model: str) -> None:
        from anthropic import AsyncAnthropic  # imported lazily so mock-only runs need no dep

        self.model = model
        self._client = AsyncAnthropic(api_key=api_key)

    @property
    def raw(self):
        """The underlying ``AsyncAnthropic`` client.

        The ``LLMProvider`` protocol is text-in/text-out, which is all the tutor
        and assistant need. Grading needs the rest of the Messages API — image
        and document blocks to read a photographed page, and a JSON schema so a
        mark comes back as a number rather than prose to be regex'd — so it
        reaches for the client itself.
        """
        return self._client

    @property
    def last_usage(self) -> tuple[int, int]:
        """This request's most recent token counts (see ``app.ai_context``)."""
        return ai_context.last_usage()

    @staticmethod
    def _tokens(resp) -> tuple[int, int]:
        """Billed input (fresh + cache-write + cache-read) and output tokens.

        The plain Claude path used to discard ``usage`` entirely, so every tutor
        answer and report generated on Claude entered the ledger as 0 tokens.
        """
        u = getattr(resp, "usage", None)
        if u is None:
            return 0, 0
        billed_in = sum(int(getattr(u, k, 0) or 0) for k in
                        ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))
        return billed_in, int(getattr(u, "output_tokens", 0) or 0)

    async def _complete(self, *, system: str, prompt: str, max_tokens: int) -> str:
        resp = await self._client.messages.create(
            model=self.model,
            max_tokens=max_tokens,
            system=system,
            thinking={"type": "adaptive"},
            messages=[{"role": "user", "content": prompt}],
        )
        ai_context.record(*self._tokens(resp), model=getattr(resp, "model", None) or self.model)
        # Adaptive thinking yields thinking + text blocks; keep the text.
        text = "".join(b.text for b in resp.content if getattr(b, "type", None) == "text")
        return text.strip()

    async def tutor_answer(self, *, question: str, context: list[dict]) -> str:
        if context:
            joined = "\n\n".join(f"[{c['title']}]\n{c['content']}" for c in context)
            prompt = (
                f"Course material:\n{joined}\n\n"
                f"Student question: {question}\n\n"
                "Answer using the material above where relevant."
            )
        else:
            prompt = (
                f"No specific course material was found for this question.\n\n"
                f"Student question: {question}\n\n"
                "Answer from general knowledge and note that it isn't from their materials."
            )
        return await self._complete(system=TUTOR_SYSTEM, prompt=prompt, max_tokens=3000)

    async def agent(
        self, *, system: str, messages: list[dict], tools: list[dict], execute,
        max_rounds: int = 5, max_tokens: int = 2000, require_tool: bool = False,
    ) -> str:
        """Tool-calling loop: the model calls read-only ERP tools, we run them and
        feed the results back until it answers.

        This is the counterpart of ``OpenAIProvider.agent``, and its absence was
        a silent hole: the assistant route branches on ``hasattr(provider,
        "agent")``, so with an Anthropic key configured — the *preferred* branch
        in ``build_provider`` — every portal's chatbot fell through to a plain
        tutor answer with no tools and the wrong system prompt. It looked like it
        worked, and answered from nothing.

        ``require_tool`` makes the first round call a tool. Claude refuses a forced
        tool with thinking on, and a turn that continues without its thinking blocks
        must stay without them, so such a turn runs without thinking throughout.
        """

        convo: list[dict] = [dict(m) for m in messages]
        last_text = ""
        tin = tout = 0
        for round_no in range(max_rounds):
            mode = {"thinking": {"type": "adaptive"}} if not require_tool else (
                {"tool_choice": {"type": "any"}} if round_no == 0 else {}
            )
            resp = await self._client.messages.create(
                model=self.model,
                max_tokens=max_tokens,
                system=system,
                tools=tools or [],
                messages=convo,
                **mode,
            )
            a, b = self._tokens(resp)
            tin, tout = tin + a, tout + b
            ai_context.record(tin, tout, model=self.model)
            last_text = "".join(
                b.text for b in resp.content if getattr(b, "type", None) == "text"
            ).strip() or last_text
            calls = [b for b in resp.content if getattr(b, "type", None) == "tool_use"]
            if not calls:
                break
            # Thinking blocks must be echoed back unchanged on the same model, so
            # the assistant turn is replayed whole rather than rebuilt from text.
            convo.append({"role": "assistant", "content": resp.content})
            results = []
            for call in calls:
                try:
                    result = await execute(call.name, call.input or {})
                except Exception as exc:  # noqa: BLE001
                    result = f"tool error: {exc}"
                results.append({
                    "type": "tool_result", "tool_use_id": call.id,
                    "content": str(result)[:4000],
                })
            # Every result in ONE user message: splitting them across several
            # teaches the model to stop calling tools in parallel.
            convo.append({"role": "user", "content": results})
        return last_text or "I couldn't find an answer for that."

    async def report(
        self, *, student_name: str, kind: str, subjects: list[dict], notes: str | None
    ) -> str:
        lines = [f"- {s['name']}: {s['score']} / {s['max']}" for s in subjects]
        prompt = (
            f"Write a {kind} report for the student '{student_name}'.\n\n"
            f"Marks:\n" + ("\n".join(lines) if lines else "(no marks supplied)") + "\n\n"
            + (f"Teacher notes: {notes}\n\n" if notes else "")
            + "Structure: a short summary, strengths, areas to improve, and next steps."
        )
        return await self._complete(system=REPORT_SYSTEM, prompt=prompt, max_tokens=2500)


# --------------------------------------------------------------------------- #
# Real provider — any OpenAI-compatible API (OpenAI, Gemini, the AI gateway).
# --------------------------------------------------------------------------- #
class OpenAIProvider:
    """OpenAI-compatible chat-completions, reporting real token usage.

    One class, three backends, chosen by ``name``:

    * ``openai``  — OpenAI itself.
    * ``gemini``  — Google Gemini through its OpenAI-compatible endpoint.
    * ``gateway`` — the platform's central AI gateway. The school server holds
      only its own gateway key; the gateway holds the provider keys, picks the
      model for each feature, and meters tokens per school and per user from the
      ``X-Skolar-*`` headers this class attaches (``app.ai_context``).

    Requests are written once in OpenAI's shape and adapted per backend by
    ``skolar_common.llm_compat`` — a gateway request is sent in OpenAI's shape
    and the gateway adapts it for whichever provider it forwards to.

    The governor needs true counts to price a call: estimating from character
    length would make every cost figure a guess, and the whole point of the
    ledger is that the Rs. 49 question gets a measured answer. They are recorded
    per request in ``app.ai_context``.
    """

    live = True

    def __init__(self, *, api_key: str, model: str, name: str = "openai",
                 base_url: str | None = None, grading_model: str | None = None) -> None:
        from openai import AsyncOpenAI  # lazily imported so mock-only runs need no dep

        self.name = name
        self.model = model
        #: Grading reads photographed pages, so it may need a different (vision)
        #: model from the chat default.
        self.grading_model = grading_model or model
        # The gateway adapts for its own backend, so a gateway request is sent in
        # OpenAI's shape; a direct Gemini request is adapted here.
        self._dialect = "openai" if name in ("openai", "gateway") else name
        self._client = AsyncOpenAI(api_key=api_key, base_url=base_url or BASE_URLS.get(name))

    @property
    def last_usage(self) -> tuple[int, int]:
        """This request's most recent token counts (see ``app.ai_context``)."""
        return ai_context.last_usage()

    @property
    def raw(self):
        """The underlying ``AsyncOpenAI`` client."""
        return self._client

    async def create(self, **payload):
        """One chat-completions call: adapted, attributed, and metered.

        Every call in this service goes through here, so the dialect adaptation,
        the gateway headers and the usage record cannot be forgotten by a caller.
        """
        payload.setdefault("model", self.model)
        body = adapt_request(self._dialect, payload)
        headers = ai_context.gateway_headers() if self.name == "gateway" else None
        try:
            resp = await self._client.chat.completions.create(**body, extra_headers=headers)
        except Exception as exc:
            refusal = AiRefused.from_gateway(exc) if self.name == "gateway" else None
            if refusal is not None:
                raise refusal from exc
            raise
        ai_context.record(*usage_of(resp), model=getattr(resp, "model", None) or body["model"])
        return resp

    async def _complete(self, *, system: str, prompt: str, max_tokens: int) -> str:
        resp = await self.create(
            max_completion_tokens=max_tokens,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
        )
        return (resp.choices[0].message.content or "").strip()

    async def json_chat(self, *, system: str, content, schema_name: str, schema: dict,
                        max_tokens: int = 2500, model: str | None = None) -> dict:
        """A structured reply, parsed. Raises ValueError when it is not a JSON object.

        ``content`` is the user turn: a string, or a list of content parts when
        images or files travel with it.
        """

        resp = await self.create(
            model=model or self.model,
            max_completion_tokens=max_tokens,
            messages=[{"role": "system", "content": system},
                      {"role": "user", "content": content}],
            response_format={"type": "json_schema", "json_schema": {
                "name": schema_name, "strict": True, "schema": schema}},
        )
        choice = resp.choices[0]
        if getattr(choice.message, "refusal", None):
            raise ValueError(f"The model declined: {choice.message.refusal}")
        return parse_json_object(choice.message.content)

    async def stream(self, **payload):
        """``create`` with ``stream=True``: yields the reply's text as it is written.

        Usage comes on the stream's last chunk, so it is recorded (``app.ai_context``)
        only once the stream has been read to the end.
        """
        payload.setdefault("model", self.model)
        body = adapt_request(self._dialect, {**payload, "stream": True})
        if self._dialect == "openai":
            # Gemini's compatible endpoint does not take this, and reports usage anyway.
            body["stream_options"] = {"include_usage": True}
        headers = ai_context.gateway_headers() if self.name == "gateway" else None
        try:
            chunks = await self._client.chat.completions.create(**body, extra_headers=headers)
        except Exception as exc:
            refusal = AiRefused.from_gateway(exc) if self.name == "gateway" else None
            if refusal is not None:
                raise refusal from exc
            raise
        tokens, model = (0, 0), body["model"]
        async for chunk in chunks:
            if getattr(chunk, "usage", None):
                tokens = usage_of(chunk)
            model = getattr(chunk, "model", None) or model
            for choice in chunk.choices or []:
                delta = getattr(choice, "delta", None)
                if getattr(delta, "refusal", None):
                    raise ValueError(f"The model declined: {delta.refusal}")
                if getattr(delta, "content", None):
                    yield delta.content
        ai_context.record(*tokens, model=model)

    async def agent(
        self, *, system: str, messages: list[dict], tools: list[dict], execute,
        max_rounds: int = 5, max_tokens: int = 800, require_tool: bool = False,
    ) -> str:
        """Tool-calling loop: the model may call read-only ERP tools, we run them
        and feed results back, until it produces a final answer. `execute` is an
        async callable (name, args) -> str that runs a tool scoped to the caller."""
        import json

        # Tools arrive in Anthropic's shape (see assistant.tools_for) and are
        # converted here, so nothing above this line has to know which provider
        # is configured.
        tools = [
            t if t.get("type") == "function" else
            {"type": "function", "function": {
                "name": t["name"], "description": t.get("description", ""),
                "parameters": t.get("input_schema", {}),
            }}
            for t in (tools or [])
        ]
        convo: list[dict] = [{"role": "system", "content": system}, *messages]
        tin = tout = 0
        last_text = ""
        for round_no in range(max_rounds):
            choice = "required" if require_tool and round_no == 0 else "auto"
            extra = {"tools": tools, "tool_choice": choice} if tools else {}
            resp = await self.create(messages=convo, max_completion_tokens=max_tokens, **extra)
            a, b = ai_context.last_usage()
            tin, tout = tin + a, tout + b
            m = resp.choices[0].message
            last_text = (m.content or "").strip()
            calls = getattr(m, "tool_calls", None)
            if not calls:
                break
            convo.append({
                "role": "assistant", "content": m.content,
                "tool_calls": [
                    {"id": tc.id, "type": "function",
                     "function": {"name": tc.function.name, "arguments": tc.function.arguments}}
                    for tc in calls
                ],
            })
            for tc in calls:
                try:
                    args = json.loads(tc.function.arguments or "{}")
                except Exception:  # noqa: BLE001
                    args = {}
                try:
                    result = await execute(tc.function.name, args)
                except Exception as exc:  # noqa: BLE001
                    result = f"tool error: {exc}"
                convo.append({"role": "tool", "tool_call_id": tc.id, "content": str(result)[:4000]})
        # The whole loop, not its last round: each round re-sends the thread.
        ai_context.record(tin, tout, model=ai_context.last_model())
        return last_text or "I couldn't find an answer for that."

    async def tutor_answer(self, *, question: str, context: list[dict]) -> str:
        if context:
            joined = "\n\n".join(f"[{c['title']}]\n{c['content']}" for c in context)
            prompt = (
                f"Course material:\n{joined}\n\n"
                f"Student question: {question}\n\n"
                "Answer using the material above where relevant."
            )
        else:
            prompt = (
                f"No specific course material was found for this question.\n\n"
                f"Student question: {question}\n\n"
                "Answer from general knowledge and note that it isn't from their materials."
            )
        return await self._complete(system=TUTOR_SYSTEM, prompt=prompt, max_tokens=3000)

    async def report(
        self, *, student_name: str, kind: str, subjects: list[dict], notes: str | None
    ) -> str:
        lines = [f"- {s['name']}: {s['score']} / {s['max']}" for s in subjects]
        prompt = (
            f"Write a {kind} report for the student '{student_name}'.\n\n"
            f"Marks:\n" + ("\n".join(lines) if lines else "(no marks supplied)") + "\n\n"
            + (f"Teacher notes: {notes}\n\n" if notes else "")
            + "Structure: a short summary, strengths, areas to improve, and next steps."
        )
        return await self._complete(system=REPORT_SYSTEM, prompt=prompt, max_tokens=2500)


def parse_json_object(text: str | None) -> dict:
    """A model's reply as a JSON object. Raises ValueError otherwise.

    A compatible endpoint in json_object mode may still wrap the object in a
    code fence or a line of preamble, so the outermost braces are taken rather
    than the framing trusted.
    """
    import json

    raw = (text or "").strip()
    if "{" in raw and not raw.startswith("{"):
        raw = raw[raw.index("{"): raw.rindex("}") + 1]
    try:
        data = json.loads(raw)
    except (json.JSONDecodeError, TypeError, ValueError) as exc:
        raise ValueError("The model did not return valid JSON") from exc
    if not isinstance(data, dict):
        raise ValueError("The model did not return a JSON object")
    return data


# --------------------------------------------------------------------------- #
# Offline provider — deterministic, grounded, no network.
# --------------------------------------------------------------------------- #
_OFFLINE_NOTE = (
    "\n\n_— Skolar AI Tutor is in offline demo mode. Configure an AI provider "
    "(OPENAI_API_KEY, GEMINI_API_KEY or the AI gateway) to enable full answers._"
)


def _trim(text: str, limit: int = 480) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + "…"


class MockProvider:
    name = "mock"
    live = False

    def __init__(self, *, model: str) -> None:
        self.model = model

    async def tutor_answer(self, *, question: str, context: list[dict]) -> str:
        if context:
            body = "\n\n".join(
                f"**{c['title']}**\n{_trim(c['content'])}" for c in context[:2]
            )
            return (
                f"Here's what your course material says about your question — "
                f"“{question.strip()}”:\n\n{body}\n\n"
                "**In short:** review the points above, and try restating them in your "
                "own words to check your understanding." + _OFFLINE_NOTE
            )
        return (
            f"Great question — “{question.strip()}”. I couldn't find this in your "
            "uploaded course material, so here's how to approach it: break the problem "
            "into smaller parts, recall the definitions involved, and work through one "
            "example step by step. Ask your teacher to add the relevant notes to Skolar "
            "so I can ground future answers in your syllabus." + _OFFLINE_NOTE
        )

    async def report(
        self, *, student_name: str, kind: str, subjects: list[dict], notes: str | None
    ) -> str:
        if not subjects:
            return (
                f"**{kind.title()} report — {student_name}**\n\n"
                "No marks were provided, so this report summarises qualitative notes only.\n\n"
                + (f"Teacher notes: {notes}\n" if notes else "Add subject marks to generate a full analysis.")
            )
        pct = [(s["name"], 100.0 * float(s["score"]) / float(s["max"]) if s["max"] else 0.0)
               for s in subjects]
        avg = sum(p for _, p in pct) / len(pct)
        top = max(pct, key=lambda x: x[1])
        low = min(pct, key=lambda x: x[1])
        band = ("excellent" if avg >= 85 else "strong" if avg >= 70
                else "satisfactory" if avg >= 50 else "needs attention")
        rows = "\n".join(f"- {name}: {p:.0f}%" for name, p in pct)
        return (
            f"**{kind.title()} report — {student_name}**\n\n"
            f"Overall performance is **{band}**, with an average of **{avg:.0f}%** "
            f"across {len(pct)} subject(s).\n\n"
            f"**By subject**\n{rows}\n\n"
            f"**Strengths:** strongest in **{top[0]}** ({top[1]:.0f}%). "
            f"This is a solid foundation to build on.\n\n"
            f"**To improve:** **{low[0]}** ({low[1]:.0f}%) needs the most focus. "
            "Targeted practice and reviewing fundamentals here will lift the overall average.\n\n"
            f"**Next steps:** keep up consistent revision, seek help early on weaker topics, "
            "and set a small measurable goal for the next assessment."
            + (f"\n\n_Teacher notes: {notes}_" if notes else "")
        )


def build_provider(settings: AiSettings) -> LLMProvider:
    """The provider this deployment runs on.

    ``AI_PROVIDER`` names one explicitly. Left at ``auto``, the first that is
    configured wins, in this order:

    1. the central AI gateway (``AI_GATEWAY_URL`` + ``AI_GATEWAY_KEY``) — a
       school server in a multi-server deployment holds no provider key at all
       — or, with neither set, the control plane on this same server when
       ``CELL_SECRET`` is set;
    2. OpenAI — the platform default;
    3. Gemini;
    4. Claude;
    5. the offline mock.

    An explicitly named provider without its key falls back to the mock rather
    than to a different provider: a deployment told to use Gemini must not
    quietly bill OpenAI instead.
    """
    choice = (settings.ai_provider or "auto").strip().lower()
    # The gateway: an explicit one, or the control plane on this same server.
    gw_url, gw_key = settings.ai_gateway_url, settings.ai_gateway_key
    if not (gw_url and gw_key) and settings.cp_enabled and settings.cell_secret:
        gw_url = settings.self_api_url.rstrip("/") + "/api/cp/ai/v1"
        gw_key = settings.cell_secret

    def gateway():
        return OpenAIProvider(api_key=gw_key, model="auto", name="gateway",
                              base_url=gw_url.rstrip("/") + "/", grading_model="auto")

    def openai():
        return OpenAIProvider(api_key=settings.openai_api_key, model=settings.ai_model_openai,
                              grading_model=settings.ai_model_grading_openai)

    def gemini():
        return OpenAIProvider(api_key=settings.gemini_api_key, model=settings.ai_model_gemini,
                              name="gemini", grading_model=settings.ai_model_grading_gemini)

    def anthropic():
        return AnthropicProvider(api_key=settings.anthropic_api_key, model=settings.ai_model)

    available = {
        "gateway": (bool(gw_url and gw_key), gateway),
        "openai": (bool(settings.openai_api_key), openai),
        "gemini": (bool(settings.gemini_api_key), gemini),
        "anthropic": (bool(settings.anthropic_api_key), anthropic),
    }
    if choice in available:
        ok, make = available[choice]
        return make() if ok else MockProvider(model=settings.ai_model_openai)
    for ok, make in available.values():
        if ok:
            return make()
    return MockProvider(model=settings.ai_model_openai)


def model_pair(provider, settings: AiSettings) -> tuple[str, str]:
    """(large, small) model names the governor routes to for this provider.

    Routing must name the models the ACTIVE provider will really call, or the
    ledger records the wrong model and prices it from the wrong row. Behind the
    gateway the choice is the gateway's, so the cell asks for "auto" and records
    whichever model the gateway reports.
    """
    name = getattr(provider, "name", "")
    if name == "gateway":
        return "auto", "auto"
    if name == "openai":
        return settings.ai_model_openai, settings.ai_model_small_openai
    if name == "gemini":
        return settings.ai_model_gemini, settings.ai_model_small_gemini
    return settings.ai_model, settings.ai_model_small


def openai_client(provider) -> object | None:
    """The OpenAI-compatible provider behind ``provider``, or None.

    None means this deployment is running Claude or the mock, so a caller
    wanting the chat-completions API must take its other branch rather than
    guess. Returns the provider (not its raw client) so calls go through
    ``OpenAIProvider.create`` and are adapted, attributed and metered.
    """
    return provider if isinstance(provider, OpenAIProvider) else None


def anthropic_client(provider) -> object | None:
    """The raw Anthropic client behind a provider, or None.

    None means this deployment is running the mock or an OpenAI-compatible
    provider. Callers that need Claude's vision API must fail honestly on None
    rather than substitute a guess — a fabricated mark is worse than no mark.
    """
    return getattr(provider, "raw", None) if isinstance(provider, AnthropicProvider) else None
