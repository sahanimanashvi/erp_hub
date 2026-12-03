"""The site importer never follows a redirect into the server's own network.

``_safe_url`` checked the first URL only, and the client was built with
``follow_redirects=True``: a public page answering ``302 Location:
http://169.254.169.254/latest/meta-data/`` took the server to the cloud metadata
endpoint and handed the body to the model. Every hop is now re-checked (fresh
DNS, every address), with a hop limit, and robots.txt / sitemap fetches go
through the same path.
"""

from __future__ import annotations

import asyncio
import os
import socket
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app import web_reader  # noqa: E402
from app.web_reader import SiteReadError  # noqa: E402

PUBLIC = "93.184.215.14"
# Names the fake resolver knows. Anything else "does not exist".
DNS = {
    "school.example": [PUBLIC],
    "cdn.example": [PUBLIC],
    "metadata.example": ["169.254.169.254"],
    "rebind.example": ["10.0.0.7"],
    "v6loop.example": ["::1"],
    "mapped.example": ["::ffff:127.0.0.1"],
    "mixed.example": [PUBLIC, "127.0.0.1"],
}


@pytest.fixture(autouse=True)
def fake_dns(monkeypatch):
    def getaddrinfo(host, port, *a, **k):
        if host in DNS:
            fam = lambda ip: socket.AF_INET6 if ":" in ip else socket.AF_INET  # noqa: E731
            return [(fam(ip), socket.SOCK_STREAM, 6, "", (ip, port)) for ip in DNS[host]]
        try:
            socket.inet_pton(socket.AF_INET6 if ":" in host else socket.AF_INET, host.strip("[]"))
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (host.strip("[]"), port))]
        except OSError:
            raise socket.gaierror("no such host") from None

    monkeypatch.setattr(web_reader.socket, "getaddrinfo", getaddrinfo)


def _serve(monkeypatch, routes: dict[str, httpx.Response], seen: list[str]):
    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        for prefix, resp in routes.items():
            if str(request.url).startswith(prefix):
                return resp
        return httpx.Response(404)

    monkeypatch.setattr(
        web_reader, "_client",
        lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler), headers=web_reader.HEADERS),
    )


@pytest.mark.parametrize("target", [
    "http://169.254.169.254/latest/meta-data/",
    "http://metadata.example/latest/meta-data/",
    "http://127.0.0.1:8000/ready",
    "http://[::1]/",
    "http://v6loop.example/",
    "http://mapped.example/",
    "http://rebind.example/",
    "http://mixed.example/",
    "https://school.example:8443/",
    "file:///etc/passwd",
])
def test_a_redirect_into_the_private_network_is_refused(monkeypatch, target):
    seen: list[str] = []
    _serve(monkeypatch, {
        "https://school.example/": httpx.Response(302, headers={"location": target}),
        "http": httpx.Response(200, text="SECRET", headers={"content-type": "text/html"}),
    }, seen)
    with pytest.raises(SiteReadError):
        asyncio.run(web_reader.read_page("https://school.example/"))
    # The first hop was fetched; the private one never was.
    assert seen == ["https://school.example/"]


def test_a_public_redirect_is_still_followed(monkeypatch):
    seen: list[str] = []
    _serve(monkeypatch, {
        "https://school.example/old": httpx.Response(301, headers={"location": "/new"}),
        "https://school.example/new": httpx.Response(
            200, text="<html><title>Green Valley</title><body>Hello</body></html>",
            headers={"content-type": "text/html"}),
    }, seen)
    page = asyncio.run(web_reader.read_page("https://school.example/old"))
    assert seen == ["https://school.example/old", "https://school.example/new"]
    assert page["url"].endswith("/new")


def test_an_image_redirect_into_the_network_is_refused(monkeypatch):
    seen: list[str] = []
    _serve(monkeypatch, {
        "https://cdn.example/logo.png": httpx.Response(307, headers={"location": "http://127.0.0.1:8000/ready"}),
    }, seen)
    with pytest.raises(SiteReadError):
        asyncio.run(web_reader.fetch_image("https://cdn.example/logo.png"))
    assert seen == ["https://cdn.example/logo.png"]


def test_a_redirect_loop_stops(monkeypatch):
    seen: list[str] = []
    _serve(monkeypatch, {
        "https://school.example/a": httpx.Response(302, headers={"location": "/a"}),
    }, seen)
    with pytest.raises(SiteReadError):
        asyncio.run(web_reader.read_page("https://school.example/a"))
    assert len(seen) == web_reader.MAX_REDIRECTS + 1


def test_a_sitemap_cannot_point_the_server_inward(monkeypatch):
    seen: list[str] = []
    _serve(monkeypatch, {
        "https://school.example/robots.txt": httpx.Response(
            200, text="Sitemap: http://127.0.0.1:8000/internal-sitemap.xml\n"),
        "https://school.example/sitemap": httpx.Response(302, headers={"location": "http://169.254.169.254/"}),
        "https://school.example/": httpx.Response(
            200, text="<html><title>GV</title><body><a href='/about'>About</a></body></html>",
            headers={"content-type": "text/html"}),
    }, seen)
    asyncio.run(web_reader.map_site("https://school.example/"))
    assert not any("127.0.0.1" in u or "169.254" in u for u in seen), seen


@pytest.mark.parametrize("ip", [
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1",
    "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fc00::1", "::ffff:10.0.0.1", "2002:7f00:1::",
    "64:ff9b::a9fe:a9fe", "::",
])
def test_every_private_form_is_blocked(ip):
    assert web_reader._blocked_ip(ip)


def test_a_public_address_is_not_blocked():
    assert not web_reader._blocked_ip(PUBLIC)
    assert not web_reader._blocked_ip("2606:4700:4700::1111")


def test_the_client_does_not_follow_redirects_itself():
    async def check():
        async with web_reader._client() as http:
            return http.follow_redirects
    assert asyncio.run(check()) is False
