"""The tutor's voice and pictures — through the AI gateway, or direct.

Chat goes through ``app.llm``; speech and pictures are not chat completions, so
they have their own two paths here:

* **Behind the gateway** (a school server holding no provider key, or the
  control plane on this same server): ``/audio/speech`` and
  ``/images/generations`` on the gateway, with the caller's ``X-Skolar-*``
  headers. The gateway checks the plan, picks the model the super admin routed
  and meters the call. Its refusals come back as ``AiRefused`` with their
  message, shown to the student as they stand.
* **Direct**: Sarvam with ``SARVAM_API_KEY`` for speech, and OpenAI's image
  API for pictures when OpenAI is the configured provider.

Neither path falls back to the other: a school told to go through the gateway
must not quietly bill a key on its own server.
"""

from __future__ import annotations

import httpx
from skolar_common.exceptions import AppError
from skolar_common.speech import MAX_CHARS, SARVAM_URL, SpeechError, sarvam_speech, speech_chunks

from app import ai_context
from app.llm import AiRefused, OpenAIProvider
from app.settings import AiSettings

VOICE_FEATURE = "voice.tutor"
PICTURE_FEATURE = "images.tutor"

#: Added to every picture prompt, so a lesson's picture reads as a textbook
#: illustration and not as art — and carries no text, which image models spell
#: wrongly and the board writes better anyway.
PICTURE_STYLE = (
    " Clean, accurate educational illustration for a school textbook, plain white "
    "background, clear shapes, no text or letters in the image."
)


class MediaUnavailable(AppError):
    """Voice or pictures are not set up. The message is for the student."""

    code = "ai_media_unavailable"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.status_code = 503


def _gateway(provider) -> tuple[str, str] | None:
    """(base URL, key) of the AI gateway this server talks to, or None."""
    if isinstance(provider, OpenAIProvider) and provider.name == "gateway":
        client = provider.raw
        return str(client.base_url), str(client.api_key)
    return None


def voice_ready(provider, settings: AiSettings) -> bool:
    return _gateway(provider) is not None or bool(settings.sarvam_api_key)


def pictures_ready(provider) -> bool:
    return _gateway(provider) is not None or (
        isinstance(provider, OpenAIProvider) and provider.name == "openai"
    )


def _refusal(res: httpx.Response) -> Exception:
    """The gateway's error as the exception the student should see."""
    try:
        err = res.json().get("error") or {}
    except ValueError:
        err = {}
    code, message = str(err.get("code") or ""), str(err.get("message") or "")
    if res.status_code in (403, 429) and code.startswith("ai_"):
        return AiRefused(message or "AI is not available for this request.",
                         status=res.status_code, code=code)
    if res.status_code == 503 and message:
        return MediaUnavailable(message)
    return AppError("The AI service did not answer. Try again in a moment.")


async def speech(provider, settings: AiSettings, *, text: str, language: str) -> bytes:
    """MP3 of ``text`` read in ``language`` (a Sarvam code such as "hi-IN")."""
    text = text.strip()[:MAX_CHARS]
    if not text:
        raise AppError("There is nothing to read aloud.")
    gw = _gateway(provider)
    if gw is not None:
        base, key = gw
        body = {"input": text, "language": language}
        if settings.sarvam_speaker:
            body["voice"] = settings.sarvam_speaker
        try:
            async with httpx.AsyncClient(timeout=120) as c:
                res = await c.post(base.rstrip("/") + "/audio/speech", json=body,
                                   headers={"Authorization": f"Bearer {key}",
                                            **ai_context.gateway_headers()})
        except httpx.HTTPError as exc:
            raise AppError("The AI voice could not be reached. Try again in a moment.") from exc
        if res.status_code >= 400:
            raise _refusal(res)
        ai_context.record(len(text), 0, model="sarvam")
        return res.content
    if not settings.sarvam_api_key:
        raise MediaUnavailable("The AI voice is not set up for this school yet.")
    try:
        audio = await sarvam_speech(settings.sarvam_api_key, SARVAM_URL,
                                    model=settings.sarvam_model, chunks=speech_chunks(text),
                                    language=language, speaker=settings.sarvam_speaker or None)
    except (SpeechError, httpx.HTTPError) as exc:
        raise AppError("The AI voice could not read this. Try again in a moment.") from exc
    if not audio:
        raise AppError("The AI voice returned no audio.")
    ai_context.record(len(text), 0, model=settings.sarvam_model)
    return audio


async def picture(provider, settings: AiSettings, *, prompt: str) -> str:
    """One generated picture as a PNG data URL."""
    prompt = prompt.strip()[:1500]
    if not prompt:
        raise AppError("Describe the picture to make.")
    full = prompt + PICTURE_STYLE
    gw = _gateway(provider)
    if gw is not None:
        base, key = gw
        try:
            async with httpx.AsyncClient(timeout=180) as c:
                res = await c.post(
                    base.rstrip("/") + "/images/generations",
                    json={"prompt": full, "size": "1024x1024",
                          "quality": settings.ai_image_quality},
                    headers={"Authorization": f"Bearer {key}", **ai_context.gateway_headers()},
                )
        except httpx.HTTPError as exc:
            raise AppError("The picture service could not be reached.") from exc
        if res.status_code >= 400:
            raise _refusal(res)
        reply = res.json()
        b64 = next((i.get("b64_json") for i in reply.get("data") or [] if i.get("b64_json")),
                   None)
        u = reply.get("usage") or {}
        ai_context.record(int(u.get("input_tokens") or 0), int(u.get("output_tokens") or 0),
                          model=reply.get("model"))
    elif isinstance(provider, OpenAIProvider) and provider.name == "openai":
        resp = await provider.raw.images.generate(
            model=settings.ai_image_model_openai, prompt=full, size="1024x1024", n=1,
            quality=settings.ai_image_quality,
        )
        b64 = getattr(resp.data[0], "b64_json", None) if resp.data else None
        u = getattr(resp, "usage", None)
        ai_context.record(int(getattr(u, "input_tokens", 0) or 0),
                          int(getattr(u, "output_tokens", 0) or 0),
                          model=settings.ai_image_model_openai)
    else:
        raise MediaUnavailable("AI pictures are not set up for this school.")
    if not b64:
        raise AppError("The picture service returned no image.")
    return "data:image/png;base64," + b64


__all__ = [
    "MediaUnavailable",
    "PICTURE_FEATURE",
    "VOICE_FEATURE",
    "picture",
    "pictures_ready",
    "speech",
    "voice_ready",
]
