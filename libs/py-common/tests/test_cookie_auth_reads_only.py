"""Security regression: the access_token cookie alone authenticates reads only.

``current_principal`` took the httpOnly ``access_token`` cookie on every
method. A cookie rides along on requests other pages make, and SameSite=Lax
lets any page on the same site (every *.skolarbot.com address) send it, so a
state-changing request could be made in the signed-in user's name, the super
admin's included. The cookie is kept for what a browser fetches by itself
(<img src>, download links: GET); anything else needs the Authorization header.
"""

from __future__ import annotations

from datetime import timedelta

import pytest
from fastapi import Depends, FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from skolar_common.auth import build_auth
from skolar_common.exceptions import AppError
from skolar_common.rbac import Principal
from skolar_common.security import create_token

SECRET = "test-secret-key-0123456789abcdef"


@pytest.fixture
def client() -> TestClient:
    auth = build_auth(secret=SECRET, algorithm="HS256")
    app = FastAPI()

    @app.exception_handler(AppError)
    async def _err(_request, exc: AppError):
        return JSONResponse({"message": exc.message}, status_code=exc.status_code)

    @app.api_route("/thing", methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"])
    async def thing(p: Principal = Depends(auth.current_principal)) -> dict:
        return {"user": p.user_id}

    return TestClient(app)


def _token() -> str:
    return create_token(subject="u1", secret=SECRET, algorithm="HS256",
                        expires_delta=timedelta(minutes=15), token_type="access",
                        extra_claims={"role": "superadmin"})


@pytest.mark.parametrize("method", ["GET", "HEAD"])
def test_a_cookie_still_reads(client, method):
    client.cookies.set("access_token", _token())
    assert client.request(method, "/thing").status_code == 200


@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
def test_a_cookie_alone_changes_nothing(client, method):
    client.cookies.set("access_token", _token())
    assert client.request(method, "/thing").status_code == 401


@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
def test_the_header_still_writes(client, method):
    r = client.request(method, "/thing", headers={"Authorization": f"Bearer {_token()}"})
    assert r.status_code == 200
