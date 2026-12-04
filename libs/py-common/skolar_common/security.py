"""JWT + password hashing primitives shared across services.

The gateway and every service verify tokens with the same secret/algorithm, so
this module is the single source of truth for token shape and crypto.
"""

from __future__ import annotations

# bcrypt operates on the first 72 bytes only. We hash the input through SHA-256
# first so arbitrarily long passwords are fully mixed in before truncation —
# the standard mitigation, and it keeps behavior stable across bcrypt versions.
import base64
import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import bcrypt
import jwt  # PyJWT


def _prehash(plain: str) -> bytes:
    # base64 so the 32-byte digest contains no NUL bytes (bcrypt stops at NUL).
    return base64.b64encode(hashlib.sha256(plain.encode("utf-8")).digest())


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(_prehash(plain), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(_prehash(plain), hashed.encode("utf-8"))
    except ValueError:
        return False


# Temporary passwords, the ones an office reads out or a credentials mail
# carries. They used to be one of ten words, "@" and four digits ("Maple@4821"):
# 90,000 possibilities, about 16 bits, a few hours of guessing from a leaked
# hash and well inside reach of a slow online guesser. Now two words from 256,
# one of four symbols and four digits ("MapleTiger#4821"): about 31 bits, from
# the operating system's random source, and still easy to say over a phone.
# The website's own generator (frontend/website/lib/temp-password.ts) uses the
# same words and shape; keep the two lists in step.
PASSWORD_WORDS = (
    "Acorn", "Almond", "Amber", "Anchor", "Apple", "Apron", "Arrow", "Aspen", "Atlas",
    "Badge", "Bagel", "Bamboo", "Banjo", "Banyan", "Barley", "Basil", "Basket", "Beacon",
    "Berry", "Birch", "Biscuit", "Bison", "Blanket", "Blossom", "Bonnet", "Branch",
    "Breeze", "Brick", "Bridge", "Brook", "Bubble", "Bucket", "Butter", "Button", "Cabin",
    "Cactus", "Camel", "Candle", "Canoe", "Canyon", "Carrot", "Cashew", "Castle", "Cedar",
    "Cherry", "Chess", "Cinder", "Circle", "Clover", "Cobalt", "Cobra", "Comet", "Copper",
    "Coral", "Cotton", "Crane", "Cricket", "Crystal", "Cypress", "Daisy", "Delta",
    "Desert", "Dolphin", "Dragon", "Drum", "Dune", "Eagle", "Elm", "Ember", "Emerald",
    "Engine", "Falcon", "Feather", "Fern", "Fiddle", "Fig", "Firefly", "Flute", "Forest",
    "Fossil", "Fountain", "Fox", "Galaxy", "Garden", "Garnet", "Gecko", "Ginger",
    "Glacier", "Globe", "Granite", "Grape", "Gravel", "Guitar", "Hammer", "Harbor",
    "Harvest", "Hazel", "Hedge", "Helmet", "Heron", "Hickory", "Hill", "Honey", "Horizon",
    "Igloo", "Iris", "Island", "Ivory", "Jacket", "Jade", "Jasmine", "Jelly", "Jigsaw",
    "Juniper", "Kayak", "Kettle", "Kitten", "Kiwi", "Koala", "Ladder", "Lagoon", "Lake",
    "Lantern", "Lark", "Laurel", "Lemon", "Lemur", "Lily", "Linen", "Lion", "Lizard",
    "Lotus", "Magnet", "Mango", "Maple", "Marble", "Meadow", "Melon", "Meteor", "Mint",
    "Mirror", "Mitten", "Monsoon", "Moose", "Mosaic", "Moth", "Muffin", "Mustard",
    "Nectar", "Needle", "Nest", "Nutmeg", "Oak", "Oasis", "Ocean", "Olive", "Onion",
    "Orange", "Orbit", "Orchid", "Otter", "Owl", "Paddle", "Palace", "Panda", "Papaya",
    "Paper", "Parrot", "Peach", "Peacock", "Pearl", "Pebble", "Pencil", "Pepper", "Piano",
    "Pillow", "Pine", "Planet", "Plum", "Pocket", "Pony", "Poppy", "Prism", "Pumpkin",
    "Puzzle", "Quail", "Quartz", "Quill", "Rabbit", "Radar", "Rainbow", "Raven", "Reef",
    "Ribbon", "River", "Robin", "Rocket", "Rose", "Saddle", "Saffron", "Sage", "Sailor",
    "Salmon", "Sapphire", "Satin", "Scarf", "Seal", "Shadow", "Shell", "Silver",
    "Sketch", "Snow", "Sparrow", "Spice", "Spruce", "Squirrel", "Statue", "Stone",
    "Storm", "Summit", "Sunset", "Swan", "Table", "Tamarind", "Tango", "Teapot", "Temple",
    "Thistle", "Thunder", "Tiger", "Timber", "Toffee", "Tomato", "Topaz", "Tower",
    "Tractor", "Trumpet", "Tulip", "Tunnel", "Turtle", "Umbrella", "Valley", "Velvet",
    "Violet", "Violin", "Voyage", "Wagon", "Walnut", "Walrus", "Willow", "Window",
    "Winter", "Wizard", "Yak", "Yarn", "Zebra",
)
PASSWORD_SYMBOLS = "@#$%"


def readable_password() -> str:
    """A temporary password that is hard to guess and easy to read aloud,
    e.g. 'MapleTiger#4821'. Uses ``secrets`` (the OS random source)."""
    first, second = secrets.choice(PASSWORD_WORDS), secrets.choice(PASSWORD_WORDS)
    return f"{first}{second}{secrets.choice(PASSWORD_SYMBOLS)}{secrets.randbelow(10_000):04d}"


def _now() -> datetime:
    return datetime.now(tz=UTC)


# The Redis key holding when a user's sessions were ended early (password
# change or reset, a cleared authenticator); an access token issued before it
# is refused (skolar_common.auth.end_sessions). Here rather than in auth.py so
# the operator tool (deploy/backend/admin_tool.py) can set it without FastAPI.
# A day outlives any access token, the 30-minute "Log in as" one included.
SESSIONS_ENDED_TTL = 24 * 3600


def sessions_ended_key(user_id: Any) -> str:
    return f"auth:sessions_ended:{user_id}"


def create_token(
    *,
    subject: str,
    secret: str,
    algorithm: str,
    expires_delta: timedelta,
    token_type: str,
    extra_claims: dict[str, Any] | None = None,
) -> str:
    now = _now()
    payload: dict[str, Any] = {
        "sub": str(subject),
        "type": token_type,           # "access" | "refresh"
        "iat": int(now.timestamp()),
        "exp": int((now + expires_delta).timestamp()),
        "jti": str(uuid.uuid4()),     # enables refresh-token revocation lists
    }
    if extra_claims:
        payload.update(extra_claims)
    return jwt.encode(payload, secret, algorithm=algorithm)


def decode_token(token: str, *, secret: str, algorithms: list[str]) -> dict[str, Any]:
    """Decode and verify. Raises ``TokenError`` on any failure."""
    try:
        # `iat` is not checked against this server's clock (python-jose, used
        # before, never did): the token is our own, signed, and a server whose
        # clock runs a moment behind the one that issued it must not refuse it
        # as "not yet valid". Signature, `exp`, `sub` and `jti` are checked.
        return jwt.decode(token, secret, algorithms=algorithms, options={"verify_iat": False})
    except jwt.PyJWTError as exc:  # pragma: no cover - thin wrapper
        raise TokenError(str(exc)) from exc


class TokenError(Exception):
    """Raised when a JWT is invalid, expired, or malformed."""
