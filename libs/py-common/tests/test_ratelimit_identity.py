"""Whose allowance a request spends.

A browser reaches the backend through nginx-proxy-manager (docker) and the
website's Next server, so the rightmost X-Forwarded-For entries are our own
proxies, the same for every visitor. Taking the last hop blindly made the
public enquiry, sign-in and OTP limits one bucket for the whole platform; taking
the first let a caller pick any bucket. The identity is the first untrusted hop
walking from the right.
"""
from __future__ import annotations

from types import SimpleNamespace

import pytest
from skolar_common.ratelimit import client_identity

NEXT = SimpleNamespace(host="127.0.0.1")  # the website's Next server, our peer


def _req(xff: str | None, peer=NEXT):
    return SimpleNamespace(headers={"x-forwarded-for": xff} if xff is not None else {}, client=peer, app=None)


def test_a_forged_left_entry_is_not_chosen() -> None:
    # The caller typed 9.9.9.9; nginx appended the address it really saw.
    assert client_identity(_req("9.9.9.9, 49.36.10.20")) == "49.36.10.20"


def test_a_forged_entry_behind_our_hops_is_still_not_chosen() -> None:
    assert client_identity(_req("9.9.9.9, 49.36.10.20, 172.28.0.1, 127.0.0.1")) == "49.36.10.20"


def test_a_chain_of_private_hops_is_skipped() -> None:
    assert client_identity(_req("49.36.10.20, 10.0.0.5, 172.28.0.1, 192.168.1.4, 127.0.0.1")) == "49.36.10.20"


def test_a_single_public_hop() -> None:
    assert client_identity(_req("49.36.10.20")) == "49.36.10.20"


def test_two_visitors_get_two_buckets() -> None:
    assert client_identity(_req("49.36.10.20, 172.28.0.1")) != client_identity(_req("106.51.7.8, 172.28.0.1"))


@pytest.mark.parametrize(("xff", "who"), [
    ("2409:40c2:1001::5a, 172.28.0.1", "2409:40c2:1001::5a"),
    ("[2409:40c2:1001::5a]:443", "2409:40c2:1001::5a"),
    ("2409:40c2:1001::5a, fd00::1, ::1", "2409:40c2:1001::5a"),
    ("::ffff:49.36.10.20", "49.36.10.20"),
    ("49.36.10.20:51234, fe80::1", "49.36.10.20"),
])
def test_ipv6_and_ports(xff, who) -> None:
    assert client_identity(_req(xff)) == who


def test_every_hop_ours_is_the_leftmost() -> None:
    # A request from inside our network (a cron, the server itself).
    assert client_identity(_req("10.0.0.5, 127.0.0.1")) == "10.0.0.5"


def test_garbage_stops_the_walk() -> None:
    assert client_identity(_req("49.36.10.20, not-an-ip, 127.0.0.1")) == "127.0.0.1"


def test_a_header_from_an_untrusted_peer_is_ignored() -> None:
    # Reached directly, not through our proxies: the header is the caller's own.
    assert client_identity(_req("49.36.10.20", peer=SimpleNamespace(host="106.51.7.8"))) == "106.51.7.8"


def test_trusted_proxies_from_the_environment(monkeypatch) -> None:
    monkeypatch.setenv("TRUSTED_PROXIES", "104.16.0.0/13, 2400:cb00::/32, junk")
    assert client_identity(_req("49.36.10.20, 104.16.5.5")) == "49.36.10.20"
    assert client_identity(_req("49.36.10.20, 2400:cb00::7")) == "49.36.10.20"


def test_no_header_is_the_peer() -> None:
    assert client_identity(_req(None, peer=SimpleNamespace(host="10.0.0.2"))) == "10.0.0.2"
    assert client_identity(_req(None, peer=None)) == "unknown"
