"""XP-051: Student Communication can ring the bell without an SMS or e-mail."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "communication" / "student" / "page.tsx"


def test_a_bell_only_channel_is_offered_and_sent_as_app() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert 'const CHANNELS = ["Email", "SMS", "Bell / App only"] as const;' in source
    assert '"Bell / App only": "app"' in source
    assert "channel: API_CHANNEL[channel]," in source
