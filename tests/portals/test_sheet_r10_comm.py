"""Bug sheet round 10 (Principal Portal), Setup and Communication.

BUG-43: System SMS Templates are read by the automatic SMS. The picker lists the
same events as skolar_common/system_sms.py, says which ones are not sent
automatically yet, shows the placeholders an event fills, and previews the SMS.
BUG-50: WhatsApp sends through the WhatsApp Cloud API when the server has it:
Send turns on from the channel-usage "configured" flag, the result of each send
stays under Send, and "not connected" is kept otherwise.
The server halves: libs/py-common/tests/test_system_sms.py, test_whatsapp.py,
comm-service/tests/test_sheet_r10_whatsapp.py and
erp-service/tests/test_sheet_r10_system_sms_senders.py.
"""

from __future__ import annotations

import ast
import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
SYSTEM_SMS = ERP / "libs" / "py-common" / "skolar_common" / "system_sms.py"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def _backend_events() -> list[tuple[str, bool, tuple[str, ...]]]:
    tree = ast.parse(_r(SYSTEM_SMS))
    events = next(
        n.value for n in tree.body
        if isinstance(n, ast.AnnAssign) and getattr(n.target, "id", None) == "EVENTS"
    )
    out = []
    for call in events.elts:
        name, auto, variables = (ast.literal_eval(a) for a in call.args)
        out.append((name, auto, tuple(variables)))
    return out


def test_bug43_picker_matches_the_events_the_backend_knows() -> None:
    page = _r(APP / "configuration" / "system-sms-template" / "page.tsx")
    rows = re.findall(r'\{ name: "([^"]+)", automatic: (true|false), variables: \[([^\]]*)\] \}', page)
    front = [(n, a == "true", tuple(re.findall(r'"([a-z_]+)"', v))) for n, a, v in rows]
    assert front == _backend_events()
    assert "const SYSTEM_NAMES = SYSTEM_EVENTS.map((e) => e.name);" in page


def test_bug43_picker_says_which_events_are_not_sent_automatically() -> None:
    page = _r(APP / "configuration" / "system-sms-template" / "page.tsx")
    assert 'const NOT_AUTOMATIC = " (not sent automatically yet)";' in page
    assert "label={eventLabel}" in page and "{eventLabel(r.name)}" in page
    assert 'data-testid="system-sms-event-note"' in page and "Not sent automatically yet" in page
    assert 'data-testid="system-sms-placeholders"' in page
    # The sample box previews the SMS with sample details instead of being dead.
    assert "value={smsBody ? preview(smsBody) : \"\"}" in page
    # Round 9's one-template-per-event rule stays.
    assert "SYSTEM_NAMES.filter((n) => n === name ||" in page
    assert "already has a template. Edit that one instead." in page


def test_bug50_whatsapp_send_follows_the_provider_and_shows_its_result() -> None:
    page = _r(APP / "communication" / "whatsapp" / "page.tsx")
    assert 'api.channelUsage("whatsapp")' in page and "usageQ.data?.configured ?? false" in page
    assert "disabled={outbound.send.isPending || !connected}" in page
    assert 'data-testid="whatsapp-not-connected"' in page and 'data-testid="whatsapp-connected"' in page
    assert "setResult(sent);" in page and "notify(sendResultText(sent));" in page
    assert "<SendOutcome m={result} />" in page
    assert 'usageQ.data?.message_mode === "template"' in page
    # The old toast claimed "WhatsApp sent" whatever the provider said.
    assert "WhatsApp sent to ${sent.delivered_count}" not in page
    types = _r(ERP / "packages" / "shared-api" / "src" / "types.ts")
    assert 'message_mode?: "template" | "text" | null;' in types


def test_bug50_whatsapp_env_is_documented_not_set() -> None:
    env = _r(ERP / ".env.example")
    for k in ("WHATSAPP_ACCESS_TOKEN=", "WHATSAPP_PHONE_NUMBER_ID=", "WHATSAPP_TEMPLATE_NAME=", "WHATSAPP_TEMPLATE_LANG="):
        assert k in env, k
    assert re.search(r"^WHATSAPP_ACCESS_TOKEN=\s*(#|$)", env, re.M)
