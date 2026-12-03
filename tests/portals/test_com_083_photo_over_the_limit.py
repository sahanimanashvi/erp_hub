"""COM-083: a photo over 8 MB is refused with a message, before it is sent.

It used to be posted anyway. The request died in front of the server after about
22 seconds with no message, Save came back, and the album saved without its photo.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
MODULE = ERP / "frontend" / "website" / "portals" / "principal" / "components" / "RecordsModule.tsx"
SITE = ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "site.py"


def test_the_size_is_checked_before_the_upload_starts() -> None:
    source = MODULE.read_text(encoding="utf-8")
    check = source.index("file.size > MAX_IMAGE_BYTES")
    assert check < source.index("setUploading(key);")
    assert "The limit is 8 MB — try a smaller one." in source


def test_the_limit_matches_the_servers() -> None:
    client = re.search(r"MAX_IMAGE_BYTES = (\d+) \* 1024 \* 1024", MODULE.read_text(encoding="utf-8"))
    server = re.search(r"MAX_MEDIA_BYTES = (\d+) \* 1024 \* 1024", SITE.read_text(encoding="utf-8"))
    assert client is not None and server is not None
    assert client.group(1) == server.group(1)
