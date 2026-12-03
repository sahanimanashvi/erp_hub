"""Reading a school's existing website, so the assistant can rebuild it here.

A school arriving on Skolar already has a website. Retyping it is the reason
they put the migration off, so the assistant is given three ways to reach the
old one: map the whole site, read a page, and pull an image out of it into the
media library.

All three are *our* tools, not Claude Code's built-in WebFetch. That is
deliberate. It keeps ``tools=[]`` intact — the harness still has no built-in tool
of any kind — and it means the fetch goes through the guard below rather than
through something whose reach we would have to keep re-checking.

**Two dangers, both real.**

*Where it can reach.* A URL typed into a chat box is an instruction to make this
server issue a request. Left open that is a hole straight into the private
network — ``http://localhost:8000`` is every other school's data, and
``169.254.169.254`` is the cloud metadata endpoint. ``_safe_url`` resolves the
host first and refuses anything that lands on a private, loopback, link-local,
reserved or multicast address, on any port but 80 and 443, on any scheme but
http(s). Redirects are NOT followed by the client: the check used to run on the
first URL only, and ``follow_redirects=True`` then took a public page's
``302 Location: http://169.254.169.254/`` straight to the metadata endpoint and
returned its body. ``_get`` now follows each hop itself, re-running the whole
check (scheme, port, fresh DNS resolution, every address) on every hop, with a
hop limit — and so does every other request here (robots.txt, sitemaps). After
a response arrives, the address the socket actually connected to is checked as
well, so a DNS answer that changed between the check and the connect (rebinding)
gets nothing back; the request itself still went out, which only a pinned-IP
transport would stop.

*What comes back.* Fetched HTML is a stranger's text, and some of it will be
written to look like instructions. It is handed to the model as data, inside a
fence, with the system prompt saying plainly that nothing inside it is a command
— the same rule a browser follows when it declines to execute a page's wishes.

**What a page yields.** Text and photographs were the first version, and they
turned out not to be enough to rebuild from: a site's identity lives in its
logo, its colours, its phone number and its YouTube tour as much as in its
prose. So one read now returns the lot — text, photographs, videos, prospectus
PDFs, the logo, the favicon, the palette its stylesheet actually uses, and the
contact details written anywhere on the page. Extracting them here rather than
asking the model to spot them in raw HTML is both cheaper and more reliable:
regexes do not overlook the third phone number.
"""

from __future__ import annotations

import asyncio
import base64
import ipaddress
import re
import socket
from collections import Counter
from html.parser import HTMLParser
from urllib.parse import urldefrag, urljoin, urlparse

import httpx

# Enough of a page to rebuild from; short enough that six of them do not fill
# the context with a navigation menu repeated six times.
MAX_TEXT_CHARS = 14_000
MAX_HTML_BYTES = 3 * 1024 * 1024
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_SITEMAP_BYTES = 5 * 1024 * 1024
TIMEOUT = 20

# How many pages a single map_website call will offer. A school site is
# typically 6–15 pages; the cap is what stops a WordPress blog archive with 400
# dated permalinks from becoming the migration plan.
MAX_MAPPED_PAGES = 24

# Not a courtesy: a default python-httpx agent is refused outright by a good
# share of school sites sitting behind a WAF.
UA = "Mozilla/5.0 (compatible; SkolarSiteImporter/1.0; +https://skolarbot.com)"

# Saying who we are is the right first move, and on most sites it is enough.
# The headers below it are not decoration: a WAF scores a request on the whole
# set, and a GET carrying a user-agent and nothing else — no Accept, no
# Accept-Language — is the shape of a script, whatever the agent string says.
HEADERS = {
    "user-agent": UA,
    "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "accept-language": "en-GB,en-IN;q=0.9,en;q=0.8",
    "upgrade-insecure-requests": "1",
}

# The second try, for sites that turn the first one away. A school migrating to
# Skolar is asking us to read *their own* website on their behalf, so fetching
# it the way their browser would is fair; we do it only after being refused,
# and never to get round a login or a robots rule — `_safe_url` and the 401
# case below still hold.
_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
)
BROWSER_HEADERS = {
    **HEADERS,
    "user-agent": _BROWSER_UA,
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    "sec-fetch-site": "none",
    "sec-fetch-user": "?1",
}

# Statuses that mean "not you" rather than "not here", and so are worth one
# retry. 404 and 500 are not: the page is missing or the server is broken, and
# asking again in a different hat changes neither.
_REFUSED = frozenset({403, 406, 409, 429, 503})

_SKIP_TAGS = {"script", "style", "noscript", "svg", "template", "iframe"}
_BLOCK_TAGS = {
    "p", "div", "section", "article", "li", "tr", "br", "h1", "h2", "h3",
    "h4", "h5", "h6", "header", "footer", "nav", "td", "th",
}
_IMAGE_EXT = re.compile(r"\.(png|jpe?g|webp|gif|avif|svg)(\?|$)", re.I)
_DOC_EXT = re.compile(r"\.(pdf|docx?|xlsx?|pptx?)(\?|$)", re.I)
_VIDEO_EXT = re.compile(r"\.(mp4|webm|ogg|mov|m4v)(\?|$)", re.I)

# The video hosts a school actually uses. Anything else embedded in an iframe is
# a map, a form or a chat widget, and is not a video the site should carry over.
_VIDEO_HOST = re.compile(
    r"(youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com|dailymotion\.com)", re.I
)

# Colours, from a stylesheet or a style attribute. Both notations, because a
# theme written this decade uses whichever its build tool emitted.
_HEX = re.compile(r"#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b")
_RGB = re.compile(r"rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})", re.I)

_EMAIL = re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]{2,}\b")
# Indian numbers as they are actually written on a school site: with or without
# +91, with or without a space or hyphen in the middle, mobile or landline.
_PHONE = re.compile(
    r"(?:\+?91[\s-]?)?(?:\(?0\d{2,4}\)?[\s-]?)?\d{5}[\s-]?\d{5}"
    r"|(?:\+?91[\s-]?)?\(?0?\d{2,4}\)?[\s-]?\d{6,8}"
)

# An Indian postal code: six digits, and the one part of an address that has a
# shape worth matching. Everything before it is prose that no regex reads
# reliably, so the PIN is used as an anchor — find it, then take the line it
# sits on — rather than as a field in its own right. Guarded on both sides so a
# phone number, a price or a year cannot supply it.
# ``(?<!\d-)`` is the whole difference between "New Delhi-110065" and
# "Admissions open for 2026-272027-28". Both put six digits after a hyphen; only
# one has a letter before that hyphen, and the year range is what a school site
# has instead of an address on half its pages.
_PIN = re.compile(r"(?<!\d)(?<!\d-)([1-9]\d{5})(?!\d)")

# A PIN alone does not make a line an address: "Ryanites 250000+" is a boast
# with six digits in it. A real address is a list of places, so it carries a
# comma or one of these words. Cheap, and it costs nothing when wrong — the
# address is also in the page text the model reads anyway.
_ADDRESS_WORD = re.compile(
    r"\b(road|rd|street|st|marg|nagar|colony|sector|block|phase|lane|floor|"
    r"opp|opposite|near|behind|village|dist|district|tehsil|po|p\.o|city|"
    r"campus|school|gali|chowk|puram|vihar|enclave|extension|extn|cross|main)\b",
    re.I,
)

# schema.org, which a WordPress or Wix school site emits without being asked.
# Worth trying first: it is the address already broken into fields by the site
# itself, so there is nothing to guess at.
_JSONLD_ADDRESS = re.compile(
    r'"(streetAddress|addressLocality|addressRegion|postalCode)"\s*:\s*"([^"]{1,200})"', re.I
)

# Images that are never anybody's logo: the 1x1 transparent GIF a lazy-loader
# puts in every src until it swaps the real one in, and its relatives. They sit
# high in the markup, so they score well on position and would otherwise be
# offered to the model as the school's crest.
_NOT_A_LOGO = re.compile(
    r"(1x1|blank|spacer|pixel|transparent|\.trans\.|placeholder|loading|"
    r"lazy[-_]?(load|placeholder)|data:image)", re.I
)

# Paths that are never a page a school wants rebuilt. Logins, feeds, carts and
# the whole WordPress plumbing layer.
_JUNK_PATH = re.compile(
    r"/(wp-admin|wp-login|wp-json|wp-content|xmlrpc|feed|rss|cart|checkout|"
    r"my-account|login|signin|sign-in|register|logout|search|tag/|author/|"
    r"category/page|page/\d+|comment|cdn-cgi)", re.I
)


class SiteReadError(Exception):
    """Anything that stops a page being read, phrased for the model."""


def _safe_url(raw: str) -> str:
    """Return the URL if this server may fetch it, else explain why not."""
    url = (raw or "").strip()
    if not url:
        raise SiteReadError("No address was given.")
    if "://" not in url:
        url = f"https://{url}"
    parts = urlparse(url)
    if parts.scheme not in ("http", "https"):
        raise SiteReadError(f"Only http and https addresses can be read, not {parts.scheme!r}.")
    if not parts.hostname:
        raise SiteReadError("That address has no host in it.")
    try:
        port = parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError as exc:
        raise SiteReadError("That address has an invalid port in it.") from exc
    if port not in (80, 443):
        raise SiteReadError("Only the standard web ports (80 and 443) can be read.")
    try:
        infos = socket.getaddrinfo(parts.hostname, port, proto=socket.IPPROTO_TCP)
    except (socket.gaierror, UnicodeError, ValueError) as exc:
        raise SiteReadError(f"That address could not be found: {parts.hostname}") from exc
    if not infos:
        raise SiteReadError(f"That address could not be found: {parts.hostname}")
    for info in infos:
        if _blocked_ip(info[4][0]):
            raise SiteReadError(_INSIDE)
    return url


_INSIDE = (
    "That address points inside this server's own network, which "
    "cannot be read. Give a public website address."
)


def _blocked_ip(raw: str) -> bool:
    """True for any address that is not plainly on the public internet.

    Private, loopback, link-local (169.254.169.254, the metadata endpoint, is
    link-local), CGNAT, reserved, multicast and unspecified — in IPv4 and IPv6,
    including an IPv4 address carried inside an IPv6 one (::ffff:127.0.0.1,
    6to4, Teredo, NAT64), which is the usual way round a v4-only check.
    """
    try:
        ip = ipaddress.ip_address(raw.split("%", 1)[0])
    except ValueError:
        return True
    candidates = [ip]
    if ip.version == 6:
        for inner in (ip.ipv4_mapped, ip.sixtofour, (ip.teredo or (None, None))[1]):
            if inner is not None:
                candidates.append(inner)
        if ip in ipaddress.ip_network("64:ff9b::/96"):
            candidates.append(ipaddress.ip_address(int(ip) & 0xFFFFFFFF))
    for one in candidates:
        if (not one.is_global or one.is_private or one.is_loopback or one.is_link_local
                or one.is_reserved or one.is_multicast or one.is_unspecified):
            return True
    return False


def _looks_like_logo(attrs: dict) -> bool:
    """Does this ``<img>`` call itself a logo? Class, id, alt and filename vote."""
    hay = " ".join(
        str(attrs.get(k) or "") for k in ("class", "id", "alt", "src", "title")
    ).lower()
    return any(w in hay for w in ("logo", "crest", "emblem", "brandmark", "sitelogo"))


def _is_home_link(href: str | None) -> bool:
    """Does this ``<a>`` point at the site's own front page?

    Only the handful of forms a template actually emits. A looser test —
    anything with a short path — would catch "/about" and make every image in
    the nav look like a crest.
    """
    if href is None:
        return False
    target = href.strip().lower()
    if target in ("/", "", "./", "index.html", "/index.html", "index.php", "/index.php"):
        return True
    # An absolute address whose path is empty: https://school.edu.in/
    parts = urlparse(target)
    return bool(parts.netloc) and parts.path.strip("/") == "" and not parts.query


def _logo_score(image: dict, order: int) -> int:
    """How likely this image is to be the school's own mark.

    Naming alone is not enough, and trusting it was wrong in the first live
    test: a school with an IB programme had `ibdp_logo2.jpg` further down the
    page, and the filename won against the actual crest in the masthead. So
    position votes too, and position votes harder — a school's mark is at the
    top of the page, whatever its file is called, and the accreditation badges
    that share the word "logo" are further down.
    """
    score = 0
    if _looks_like_logo(image):
        score += 2
    if image["header"]:
        score += 3
    if order < 3:
        score += 2
    if image.get("home_link"):
        score += 3
    return score


class _Extract(HTMLParser):
    """HTML in; readable text, pictures, videos, and a school's identity out."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.chunks: list[str] = []
        self.images: list[dict] = []
        self.links: list[dict] = []
        self.videos: list[dict] = []
        self.docs: list[dict] = []
        self.icons: list[str] = []
        self.logo: str = ""
        self.meta: dict[str, str] = {}
        self.css: list[str] = []
        self._skip = 0
        self._in_title = False
        self._in_style = False
        self._in_header = 0
        self._link: str | None = None
        self._link_text: list[str] = []
        # <address> is rare but unambiguous — a site that uses it has told us
        # exactly where its address is, and no amount of pattern-matching over
        # footer prose beats being told.
        self.addresses: list[str] = []
        self._in_address = 0
        self._address_text: list[str] = []

    # -- tags ---------------------------------------------------------------
    def handle_starttag(self, tag: str, attrs_list: list) -> None:
        attrs = {k: (v or "") for k, v in attrs_list}

        # Read what a skipped tag carries *before* skipping it. An <iframe> is
        # not text, but its src is how nine schools in ten publish their campus
        # tour; a <style> is not text, but it is where the palette lives.
        if tag == "iframe":
            src = attrs.get("src") or attrs.get("data-src") or ""
            if src and _VIDEO_HOST.search(src):
                self.videos.append({"src": src, "kind": "embed", "title": attrs.get("title", "")})
        if tag == "style":
            self._in_style = True

        if tag in _SKIP_TAGS:
            self._skip += 1
            return

        if attrs.get("style"):
            self.css.append(attrs["style"])
        # Only the real <header> element. Matching class="...header..." as well
        # was worse than useless: a <div class="site-header"> opened the region
        # and only </header> closed it, so every image below the masthead — the
        # whole page — counted as being in it.
        if tag == "header":
            self._in_header += 1
        if tag == "address":
            self._in_address += 1
            self._address_text = []

        if tag == "title":
            self._in_title = True
        elif tag == "meta":
            name = (attrs.get("property") or attrs.get("name") or "").lower()
            if name in (
                "og:image", "og:title", "og:description", "og:site_name",
                "description", "theme-color", "keywords",
            ) and attrs.get("content"):
                self.meta.setdefault(name, attrs["content"].strip()[:400])
        elif tag == "link":
            rel = (attrs.get("rel") or "").lower()
            if "icon" in rel and attrs.get("href"):
                self.icons.append(attrs["href"])
        elif tag == "img":
            # Lazy-loaded images keep the real address in a data- attribute and
            # a placeholder in src, which is most of the photographs on a site
            # built any time in the last decade.
            src = (attrs.get("src") or attrs.get("data-src")
                   or attrs.get("data-lazy-src") or attrs.get("data-original") or "")
            if src and not src.startswith("data:"):
                self.images.append({
                    "src": src,
                    "alt": attrs.get("alt", "").strip(),
                    "logo": _looks_like_logo(attrs),
                    "header": bool(self._in_header),
                    # Wrapped in a link back to the home page. On a school site
                    # that is the masthead crest almost without exception — it
                    # is the thing you click to get home — and it is a fact
                    # about the markup rather than a guess about a filename.
                    "home_link": _is_home_link(self._link),
                })
        elif tag in ("video", "source"):
            src = attrs.get("src") or ""
            if src and not src.startswith("data:") and (tag == "video" or _VIDEO_EXT.search(src)):
                self.videos.append({"src": src, "kind": "file", "title": ""})
            if attrs.get("poster"):
                self.images.append({
                    "src": attrs["poster"], "alt": "", "logo": False, "header": False,
                    "home_link": False,
                })
        elif tag == "a" and attrs.get("href"):
            href = attrs["href"]
            # A fragment-only link is a jump within this page, not another page.
            # Left in, the "skip to content" link every accessible site opens
            # with defragments to the home page's own address and becomes the
            # home page's title.
            self._link = None if href.startswith("#") else href
            self._link_text = []

        if tag in _BLOCK_TAGS:
            self.chunks.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag == "style":
            self._in_style = False
        if tag in _SKIP_TAGS:
            self._skip = max(0, self._skip - 1)
        elif tag == "header":
            self._in_header = max(0, self._in_header - 1)
        elif tag == "address":
            self._in_address = max(0, self._in_address - 1)
            written = " ".join("".join(self._address_text).split())
            if 12 <= len(written) <= 300:
                self.addresses.append(written)
            self._address_text = []
        elif tag == "title":
            self._in_title = False
        elif tag == "a" and self._link is not None:
            label = " ".join("".join(self._link_text).split())
            href = self._link
            if label:
                self.links.append({"href": href, "text": label[:80]})
            # A video the school linked to rather than embedded — "Watch our
            # annual day" pointing straight at YouTube.
            if _VIDEO_HOST.search(href):
                self.videos.append({"src": href, "kind": "link", "title": label[:80]})
            elif _DOC_EXT.search(href):
                self.docs.append({"src": href, "text": label[:80]})
            self._link = None
        if tag in _BLOCK_TAGS:
            self.chunks.append("\n")

    def handle_data(self, data: str) -> None:
        if self._in_style:
            # Bounded: a bundled stylesheet inlined into the page can be
            # megabytes, and all that is wanted from it is the colours.
            if sum(len(c) for c in self.css) < 200_000:
                self.css.append(data)
            return
        if self._skip:
            return
        if self._in_title:
            self.title += data
            return
        self.chunks.append(data)
        if self._in_address:
            self._address_text.append(data)
        if self._link is not None:
            self._link_text.append(data)

    # -- results ------------------------------------------------------------
    def text(self) -> str:
        # Collapse runs of blank lines the block tags produced, but keep single
        # breaks: they are what tells a heading from the paragraph under it.
        raw = "".join(self.chunks)
        lines = [" ".join(ln.split()) for ln in raw.splitlines()]
        return "\n".join(ln for ln in lines if ln)

    def palette(self) -> list[str]:
        """The colours this site actually uses, commonest first.

        Greys are dropped, not because they are unimportant but because every
        site is mostly grey — a palette full of #333 and #f5f5f5 tells the
        assistant nothing about *this* school. What is left is the crest colour
        and whatever sits next to it, which is exactly the pair the theme wants.
        """
        counts: Counter[str] = Counter()
        blob = " ".join(self.css)
        for m in _HEX.finditer(blob):
            h = m.group(1).lower()
            if len(h) == 3:
                h = "".join(c * 2 for c in h)
            counts[f"#{h}"] += 1
        for m in _RGB.finditer(blob):
            try:
                r, g, b = (min(255, int(x)) for x in m.groups())
            except ValueError:
                continue
            counts[f"#{r:02x}{g:02x}{b:02x}"] += 1

        out = []
        for hexcode, _n in counts.most_common(120):
            r, g, b = (int(hexcode[i:i + 2], 16) for i in (1, 3, 5))
            # Saturation of an HSV cone. It is the only test needed for white
            # and every grey — those have no saturation by definition, and a
            # bright accent like #f9a825 is saturated however light it is, so
            # rejecting on brightness would throw away half the school colours
            # in the country. Near-black is the one case saturation cannot
            # judge, since a rounding error makes #050607 look colourful.
            hi, lo = max(r, g, b), min(r, g, b)
            if hi < 24 or (hi - lo) / hi < 0.22:
                continue
            out.append(hexcode)
            if len(out) >= 8:
                break
        return out


def _absolute(base: str):
    def go(href: str) -> str:
        return urldefrag(urljoin(base, (href or "").strip()))[0]
    return go


#: Hops a fetch may take after the first request. http→https, apex→www and one
#: CMS redirect is three; more than this is a loop or someone being clever.
MAX_REDIRECTS = 5
_REDIRECTS = frozenset({301, 302, 303, 307, 308})


def _check_peer(resp: httpx.Response) -> None:
    """Refuse a response whose socket ended up on a private address.

    ``_safe_url`` resolves the name and refuses a private answer, but the
    connection makes its own lookup a moment later; a name that answered
    "public" to the first and "127.0.0.1" to the second (DNS rebinding) would
    otherwise be read. Best effort: a transport that does not report its peer
    (a test's MockTransport) is not refused for that.
    """
    stream = resp.extensions.get("network_stream")
    if stream is None:
        return
    try:
        addr = stream.get_extra_info("server_addr")
    except Exception:  # noqa: BLE001 — not every stream can say
        return
    if addr and _blocked_ip(str(addr[0])):
        raise SiteReadError(_INSIDE)


async def _get_once(http: httpx.AsyncClient, url: str) -> httpx.Response:
    """One request to one already-checked URL, asking again as a browser if refused.

    The commonest way a migration dies at step one is a 403 from a firewall
    that decided the request was a robot — nothing is wrong with the address,
    the school can open it themselves, and the principal is told their website
    could not be read. One retry with a browser's headers clears most of those
    for the cost of a single extra round trip on sites that were failing
    anyway. What it will not clear is a WAF that challenges by IP or wants
    JavaScript run; those still come back 403, and the caller says so.
    """
    try:
        resp = await http.get(url, follow_redirects=False)
    except httpx.HTTPError as exc:
        raise SiteReadError(f"That page could not be reached: {exc}") from exc
    _check_peer(resp)
    if resp.status_code not in _REFUSED:
        return resp
    try:
        second = await http.get(url, headers=BROWSER_HEADERS, follow_redirects=False)
    except httpx.HTTPError:
        return resp  # The first answer was at least an answer; report that one.
    _check_peer(second)
    return second if second.status_code < 400 else resp


async def _get(http: httpx.AsyncClient, url: str) -> httpx.Response:
    """Fetch a URL, following redirects ourselves and re-checking every hop.

    Every hop's address goes through ``_safe_url`` again — scheme, port, a fresh
    DNS lookup and every address it returns — so a public page cannot redirect
    the server into its own network. At most ``MAX_REDIRECTS`` hops.
    """
    current = _safe_url(url)
    for _hop in range(MAX_REDIRECTS + 1):
        resp = await _get_once(http, current)
        if resp.status_code not in _REDIRECTS:
            return resp
        location = resp.headers.get("location")
        if not location:
            return resp
        current = _safe_url(urljoin(current, location.strip()))
    raise SiteReadError("That address redirects too many times to be read.")


def _refusal(status: int, what: str) -> str:
    """Why the fetch failed, in words the principal can act on.

    "That page returned 403." is true and useless — it reads like a fault in
    Skolar, and the one person who can do something about it has no idea what
    to do. These say whose refusal it was and what the way round is, because
    for every one of them there is a way round: build from the form.
    """
    if status in (401, 403):
        return (
            f"That {what} is behind a firewall that refuses automated visits "
            f"(it returned {status}). The site is fine — it just will not let "
            "our server read it. Building from your answers instead is the "
            "quickest way on; you can also paste the text of any page straight "
            "into the chat and it will be used."
        )
    if status == 429:
        return f"That site asked us to slow down ({status}). Try again in a few minutes."
    if status == 404:
        return f"There is no {what} at that address (404). Check it for a typo."
    if status >= 500:
        return f"That site is having trouble of its own right now ({status}). Try again later."
    return f"That {what} returned {status}."


def _client() -> httpx.AsyncClient:
    # follow_redirects=False on purpose: ``_get`` follows them, re-checking each hop.
    return httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False, headers=HEADERS)


async def read_page(raw_url: str) -> dict:
    """Fetch one page and return everything a person would see on it."""
    url = _safe_url(raw_url)
    async with _client() as http:
        resp = await _get(http, url)
    if resp.status_code >= 400:
        raise SiteReadError(_refusal(resp.status_code, "page"))
    ctype = resp.headers.get("content-type", "")
    if "html" not in ctype and "text" not in ctype:
        raise SiteReadError(f"That address is {ctype or 'not a web page'}, not a page to read.")
    if len(resp.content) > MAX_HTML_BYTES:
        raise SiteReadError("That page is too large to read.")

    parser = _Extract()
    parser.feed(resp.text)
    base = str(resp.url)
    absolute = _absolute(base)
    host = urlparse(base).netloc

    seen: set[str] = set()
    images: list[dict] = []
    best_logo, best_score = "", 0
    scored: list[tuple[int, str]] = []
    for img in parser.images:
        src = absolute(img["src"])
        if src in seen or not _IMAGE_EXT.search(src):
            continue
        seen.add(src)
        score = _logo_score(img, len(images))
        images.append({"url": src, "alt": img["alt"], "logo": img["logo"]})
        if score:
            scored.append((score, src))
        # Strictly greater, so ties go to the earlier image — which on a tie is
        # the one nearer the masthead.
        if score > best_score:
            best_logo, best_score = src, score
    # Two of the three signals, or it is just an early photograph.
    logo = best_logo if best_score >= 4 else ""

    videos: list[dict] = []
    seen_v: set[str] = set()
    for vid in parser.videos:
        src = absolute(vid["src"])
        if src in seen_v:
            continue
        seen_v.add(src)
        videos.append({"url": src, "kind": vid["kind"], "title": vid["title"]})

    docs: list[dict] = []
    seen_d: set[str] = set()
    for doc in parser.docs:
        src = absolute(doc["src"])
        if src in seen_d:
            continue
        seen_d.add(src)
        docs.append({"url": src, "text": doc["text"]})

    pages: list[dict] = []
    seen_links: set[str] = set()
    for link in parser.links:
        href = absolute(link["href"])
        # Only the school's own pages: an assistant that wanders off onto
        # Facebook has stopped rebuilding the school's website.
        if urlparse(href).netloc != host or href in seen_links:
            continue
        if _IMAGE_EXT.search(href) or _DOC_EXT.search(href) or href.startswith("mailto:"):
            continue
        seen_links.add(href)
        pages.append({"url": href, "text": link["text"]})

    text = parser.text()
    icon = absolute(parser.icons[0]) if parser.icons else ""
    og_image = absolute(parser.meta["og:image"]) if parser.meta.get("og:image") else ""

    # Everything that scored at all, best first, with the favicon and the
    # og:image on the end.
    #
    # One guess was not enough, and both ways of being wrong cost the school its
    # own crest. On a site whose masthead image scored 3 the guess came back
    # empty and the header was built from the school's name as text; on a
    # WordPress site a decorative banner outscored the round crest beside it and
    # the wrong picture went up. Neither is recoverable by the model, because a
    # single field gives it nothing to reconsider. A ranked list is: it can look
    # at two or three, and a favicon is a real crest at low resolution — poor
    # last resort, far better than giving up on the school's own mark.
    ordered = [u for _s, u in sorted(scored, key=lambda t: -t[0]) if not _NOT_A_LOGO.search(u)]
    ordered += [u for u in (icon, og_image) if u]
    logo_candidates: list[str] = []
    for url in ordered:
        if url not in logo_candidates:
            logo_candidates.append(url)

    return {
        "url": base,
        "title": " ".join(parser.title.split()),
        "text": text[:MAX_TEXT_CHARS],
        "truncated": len(text) > MAX_TEXT_CHARS,
        "images": images[:60],
        "videos": videos[:12],
        "documents": docs[:20],
        "pages": pages[:60],
        "logo": logo,
        "logo_candidates": logo_candidates[:6],
        "icon": icon,
        "og_image": og_image,
        "colours": parser.palette(),
        "emails": _find_emails(text, resp.text)[:6],
        "phones": _find_phones(text)[:6],
        "addresses": _find_addresses(text, resp.text, parser.addresses)[:4],
        "description": parser.meta.get("og:description") or parser.meta.get("description", ""),
    }


def _find_emails(text: str, html: str) -> list[str]:
    """Addresses on the page, including the ones only in a mailto: link."""
    found: list[str] = []
    for source in (text, html):
        for m in _EMAIL.finditer(source):
            addr = m.group(0).lower()
            # Filenames like logo@2x.png and tracking pixels match the shape of
            # an address without being one.
            if addr.endswith((".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg")):
                continue
            if addr not in found:
                found.append(addr)
    return found


def _find_addresses(text: str, html: str, written: list[str]) -> list[str]:
    """Where the school actually is, best source first.

    Three sources, in descending order of how much guessing each involves:
    schema.org fields the site published about itself, an <address> element it
    marked up by hand, and finally the PIN code — which is the only part of an
    Indian address a machine can find with certainty, so the line carrying it is
    taken whole rather than parsed.

    Why this exists at all: the address is the one contact detail with no
    format. A phone number is ten digits and an email has an @, so both were
    found from the first version of this file; an address is prose, so it was
    not found at all, and every rebuilt site came out with the address missing
    and nobody able to say why. A school's own address is not a detail — it is
    how a parent gets to the admissions interview.
    """
    out: list[str] = []

    def add(value: str) -> None:
        value = " ".join(value.split()).strip(" ,;|·-")
        if 12 <= len(value) <= 300 and value.lower() not in {o.lower() for o in out}:
            out.append(value)

    parts: dict[str, str] = {}
    for m in _JSONLD_ADDRESS.finditer(html):
        parts.setdefault(m.group(1).lower(), m.group(2))
    if parts:
        add(", ".join(
            parts[k] for k in ("streetaddress", "addresslocality", "addressregion", "postalcode")
            if parts.get(k)
        ))

    for value in written:
        add(value)

    # The PIN's own line, plus the line above it. An Indian address is written
    # over two or three lines and the PIN is on the last of them, so the line
    # alone is usually the city and the postcode with the street left behind.
    lines = [ln.strip() for ln in text.splitlines()]
    for i, line in enumerate(lines):
        if not _PIN.search(line):
            continue
        # A bare PIN on its own line belongs to the line before it.
        joined = line if len(line) > 24 else " ".join(filter(None, lines[max(0, i - 1):i + 1]))
        if "," not in joined and not _ADDRESS_WORD.search(joined):
            continue
        add(joined)
        if len(out) >= 4:
            break
    return out


def _find_phones(text: str) -> list[str]:
    found: list[str] = []
    for m in _PHONE.finditer(text):
        raw = m.group(0).strip()
        digits = re.sub(r"\D", "", raw)
        # Below ten digits it is a year, a pin code or a fee; above thirteen it
        # is two numbers the regex ran together.
        if not 10 <= len(digits) <= 13:
            continue
        if raw not in found:
            found.append(raw)
    return found


# ---------------------------------------------------------------------------
# Mapping a whole site
# ---------------------------------------------------------------------------
async def _sitemap_urls(http: httpx.AsyncClient, root: str) -> list[str]:
    """Every URL the site publishes about itself, if it publishes one.

    A sitemap is the honest answer to "what pages are there" — it is the list
    the school's own CMS believes in, ordered and complete, including the pages
    the navigation menu hides behind a dropdown that never rendered into HTML.
    Tried first for exactly that reason; the navigation is the fallback.
    """
    candidates = [urljoin(root, p) for p in ("/sitemap.xml", "/sitemap_index.xml", "/sitemap-index.xml")]
    try:
        robots = await _get(http, urljoin(root, "/robots.txt"))
        if robots.status_code < 400:
            for line in robots.text.splitlines()[:200]:
                if line.lower().startswith("sitemap:"):
                    candidates.insert(0, line.split(":", 1)[1].strip())
    except (httpx.HTTPError, SiteReadError):
        pass

    urls: list[str] = []
    seen_maps: set[str] = set()
    # One level of index expansion. A sitemap index pointing at sitemap indexes
    # is legal and vanishingly rare, and chasing it is how a crawl runs away.
    queue = candidates[:4]
    while queue and len(urls) < MAX_MAPPED_PAGES * 6:
        target = queue.pop(0)
        if target in seen_maps:
            continue
        seen_maps.add(target)
        try:
            # Through _get, like every other request: a sitemap address comes
            # from the site's own robots.txt or index, so it is as untrusted as
            # any other URL the site hands us.
            resp = await _get(http, target)
        except (httpx.HTTPError, SiteReadError):
            continue
        if resp.status_code >= 400 or len(resp.content) > MAX_SITEMAP_BYTES:
            continue
        body = resp.text
        if "<sitemapindex" in body[:2000].lower():
            queue.extend(re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", body)[:6])
            continue
        found = re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", body)
        if found:
            urls.extend(found)
            break
    return urls


def _rank(url: str, host: str, nav_order: dict[str, int]) -> tuple:
    """Sort key: the pages a visitor would find first, first.

    The home page, then whatever the navigation listed and in the order it
    listed it, then everything else shallowest-first. This ordering is what the
    importer builds in, so it decides which pages get made while the principal
    is still watching.
    """
    path = urlparse(url).path.rstrip("/")
    depth = path.count("/")
    return (0 if not path else 1, nav_order.get(url, 500), depth, len(path), url)


def _worth_rebuilding(url: str, host: str) -> bool:
    parts = urlparse(url)
    if parts.netloc != host or parts.scheme not in ("http", "https"):
        return False
    if _IMAGE_EXT.search(url) or _DOC_EXT.search(url) or _VIDEO_EXT.search(url):
        return False
    if _JUNK_PATH.search(parts.path):
        return False
    # A query string on a school site is a filter, a paginator or a session id,
    # never a page in its own right.
    return not parts.query


async def map_site(raw_url: str) -> dict:
    """Discover a site's pages, and read enough of the home page to plan from.

    Returns the migration plan's raw material in one call: the school's name and
    palette, and an ordered list of the pages worth rebuilding. Doing this in
    one call rather than making the assistant click through link by link is what
    lets the principal be shown a checklist up front instead of watching an
    empty page while an agent explores.
    """
    home = await read_page(raw_url)
    base = home["url"]
    host = urlparse(base).netloc
    root = f"{urlparse(base).scheme}://{host}"

    nav_order = {p["url"]: i for i, p in enumerate(home["pages"])}
    titles = {p["url"]: p["text"] for p in home["pages"]}

    async with _client() as http:
        try:
            listed = await _sitemap_urls(http, root)
        except Exception:  # noqa: BLE001 — no sitemap is normal, not a failure
            listed = []

    source = "sitemap" if listed else "navigation"
    candidates: list[str] = []
    for url in [base, *nav_order.keys(), *(urldefrag(u)[0] for u in listed)]:
        if url not in candidates and _worth_rebuilding(url, host):
            candidates.append(url)

    candidates.sort(key=lambda u: _rank(u, host, nav_order))
    chosen = candidates[:MAX_MAPPED_PAGES]

    pages = [
        {
            "url": u,
            # The navigation's own words for the page beat a slug every time —
            # "Fee Structure" rather than "fee-structure-2".
            "title": titles.get(u) or _title_from_path(u),
            "is_home": u.rstrip("/") == base.rstrip("/"),
        }
        for u in chosen
    ]

    return {
        "home_url": base,
        "site_title": home["title"],
        # How much was actually on the home page. A site whose content is drawn
        # by JavaScript answers this request with an empty shell, and these two
        # numbers are the only way to tell that apart from a sparse school site
        # before fifteen blank pages have been built from it.
        "home_text_chars": len(home["text"]),
        "home_image_count": len(home["images"]),
        "description": home["description"],
        "logo": home["logo"] or home["icon"],
        "logo_candidates": home["logo_candidates"],
        "colours": home["colours"],
        "phones": home["phones"],
        "emails": home["emails"],
        "addresses": home["addresses"],
        "page_count": len(pages),
        "discovered_by": source,
        "more_pages_exist": len(candidates) > len(chosen),
        "pages": pages,
    }


def _title_from_path(url: str) -> str:
    slug = urlparse(url).path.rstrip("/").rsplit("/", 1)[-1]
    slug = re.sub(r"\.\w{2,5}$", "", slug)
    return slug.replace("-", " ").replace("_", " ").strip().title() or "Home"


def _sniff_image(blob: bytes) -> str:
    """The image type from the bytes themselves, or "" if it is not an image.

    Magic numbers, because a Content-Type header is written by whoever
    configured the server and the first eight bytes of a PNG are written by the
    thing that made the PNG.
    """
    if blob.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if blob.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if blob.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if blob[:4] == b"RIFF" and blob[8:12] == b"WEBP":
        return "image/webp"
    if blob[:12].lstrip()[:4].lower() in (b"<svg", b"<?xm"):
        return "image/svg+xml"
    return ""


async def fetch_image(raw_url: str) -> tuple[str, str, str]:
    """Download one image. Returns (base64, filename, content_type)."""
    url = _safe_url(raw_url)
    async with _client() as http:
        resp = await _get(http, url)
    if resp.status_code >= 400:
        raise SiteReadError(_refusal(resp.status_code, "image"))
    ctype = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
    if not ctype.startswith("image/"):
        # A CDN that labels its own images application/octet-stream is common
        # enough to matter — one school's entire media library came back
        # unreadable for that reason alone, logo included. The bytes are not
        # ambiguous, so ask them instead of the header.
        sniffed = _sniff_image(resp.content)
        if not sniffed:
            raise SiteReadError(f"That address is {ctype or 'not an image'}.")
        ctype = sniffed
    if len(resp.content) > MAX_IMAGE_BYTES:
        raise SiteReadError("That image is too large to bring across.")
    name = (urlparse(str(resp.url)).path.rsplit("/", 1)[-1] or "image")[:120]
    return base64.b64encode(resp.content).decode(), name, ctype


# What the model can actually be shown. SVG and .ico are not among them, which
# matters here because a school's logo is very often an SVG — those come back
# described rather than displayed, and the description says enough to act on.
VIEWABLE = frozenset({"image/jpeg", "image/png", "image/gif", "image/webp"})

# Well under the API's per-image ceiling. A masthead crest is tens of kilobytes;
# anything past this is a hero photograph that got into the candidate list.
MAX_VIEW_BYTES = 3 * 1024 * 1024


async def view_images(urls: list[str], *, limit: int = 6) -> list[dict]:
    """Fetch images so the model can LOOK at them.

    The reason this exists: every tool here returned text, so the assistant
    choosing a school's logo was choosing between filenames and DOM positions
    and had never seen a pixel. That is a guess dressed up as a decision, and it
    is why a decorative banner could win against the crest sitting beside it —
    the two are obviously different to anyone who looks, and identical to
    something reading `bg_band13b2-1.png` and `cropped-logo_round.png`.

    Returns one entry per URL: either the bytes to display, or the reason it
    cannot be displayed. A failure is never fatal — a logo that will not
    download is one candidate gone, not the end of the search.
    """
    picked = [u for u in urls if u][:limit]
    results = await asyncio.gather(
        *(fetch_image(u) for u in picked), return_exceptions=True
    )
    out: list[dict] = []
    for url, res in zip(picked, results):
        if isinstance(res, BaseException):
            out.append({"url": url, "error": str(res) or res.__class__.__name__})
            continue
        data, name, ctype = res
        if ctype not in VIEWABLE:
            # Said rather than shown. "It is an SVG called school-logo.svg" is
            # most of what looking at it would have told you anyway.
            out.append({"url": url, "note": f"{ctype}, cannot be displayed", "filename": name})
        elif len(data) * 3 // 4 > MAX_VIEW_BYTES:
            out.append({"url": url, "note": "too large to display", "filename": name})
        else:
            out.append({"url": url, "data_b64": data, "content_type": ctype, "filename": name})
    return out


async def fetch_images(urls: list[str], *, limit: int = 12) -> list[dict]:
    """Download several images at once.

    Sequentially, twelve photographs is twelve round trips of network latency
    inside one tool call, and the principal watches a spinner through all of
    them. Concurrently it is one. The gather never raises: an image that fails
    comes back as an error string beside the ones that worked, because a broken
    link on page four should not abandon the other eleven photographs.
    """
    picked = [u for u in urls if u][:limit]
    results = await asyncio.gather(
        *(fetch_image(u) for u in picked), return_exceptions=True
    )
    out: list[dict] = []
    for url, res in zip(picked, results):
        if isinstance(res, BaseException):
            out.append({"url": url, "error": str(res) or res.__class__.__name__})
        else:
            data, name, ctype = res
            out.append({"url": url, "data_b64": data, "filename": name, "content_type": ctype})
    return out
