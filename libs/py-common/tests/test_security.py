from datetime import timedelta

import pytest
from skolar_common.security import (
    TokenError,
    create_token,
    decode_token,
    hash_password,
    verify_password,
)

SECRET = "test-secret-at-least-16-chars-long"
ALG = "HS256"


def test_password_hash_roundtrip():
    hashed = hash_password("s3cret!")
    assert hashed != "s3cret!"
    assert verify_password("s3cret!", hashed)
    assert not verify_password("wrong", hashed)


def test_token_roundtrip_carries_claims():
    token = create_token(
        subject="user-1", secret=SECRET, algorithm=ALG,
        expires_delta=timedelta(minutes=15), token_type="access",
        extra_claims={"school_id": "sch-1", "role": "teacher"},
    )
    payload = decode_token(token, secret=SECRET, algorithms=[ALG])
    assert payload["sub"] == "user-1"
    assert payload["type"] == "access"
    assert payload["role"] == "teacher"
    assert "jti" in payload


def test_expired_token_rejected():
    token = create_token(
        subject="u", secret=SECRET, algorithm=ALG,
        expires_delta=timedelta(seconds=-1), token_type="access",
    )
    with pytest.raises(TokenError):
        decode_token(token, secret=SECRET, algorithms=[ALG])
