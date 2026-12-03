"""AI calls the Skolar AI app made for a school, entered in this service's ledger.

The Skolar AI app (Skolar-Ai/) tutors a school's students with its own models
and meters each call in its own database. The principal's AI Tutor page reads
``ai_usage`` here, so a student's questions there never showed (RPT-105). It
posts each call made by a person signed in from this ERP to this route —
server to server, with the internal service token, and never the prompt or
the answer.
"""

from __future__ import annotations

import hmac
import uuid

from fastapi import APIRouter, Depends, Header, Response, status
from pydantic import BaseModel, Field
from skolar_common.exceptions import UnauthorizedError

from app.api.deps import get_governor
from app.governor import Governor
from app.settings import get_settings

router = APIRouter(prefix="/api/ai/internal", tags=["internal"])


_DEFAULT_TOKEN = "dev-internal-token-change-me"


async def _internal(x_internal_token: str | None = Header(default=None)) -> None:
    s = get_settings()
    # This route is reachable through the public proxy: a server still on the
    # shipped default token would let anyone write its ledger.
    if s.is_production and s.internal_service_token == _DEFAULT_TOKEN:
        raise UnauthorizedError("Internal calls are off: INTERNAL_SERVICE_TOKEN is not set")
    if not x_internal_token or not hmac.compare_digest(x_internal_token, s.internal_service_token):
        raise UnauthorizedError("Invalid internal token")


class ExternalUsage(BaseModel):
    school_id: uuid.UUID
    # The ERP user id of the person who asked.
    actor_id: str = Field(min_length=1, max_length=64)
    # In this ledger's words: tutor_answer for a tutor answer, as the ERP tutor writes it.
    feature: str = Field(pattern=r"^[a-z0-9_.:-]{1,64}$")
    model: str = Field(min_length=1, max_length=80)
    tokens_in: int = Field(default=0, ge=0)
    tokens_out: int = Field(default=0, ge=0)
    # Answered from the content bank rather than a model.
    cached: bool = False
    status: str = Field(default="ok", pattern=r"^(ok|error)$")
    error: str | None = Field(default=None, max_length=200)


@router.post("/usage", status_code=status.HTTP_204_NO_CONTENT,
             dependencies=[Depends(_internal)])
async def record_usage(body: ExternalUsage, governor: Governor = Depends(get_governor)) -> Response:
    await governor.record_external(
        school_id=str(body.school_id), feature=body.feature, model=body.model,
        tokens_in=body.tokens_in, tokens_out=body.tokens_out, cached=body.cached,
        status=body.status, error=body.error, actor_id=body.actor_id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
