"""Names the platform keeps for itself — subdomain labels and URL path segments.

Two namespaces on this platform are *shared* between things the platform owns
and things a tenant names, and in both cases the tenant's side is the one that
accepts free text. Without a guard, a tenant can name something into a collision:

1. **Subdomain labels.** A school's ``slug`` becomes its public subdomain
   (``green-valley`` -> ``green-valley.skolarbot.com``), and the portals already
   occupy labels in that same pool (``app``, ``admin``, ``student``, ``staff``,
   ``parent``). A school registered with the slug ``app`` would take over
   ``app.skolarbot.com`` — the Principal portal — for every school on the box.
   nginx's exact-match-beats-wildcard ordering saves the *routing*, but the slug
   is still wrong, unreachable, and only discovered in production.

2. **URL path segments.** A CMS page's slug becomes a path on the school's site
   (``/about``), and the renderer owns paths in that same space (``/api/*``,
   ``/_next/*``, ``/robots.txt``). In the Next.js App Router a static route always
   beats a dynamic one, so a page slugged ``api`` saves cleanly and then silently
   never renders — the worst kind of bug, because the editor shows success.

Neither namespace can be checked by a uniqueness constraint: the platform's half
lives in nginx config and route files, not in table rows. So it lives here, as
one list both halves of the codebase import.

Reserve generously, release never. Blocking ``cdn`` today costs a school nothing
— they pick another slug during registration. Reserving it *after* a school owns
it means taking away a live URL that is already on their printed prospectus.
"""

from __future__ import annotations

import os

# Portal subdomains currently served. Keep in sync with PORTAL_URLS in
# ERP_SMS/ecosystem.dev.config.js and AI_URLS in Skolar-Ai/ecosystem.skolar.config.js
# — those files are the routing authority; this is the guard that mirrors them.
# A new portal added there without a line here re-opens the takeover, which is
# why RESERVED_SUBDOMAINS_EXTRA exists (below) as the no-deploy stopgap.
_PORTAL_SUBDOMAINS = frozenset({
    "admin",        # Super Admin      :3005
    "superadmin",   # Super Admin, when ADMIN_SUBDOMAIN=superadmin (sites.py)
    "app",          # Principal        :3004
    "student",      # Student          :3001
    "staff",        # Teacher          :3002
    "parent",       # Parent           :3003
    "qa",           # QA tracker       :3004 (qa-tracker/)
    # UAT host layout (demo is already held below as an infrastructure name).
    "gtm",          # GTM              :3002 (reserved, no app yet)
    "socialbot",    # Social bot       :3003 (reserved, no app yet)
    "dash",         # Dashboard        :3006 (reserved, no app yet)
    # Skolar-Ai siblings — a separate product, same wildcard certificate.
    "parent-ai",
    "admin-ai",
    "student-ai",
    "teacher-ai",
})

# Names with no A record today but which are conventional enough that something
# will eventually want them. Cheap to hold now, expensive to reclaim later.
_INFRASTRUCTURE_SUBDOMAINS = frozenset({
    "www", "api", "cdn", "static", "assets", "media", "files", "img",
    "mail", "smtp", "imap", "pop", "webmail", "ftp", "ns", "ns1", "ns2", "mx",
    "blog", "help", "support", "docs", "status", "about", "careers",
    "dev", "staging", "test", "demo", "sandbox", "preview", "beta",
    "auth", "login", "sso", "account", "accounts", "billing", "pay",
    "internal", "vpn", "git", "ci", "grafana", "metrics", "monitor",
})

RESERVED_SUBDOMAINS: frozenset[str] = _PORTAL_SUBDOMAINS | _INFRASTRUCTURE_SUBDOMAINS

# Path segments the school-site renderer owns. A CMS page may not claim one.
# ``_next`` and the dotted files are Next.js/web conventions; the rest are routes
# the renderer defines itself.
RESERVED_PAGE_SLUGS: frozenset[str] = frozenset({
    "api", "_next", "static", "assets", "preview",
    "robots.txt", "sitemap.xml", "favicon.ico", "manifest.json",
})


def _extra_from_env() -> frozenset[str]:
    """Additional reserved subdomains from ``RESERVED_SUBDOMAINS_EXTRA``.

    Read per call rather than cached at import so ops can reserve a label the
    moment a new portal is *planned* — set the env var, restart, done — without
    waiting on a release. The stale-blocklist window is exactly when the
    takeover is possible, so closing it must not require a deploy.
    """
    raw = os.environ.get("RESERVED_SUBDOMAINS_EXTRA", "")
    return frozenset(part.strip().lower() for part in raw.split(",") if part.strip())


def is_reserved_subdomain(slug: str) -> bool:
    """True if ``slug`` may not be used as a school's public subdomain label."""
    return slug.strip().lower() in (RESERVED_SUBDOMAINS | _extra_from_env())


def is_reserved_page_slug(slug: str) -> bool:
    """True if ``slug`` may not be used as a CMS page's URL segment."""
    return slug.strip().lower() in RESERVED_PAGE_SLUGS
