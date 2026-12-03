"""Shared async Redis client factory (cache, sessions, rate-limit, OTP store)."""

from __future__ import annotations

from redis.asyncio import Redis, from_url


def create_redis(redis_url: str) -> Redis:
    return from_url(redis_url, encoding="utf-8", decode_responses=True)
