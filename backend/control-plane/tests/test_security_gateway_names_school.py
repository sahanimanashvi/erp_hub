"""Security regression: a gateway call has to say which school it is for.

The plan, the subscription and the token allowances are all the school's, and
``_admit`` only looked them up when X-Skolar-School was sent. A school server
that left the header off skipped every check and spent without limit. Only
the primary cell (the platform's own server, where the super admin's
platform-wide assistant runs with no school) may call without one now.
"""

from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")

import pytest  # noqa: E402
from app import gateway  # noqa: E402
from app.settings import get_settings  # noqa: E402

SCHOOL_SERVER = SimpleNamespace(id=uuid.uuid4(), code="cell-north")
PRIMARY = SimpleNamespace(id=uuid.uuid4(), code=get_settings().self_deployment_code)


class FakeDb:
    def __init__(self) -> None:
        self.added: list = []

    async def get(self, cls, key):
        return None

    def add(self, row) -> None:
        self.added.append(row)

    async def flush(self) -> None:
        pass


@pytest.mark.parametrize("call", ["complete", "speech", "picture"])
async def test_a_school_server_that_names_no_school_is_refused(call):
    body = {"complete": {"messages": [{"role": "user", "content": "hi"}]},
            "speech": {"input": "Hello class."},
            "picture": {"prompt": "a leaf"}}[call]
    with pytest.raises(gateway.GatewayError) as e:
        await getattr(gateway, call)(FakeDb(), SCHOOL_SERVER, {"X-Skolar-Feature": "tutor"}, body)
    assert e.value.status == 400 and "X-Skolar-School" in e.value.message


async def test_the_primary_cell_may_call_for_the_platform():
    event, group = await gateway._admit(FakeDb(), PRIMARY, {"X-Skolar-Feature": "assistant"},
                                        default_feature="default")
    assert event.school_id is None and event.deployment_id == PRIMARY.id


async def test_a_school_that_is_named_is_still_checked():
    with pytest.raises(gateway.GatewayError) as e:
        await gateway._admit(FakeDb(), SCHOOL_SERVER, {"X-Skolar-School": str(uuid.uuid4())},
                             default_feature="default")
    assert e.value.status == 403 and e.value.code == "ai_unknown_school"
