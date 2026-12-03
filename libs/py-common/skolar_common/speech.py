"""Text-to-speech through Sarvam — shared by the AI gateway and a school server
that calls Sarvam directly.

Sarvam reads Indian languages (and Indian English) natively, which is why the
tutor's voice is Sarvam's rather than a general-purpose provider's. Its
per-call limit is 1500 characters on bulbul:v2 and more on v3, so text is cut
below the smaller, at sentence ends (the Devanagari danda included), and the
MP3 pieces are joined.
"""

from __future__ import annotations

import base64
import re

import httpx

SARVAM_URL = "https://api.sarvam.ai/"
CHUNK_CHARS = 1400
MAX_CHARS = 5000


class SpeechError(Exception):
    """Sarvam refused or failed. The message is for the log, not the student."""


def speech_chunks(text: str, size: int = CHUNK_CHARS) -> list[str]:
    """``text`` in pieces of at most ``size``, cut at sentence ends, then words."""
    chunks: list[str] = []
    for part in re.split(r"(?<=[.!?।])\s+", text.strip()):
        while len(part) > size:
            cut = part.rfind(" ", 0, size)
            cut = cut if cut > 0 else size
            chunks.append(part[:cut].strip())
            part = part[cut:].strip()
        if not part:
            continue
        if chunks and len(chunks[-1]) + len(part) + 1 <= size:
            chunks[-1] = f"{chunks[-1]} {part}"
        else:
            chunks.append(part)
    return [c for c in chunks if c]


async def sarvam_speech(
    key: str,
    base: str,
    *,
    model: str,
    chunks: list[str],
    language: str,
    speaker: str | None,
    timeout: float = 120.0,
) -> bytes:
    """MP3 audio for ``chunks``, concatenated. Raises SpeechError or httpx.HTTPError."""
    audio = bytearray()
    async with httpx.AsyncClient(timeout=timeout) as c:
        for piece in chunks:
            body = {"text": piece, "target_language_code": language, "model": model,
                    "output_audio_codec": "mp3"}
            if speaker:
                body["speaker"] = speaker
            res = await c.post((base or SARVAM_URL).rstrip("/") + "/text-to-speech", json=body,
                               headers={"api-subscription-key": key})
            if res.status_code >= 400:
                raise SpeechError(f"sarvam answered {res.status_code}: {res.text[:300]}")
            for b64 in res.json().get("audios") or []:
                audio.extend(base64.b64decode(b64))
    return bytes(audio)


__all__ = ["CHUNK_CHARS", "MAX_CHARS", "SARVAM_URL", "SpeechError", "sarvam_speech",
           "speech_chunks"]
