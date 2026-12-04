"""ai-service configuration.

Adds the AI-provider knobs on top of the shared base settings. All three provider
keys are optional — when none is set the service runs a deterministic offline
provider so every endpoint still works in a live demo.
"""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class AiSettings(BaseServiceSettings):
    service_name: str = "ai-service"
    service_port: int = 8005

    # Provider selection (see app.llm.build_provider). "auto" takes the first one
    # configured: the central AI gateway, then OpenAI (the platform default), then
    # Gemini, then Claude. Or name one: gateway | openai | gemini | anthropic.
    # Nothing configured -> offline MockProvider.
    ai_provider: str = "auto"
    anthropic_api_key: str = ""
    openai_api_key: str = ""
    gemini_api_key: str = ""

    # The central AI gateway (control plane). A school server in a multi-server
    # deployment sets these and no provider key at all: the gateway holds the
    # keys, chooses the model per feature, and meters tokens per school and user.
    # URL is the OpenAI-compatible base, e.g. https://admin.skolarbot.com/api/cp/ai/v1
    ai_gateway_url: str = ""
    ai_gateway_key: str = ""
    # When this server also runs the control plane (CP_ENABLED, the default)
    # and CELL_SECRET is set, AI calls go through the gateway on this same box
    # with no further configuration — which is what makes the central AI usage
    # dashboard complete on a single-server deployment too.
    cp_enabled: bool = True
    cell_secret: str = ""
    self_api_url: str = "http://127.0.0.1:8000"

    # Which engine runs the portal assistant. "provider" drives the configured
    # provider's own tool-calling loop (works on OpenAI, Gemini, the gateway and
    # Claude). "claude-agent-sdk" runs the Claude Agent SDK harness instead, and
    # needs ANTHROPIC_API_KEY and the Claude Code CLI on the host.
    ai_assistant_engine: str = "provider"

    # Which Claude model the tutor / report generator / website assistant uses.
    ai_model: str = "claude-opus-5"
    # Marking a student's work is the most consequential thing this service does
    # and the hardest to check afterwards, so it gets the strongest model rather
    # than the chat default.
    ai_model_grading: str = "claude-opus-5"
    # Cheaper model for mechanical work (sorting, extraction, short summaries).
    # Report §9: "use small models for simple jobs ... save the expensive models
    # for real writing."
    ai_model_small: str = "claude-haiku-4-5"
    # Used only when the OpenAI key is the one configured, so Claude and OpenAI
    # model names never mix in routing or in the price table.
    ai_model_openai: str = "gpt-4o"
    # Grading reads photographed pages and PDFs, so this must be a vision-capable
    # model — kept separate from ai_model_openai so the chatbot and the marker can
    # be moved independently.
    ai_model_grading_openai: str = "gpt-4o"
    ai_model_small_openai: str = "gpt-4o-mini"
    # Gemini, through Google's OpenAI-compatible endpoint. Both read images and
    # PDFs, so the grading model can stay on the same family.
    ai_model_gemini: str = "gemini-2.5-flash"
    ai_model_grading_gemini: str = "gemini-2.5-pro"
    ai_model_small_gemini: str = "gemini-2.5-flash-lite"

    # --- The AI teacher's voice and pictures ---------------------------------
    # Behind the AI gateway these are the gateway's business (the super admin
    # sets the Sarvam key and routes a picture model there). A server calling
    # providers directly uses its own: SARVAM_API_KEY for the voice, and the
    # OpenAI key for pictures when OpenAI is the provider.
    sarvam_api_key: str = ""
    sarvam_model: str = "bulbul:v3"
    # Empty = the model's own default speaker.
    sarvam_speaker: str = ""
    ai_image_model_openai: str = "gpt-image-1"
    # low | medium | high — gpt-image-1's cost scales with it.
    ai_image_quality: str = "medium"

    # --- Cost control (report §9) --------------------------------------------
    # Prices are per MILLION tokens, in the platform's minor currency unit, and
    # default to 0 deliberately: an operator must configure real rates before any
    # cost figure is reported, so the dashboard can never show an invented number.
    # Format: "<model>:<input>:<output>,<model>:<input>:<output>"
    ai_price_table: str = ""
    # Monthly ceiling per school, same unit. 0 = unlimited. When a school passes
    # this, requests degrade to the offline provider rather than failing, so a
    # budget overrun never takes a feature down mid-lesson.
    ai_monthly_budget_per_school: float = 0.0
    # Token allowances for a school the control plane has not pushed a plan to
    # yet, enforced when this server calls a provider directly (behind the
    # gateway the control plane enforces the plan's own). They were absent, so
    # such a school's AI was unmetered. Per month, per school and per person,
    # the platform's plan defaults (control-plane app.policy). 0 = no cap.
    ai_default_monthly_tokens: int = 5_000_000
    ai_default_user_monthly_tokens: int = 200_000
    # --- Free trial (the four-chat gate) -------------------------------------
    # How many assistant chats one PERSON gets in one portal before the upgrade
    # prompt. Counted for the life of the account, not per day: the fifth
    # question is the conversion moment, and a nightly reset never produces one.
    # 0 disables the gate entirely — for a school that has paid, set it there
    # rather than here, by moving their trial rows onto a non-free plan.
    ai_free_chats_per_portal: int = 4
    # Schools the gate does not apply to, as a comma-separated list of school
    # ids — the DEMO school, so a prospect trying the product is not stopped at
    # four questions by a wall meant for converting a school that already uses
    # it. Narrower than setting the limit to 0, which would unmeter every school
    # on the platform. Note what this costs: the demo signs anyone in with no
    # account, and a chat is $0.011-$0.029, so give the school a ceiling with
    # ai_monthly_budget_per_school (past it, answers degrade to the offline
    # provider rather than failing).
    ai_unmetered_school_ids: str = ""

    def free_chats_for(self, school_id: object) -> int:
        """The trial limit that applies to one school; 0 means no gate."""
        exempt = {s.strip().lower() for s in self.ai_unmetered_school_ids.split(",") if s.strip()}
        return 0 if str(school_id).lower() in exempt else self.ai_free_chats_per_portal

    # --- Per-person rate limits (app.api.ratelimit) -------------------------
    # The plan caps what a school spends in a month; these cap how fast ONE
    # signed-in person can spend it, so a script on one token cannot use the
    # school's month in an afternoon. Generous on purpose: a real classroom
    # should never meet them. Per user id, per minute and per day; 0 = off.
    ai_user_per_minute: int = 20
    ai_user_per_day: int = 300
    # A lesson reads each step aloud, one call a step (up to 14 a lesson).
    ai_speech_per_minute: int = 60
    ai_speech_per_day: int = 2000
    # The dearest call there is, and a lesson asks for at most two.
    ai_picture_per_minute: int = 10
    ai_picture_per_day: int = 60
    # Marking runs under the teacher who set the task, once per hand-in, so a
    # whole class submitting at the deadline counts against one teacher.
    ai_grading_per_minute: int = 120
    ai_grading_per_day: int = 2000

    # Cache TTL for identical prompts. Report §9: "repeated syllabus questions are
    # where the margin comes from at our price point."
    ai_cache_ttl_seconds: int = 86_400

    # Where this server's ERP API is, for saving smart-board notes into My Notes.
    erp_service_url: str = "http://localhost:8000"

    # Retrieval knobs for the RAG tutor.
    rag_top_k: int = 4
    chunk_chars: int = 900


@lru_cache
def get_settings() -> AiSettings:
    return AiSettings()  # type: ignore[call-arg]
