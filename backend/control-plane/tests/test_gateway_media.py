"""The gateway's voice and pictures: routed, refused and metered like chat."""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app import gateway  # noqa: E402
from skolar_common.speech import speech_chunks  # noqa: E402
from app.models import AiModel, AiRoute, CpSchool, Plan, ProviderKey  # noqa: E402

DEPLOYMENT = SimpleNamespace(id=uuid.uuid4())
SCHOOL = uuid.uuid4()


class FakeDb:
    """Just enough of AsyncSession: get() by (class, key), add() and flush()."""

    def __init__(self, rows: dict | None = None) -> None:
        self.rows = rows or {}
        self.added: list = []

    async def get(self, cls, key):
        return self.rows.get((cls, key))

    def add(self, row) -> None:
        self.added.append(row)

    async def flush(self) -> None:
        pass

    async def scalar(self, _q):
        return 0


def _model(provider: str, model: str) -> AiModel:
    return AiModel(id=uuid.uuid4(), provider=provider, model=model, label=model,
                   input_price_per_m=15, output_price_per_m=40, vision=False, enabled=True)


def _school_rows(features: list[str]) -> dict:
    school = SimpleNamespace(
        deployment_id=DEPLOYMENT.id, plan_code="basic", status="active",
        subscription_status="active", period_end=None, ai_enabled_override=None,
        ai_monthly_tokens_override=None, ai_user_monthly_tokens_override=None,
    )
    plan = SimpleNamespace(code="basic", ai_enabled=True, ai_features=features,
                           ai_monthly_tokens=0, ai_user_monthly_tokens=0, ai_trial_chats=0)
    return {(CpSchool, SCHOOL): school, (Plan, "basic"): plan,
            (ProviderKey, "sarvam"): None}


def _headers(feature: str) -> dict:
    return {"X-Skolar-School": str(SCHOOL), "X-Skolar-Feature": feature, "X-Skolar-User": "u1"}


def test_speech_is_cut_at_sentence_ends_under_the_limit():
    text = ("Pehle equation likhte hain. " * 80) + "अब तुम बताओ। Done."
    chunks = speech_chunks(text, size=200)
    assert all(len(c) <= 200 for c in chunks)
    assert " ".join(chunks).split() == text.split()
    # A single word longer than the limit is still cut, never sent whole.
    assert all(len(c) <= 10 for c in speech_chunks("x" * 35, size=10))


async def test_voice_needs_only_the_sarvam_key():
    m = await gateway.media_model(FakeDb(), "voice", gateway.SPEECH_PROVIDERS)
    assert m.provider == "sarvam" and m.model == "bulbul:v3"


async def test_pictures_stay_off_until_the_super_admin_routes_a_model():
    with pytest.raises(gateway.GatewayError) as e:
        await gateway.media_model(FakeDb(), "images", gateway.IMAGE_PROVIDERS)
    assert e.value.status == 503 and e.value.code == "ai_no_route"


async def test_a_group_routed_to_the_wrong_kind_of_model_is_refused():
    chat = _model("anthropic", "claude-opus-5")
    db = FakeDb({(AiRoute, "images"): SimpleNamespace(primary_model_id=chat.id),
                 (AiModel, chat.id): chat})
    with pytest.raises(gateway.GatewayError) as e:
        await gateway.media_model(db, "images", gateway.IMAGE_PROVIDERS)
    assert "cannot make pictures" in e.value.message


async def test_a_plan_without_pictures_is_refused_and_the_refusal_recorded():
    db = FakeDb(_school_rows(["tutor", "voice"]))
    with pytest.raises(gateway.GatewayError) as e:
        await gateway.picture(db, DEPLOYMENT, _headers("images.tutor"), {"prompt": "a leaf"})
    assert e.value.code == "ai_feature_not_in_plan"
    assert [r.status for r in db.added] == ["refused"]
    assert db.added[0].feature_group == "images"


async def test_speech_is_metered_by_characters(monkeypatch):
    db = FakeDb(_school_rows([]))
    sent = {}

    async def fake_key(_db, provider):
        return "sk-test", "https://sarvam.test/"

    async def fake_speech(key, base, *, model, chunks, language, speaker, timeout):
        sent.update(model=model, chunks=chunks, language=language)
        return b"ID3audio"

    monkeypatch.setattr(gateway, "provider_key", fake_key)
    monkeypatch.setattr(gateway, "sarvam_speech", fake_speech)
    audio = await gateway.speech(db, DEPLOYMENT, _headers("voice.tutor"),
                                 {"input": "Namaste bachcho.", "language": "hi-IN"})
    assert audio == b"ID3audio" and sent["language"] == "hi-IN"
    row = db.added[-1]
    assert row.status == "ok" and row.tokens_in == len("Namaste bachcho.")
    assert row.feature_group == "voice" and row.provider == "sarvam"


async def test_empty_speech_is_a_bad_request_before_any_policy_lookup():
    with pytest.raises(gateway.GatewayError) as e:
        await gateway.speech(FakeDb(), DEPLOYMENT, {}, {"input": "  "})
    assert e.value.status == 400


def test_picture_usage_is_read_from_the_image_reply():
    assert gateway.image_usage({"usage": {"input_tokens": 50, "output_tokens": 4160}}) == (50, 4160)
    assert gateway.image_usage({}) == (0, 0)
