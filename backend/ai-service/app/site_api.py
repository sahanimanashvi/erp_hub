"""The CMS as the assistant reaches it.

Every tool that changes a school's site goes through this, and this goes through
the ordinary ``/api/erp/site/*`` routes carrying **the principal's own bearer
token** — never the database. That is the whole security model in one sentence:
the assistant can do exactly what the person who opened the editor could do, no
more, and every permission check, tenant scope and RLS policy that guards a
principal's clicks guards its tool calls too.

**Why this replaced the op/ack bridge.** When a page was a list of blocks, the
browser had to be the one that mutated it: the editor held the live document,
the undo stack and the canvas, so a tool that wrote to the database behind it
would clobber unsaved work. A page is now a written HTML document with no
client-side model to conflict with, so that round trip bought nothing and cost a
great deal — every write waited on a browser, and a closed tab stalled the tool
until it timed out. The browser is now told what happened so it can refresh; it
is no longer in the path.

``follow_redirects`` on every call, always. This talks to the platform through
its public address, where the proxy answers http with a 301 to https. Without it
the catalogue read came back empty and every image import parsed a redirect page
as JSON — a failure that looked, from the outside, exactly like the model being
bad at its job.
"""

from __future__ import annotations

import logging
from typing import Any

import httpx

log = logging.getLogger("skolar.site_api")

TIMEOUT = 30


class SiteApiError(Exception):
    """A CMS call that failed, phrased for the model rather than for a log."""


class SiteApi:
    """One principal's view of one school's site."""

    def __init__(self, *, base_url: str, bearer: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.bearer = bearer

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            timeout=TIMEOUT,
            follow_redirects=True,
            headers={"authorization": f"Bearer {self.bearer}"},
        )

    async def _call(self, method: str, path: str, **kw: Any) -> Any:
        url = f"{self.base_url}/api/erp/site{path}"
        try:
            async with self._client() as http:
                resp = await http.request(method, url, **kw)
        except httpx.HTTPError as exc:
            # The detail goes to the log, not the model: it read the raw SSL
            # error out to the principal word for word (WEBS-038).
            log.warning("site api %s %s failed: %s", method, path, exc)
            raise SiteApiError("The site service could not be reached.") from exc
        if resp.status_code >= 300:
            detail = ""
            try:
                detail = resp.json().get("error", {}).get("message", "")
            except ValueError:
                pass
            raise SiteApiError(
                detail or f"The site service answered {resp.status_code}."
            )
        if resp.status_code == 204 or not resp.content:
            return None
        return resp.json()

    # -- pages --------------------------------------------------------------
    async def pages(self, *, meta: bool = True) -> list[dict]:
        """Every page. Metadata only by default.

        The default is the important part. Resolving "which page is /about?"
        happens before nearly every tool call, and it used to be answered by
        downloading every document on the site — fifteen written pages is most
        of a megabyte, fetched hundreds of times over a single build. The rows
        still carry `written` and `html_length`, which is what the callers
        wanted; `meta=False` is for the one caller that genuinely needs the
        markup of the whole site at once (the link sweep).
        """
        params = {"fields": "meta"} if meta else None
        return await self._call("GET", "/pages", params=params) or []

    async def page(self, page_id: str) -> dict:
        """One page with its document. Read the listing first to find the id."""
        return await self._call("GET", f"/pages/{page_id}")

    async def find_page(self, path: str) -> dict | None:
        """One page by its public path. "" is the home page.

        Matched on `path` rather than `slug` because that is what the assistant
        is given and what a visitor types; a nested page's slug is only the last
        segment of it.

        Metadata only — callers that need the markup follow up with ``page()``.
        """
        wanted = (path or "").strip("/").lower()
        rows = await self.pages()
        for row in rows:
            if (row.get("path") or "").strip("/").lower() == wanted:
                return row
        # An empty path means "the home page", which is a flag rather than an
        # address — a site whose home page sits at slug "welcome" still answers
        # on "/", and matching only on path would miss it.
        if not wanted:
            for row in rows:
                if row.get("is_home"):
                    return row
        return None

    async def create_page(self, *, title: str, slug: str, is_home: bool = False) -> dict:
        return await self._call(
            "POST", "/pages",
            json={"title": title, "slug": slug, "is_home": is_home},
        )

    async def set_home(self, page_id: str) -> dict:
        """Make this the page "/" answers with."""
        return await self._call("PATCH", f"/pages/{page_id}", json={"is_home": True})

    async def write_page(self, page_id: str, html: str) -> dict:
        return await self._call("PATCH", f"/pages/{page_id}", json={"html": html})

    async def delete_page(self, page_id: str) -> None:
        await self._call("DELETE", f"/pages/{page_id}")

    # -- site-wide ----------------------------------------------------------
    async def settings(self) -> dict:
        return await self._call("GET", "/settings") or {}

    async def set_styles(self, *, css: str | None = None, js: str | None = None) -> dict:
        body: dict[str, Any] = {}
        if css is not None:
            body["custom_css"] = css
        if js is not None:
            body["custom_js"] = js
        return await self._call("PUT", "/settings", json=body)

    # -- media --------------------------------------------------------------
    async def media(self) -> list[dict]:
        return await self._call("GET", "/media") or []

    async def upload_media(
        self, *, filename: str, content_type: str, data_b64: str, alt_text: str | None
    ) -> dict:
        return await self._call(
            "POST", "/media",
            json={
                "filename": filename, "content_type": content_type,
                "data_b64": data_b64, "alt_text": alt_text,
            },
        )
