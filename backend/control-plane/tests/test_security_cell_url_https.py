"""Security regression: a server's key is not sent over plain http across the internet.

Every control-plane call to a server carries its key (X-Cell-Key) and the
acting super admin's id and e-mail. Any http:// address was accepted, so a
server registered by domain name or public IP got its key in clear text.
"""
from __future__ import annotations

import pytest
from app.api.routes import admin
from skolar_common.exceptions import ValidationError


@pytest.mark.parametrize("url", [
    "https://cell.example.com",
    "https://203.0.113.9:8443/",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "http://[::1]:8000",
    "http://10.0.0.12:8000",
    "http://192.168.1.20:8000",
    "http://erp-cell:8000",
])
def test_https_or_a_local_or_private_address_is_accepted(url) -> None:
    assert admin._check_url(url) == url.rstrip("/")


@pytest.mark.parametrize("url", [
    "http://cell.example.com",
    "http://203.0.113.9:8000",
    "http://169.254.169.254/",
    "http://8.8.8.8",
])
def test_plain_http_to_a_public_or_named_host_is_refused(url) -> None:
    with pytest.raises(ValidationError):
        admin._check_url(url)


@pytest.mark.parametrize("url", ["ftp://cell", "cell.example.com", "http://"])
def test_anything_else_is_refused(url) -> None:
    with pytest.raises(ValidationError):
        admin._check_url(url)
