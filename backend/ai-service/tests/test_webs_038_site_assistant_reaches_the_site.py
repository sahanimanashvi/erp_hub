"""WEBS-038: the website assistant can reach the site it is editing.

Asked to "Write an About page for our school", the assistant answered that every
tool failed with "The site service could not be reached: [SSL: RECORD_LAYER_
FAILURE]". The tools call back into the ERP at the address the request arrived
on. Since the website proxies ``/api`` to this server, that is ``127.0.0.1:8000``
- plain http - while the forwarded proto still says ``https``, so the tools spoke
TLS to a port that does not. The raw error then went to the model, which read it
out to the principal.
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from starlette.requests import Request  # noqa: E402

from app.api.routes.site_agent import _self_url  # noqa: E402
from app.site_api import SiteApi, SiteApiError  # noqa: E402


def _request(server, host, proto=None):
    headers = [(b"host", host.encode())]
    if proto:
        headers.append((b"x-forwarded-proto", proto.encode()))
    return Request({
        "type": "http", "method": "POST", "path": "/api/ai/site/session",
        "scheme": "http", "server": server, "headers": headers, "query_string": b"",
    })


def test_webs_038_proxied_request_calls_back_over_plain_http():
    # What the website's /api proxy hands the server on one origin.
    req = _request(("127.0.0.1", 8000), "127.0.0.1:8000", proto="https")
    assert _self_url(req) == "http://127.0.0.1:8000"


def test_webs_038_ipv6_loopback_is_bracketed():
    req = _request(("::1", 8000), "[::1]:8000", proto="https")
    assert _self_url(req) == "http://[::1]:8000"


def test_webs_038_public_request_calls_back_on_its_own_socket_not_the_host_header():
    # The Host header is the caller's to write, and the tools send the
    # principal's token wherever this points: it must be this server's own
    # socket (plain http, behind whatever proxy terminated TLS).
    req = _request(("10.0.0.5", 8000), "skolarbot.com", proto="https")
    assert _self_url(req) == "http://10.0.0.5:8000"
    evil = _request(("10.0.0.5", 8000), "169.254.169.254", proto="http")
    assert "169.254" not in _self_url(evil)


def test_webs_038_a_configured_self_url_wins(monkeypatch):
    monkeypatch.setenv("SITE_AGENT_SELF_URL", "http://erp.internal:8000/")
    req = _request(("10.0.0.5", 8000), "attacker.example", proto="https")
    assert _self_url(req) == "http://erp.internal:8000"


def test_webs_038_unreachable_site_is_a_plain_sentence():
    def refuse(_req):
        raise httpx.ConnectError("[SSL: RECORD_LAYER_FAILURE] record layer failure")

    api = SiteApi(base_url="http://127.0.0.1:8000", bearer="t")
    api._client = lambda: httpx.AsyncClient(transport=httpx.MockTransport(refuse))
    with pytest.raises(SiteApiError) as err:
        asyncio.run(api.pages())
    assert str(err.value) == "The site service could not be reached."
    assert "SSL" not in str(err.value)
