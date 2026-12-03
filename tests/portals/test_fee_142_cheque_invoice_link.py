"""FEE-142: the Cheque Register's invoice link opens the invoice.

The invoice numbers in the register's "Student · for" column were plain anchors
to `/fees/invoice/<id>` - without the portal's `/app` prefix. Clicking one
opened a new tab on the public site's "404 - This page could not be found",
because the principal's invoice page lives at `/app/fees/invoice/<id>`.

The portal's own Link (`@principal/link`, a next/link that adds `/app`) is what
every other in-portal address uses; this was the one place in the portal that
used a bare anchor for one.
"""

from __future__ import annotations

import pathlib
import re

APP = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend"
    / "website"
    / "app"
    / "(principal)"
    / "app"
    / "(app)"
)
CHEQUES = APP / "fees" / "cheques" / "page.tsx"


def test_the_invoice_number_uses_the_portal_link() -> None:
    source = CHEQUES.read_text()
    assert 'import Link from "@principal/link";' in source
    assert "<Link href={`/fees/invoice/${c.invoice_id}`}" in source
    assert "<a href={`/fees/invoice/" not in source, (
        "a bare anchor sends the principal to the public site's 404"
    )


def test_it_still_opens_in_a_new_tab() -> None:
    """The case's expected result is a new tab, not a navigation."""
    source = CHEQUES.read_text()
    link = re.search(r"<Link href=\{`/fees/invoice/\$\{c\.invoice_id\}`\}[^>]*>", source)
    assert link is not None
    assert 'target="_blank"' in link.group(0)
    assert 'rel="noreferrer"' in link.group(0)


def test_no_page_in_this_portal_links_an_in_portal_address_with_a_bare_anchor() -> None:
    """The rule this broke, kept for the whole portal rather than one page.

    `@principal/link` exists because a raw href misses the `/app` prefix. http
    links, mailto: and tel: are somebody else's business and stay allowed.
    """
    offenders = []
    for path in APP.rglob("page.tsx"):
        for n, line in enumerate(path.read_text().splitlines(), 1):
            for match in re.finditer(r"""<a href=[{"]`?/""", line):
                if not re.search(r"<a href=[{\"]`?/(?:/|[a-z]+:)", line[match.start() :]):
                    offenders.append(f"{path.relative_to(APP).as_posix()}:{n}")
    assert offenders == [], f"in-portal addresses written as bare anchors: {offenders}"
