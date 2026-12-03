"""The website build's bookkeeping — the part that must not regress.

These cover one failure, and it is worth naming precisely because it was
expensive and completely silent. A school's site was built fifteen pages at a
time, each page created a moment before it was written. The home page's nav was
therefore composed when no other page existed, so the model wrote the links a
school site usually has rather than the ones this site had — and that nav was
then copied onto every page. The result passed every check we had: the pages
were real, the markup was good, nothing errored. It was only broken when
somebody clicked, and what they got was a stock template carrying another
school's details.

So: pages exist before anything links to them, the addresses are stated, and
dead links are found by a sweep rather than by hoping the review turn notices.
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

# Run either under pytest (rootdir is on the path already) or directly with
# `python tests/test_site_build.py`, which is how this gets run on a machine
# where pytest is not installed.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app import site_import  # noqa: E402


class FakeApi:
    """The CMS, reduced to what ``_ensure_pages`` and the sweep touch."""

    def __init__(self, rows: list[dict] | None = None) -> None:
        self.rows = list(rows or [])
        self.created: list[tuple[str, str, bool]] = []
        self.homed: list[str] = []

    async def pages(self, *, meta: bool = True) -> list[dict]:
        return self.rows

    async def create_page(self, *, title: str, slug: str, is_home: bool = False) -> dict:
        row = {
            "id": f"id-{slug}", "title": title, "slug": slug,
            "is_home": is_home, "path": "" if is_home else slug, "html": "",
        }
        self.created.append((title, slug, is_home))
        self.rows.append(row)
        return row

    async def set_home(self, page_id: str) -> dict:
        self.homed.append(page_id)
        for row in self.rows:
            if row["id"] == page_id:
                row["is_home"] = True
                row["path"] = ""
        return {}


class FakeSession:
    def __init__(self, api: FakeApi) -> None:
        self.api = api


def _plan(*titles: str) -> list[dict]:
    """A page plan, built past the cap on how many pages one run writes.

    Deliberately not through ``_pages_from_form``: the cap is a decision about
    how much gets built before the principal is asked again, not a claim that a
    site can only ever have one page — they add the rest from the chat, and
    ``_ensure_pages`` and ``_nav_block`` have to be right when they do.
    """
    return [
        {"title": title, "url": "", "is_home": i == 0}
        for i, title in enumerate(titles)
    ]


# ---------------------------------------------------------------------------
# Pages exist before anything can link to them
# ---------------------------------------------------------------------------
def test_every_planned_page_is_created_before_the_build_starts():
    plan = _plan("Home", "About Us", "Admissions", "Photo Gallery")
    api = FakeApi()
    asyncio.run(site_import._ensure_pages(FakeSession(api), plan))

    assert [slug for _t, slug, _h in api.created] == [
        "home", "about-us", "admissions", "photo-gallery"
    ]
    # Every page knows its own address — that is what the nav is written from.
    assert [p["path"] for p in plan] == ["", "about-us", "admissions", "photo-gallery"]


def test_home_answers_the_root_path():
    plan = _plan("Home", "Contact Us")
    api = FakeApi()
    asyncio.run(site_import._ensure_pages(FakeSession(api), plan))
    assert plan[0]["is_home"] and plan[0]["path"] == ""


def test_rerunning_over_a_half_built_site_adopts_rather_than_duplicates():
    """A stopped build that is started again must not leave two About pages."""
    api = FakeApi([
        {"id": "h", "title": "Home", "slug": "home", "is_home": True, "path": ""},
        {"id": "a", "title": "About Us", "slug": "about-us", "is_home": False,
         "path": "about-us"},
    ])
    plan = _plan("Home", "About Us", "Admissions")
    asyncio.run(site_import._ensure_pages(FakeSession(api), plan))
    assert [slug for _t, slug, _h in api.created] == ["admissions"]


def test_an_existing_home_page_is_adopted_not_replaced():
    api = FakeApi([
        {"id": "w", "title": "Welcome", "slug": "welcome", "is_home": True, "path": ""},
    ])
    plan = _plan("Home", "Contact Us")
    asyncio.run(site_import._ensure_pages(FakeSession(api), plan))
    # "/" is a flag, not an address: a home page slugged "welcome" still owns it.
    assert not any(is_home for _t, _s, is_home in api.created)


# ---------------------------------------------------------------------------
# The addresses, stated
# ---------------------------------------------------------------------------
def test_the_nav_block_names_every_real_address():
    plan = _plan("Home", "About Us", "Fee Structure")
    asyncio.run(site_import._ensure_pages(FakeSession(FakeApi()), plan))
    block = site_import._nav_block(plan)
    assert "- Home: / — the home page" in block
    assert "- About Us: /about-us" in block
    assert "- Fee Structure: /fee-structure" in block


# ---------------------------------------------------------------------------
# Dead links are found, not hoped about
# ---------------------------------------------------------------------------
def test_dead_links_finds_links_to_pages_that_do_not_exist():
    html = {
        "": '<a href="/">Home</a><a href="/about-us">About</a><a href="/admissions">Apply</a>',
        "about-us": '<a href="/gallery">Photos</a>',
    }
    dead = site_import._dead_links(html, {"", "about-us"})
    assert dead == {"": ["admissions"], "about-us": ["gallery"]}


def test_dead_links_ignores_platform_and_off_site_addresses():
    html = {
        "": (
            '<a href="/api/erp/site/media/abc/raw">image</a>'
            '<a href="https://cbse.gov.in">CBSE</a>'
            '<a href="mailto:office@school.edu">Email</a>'
            '<a href="tel:+915224001900">Call</a>'
            '<a href="/#top">Top</a>'
        )
    }
    assert site_import._dead_links(html, {""}) == {}


def test_a_clean_site_reports_nothing():
    html = {"": '<a href="/about-us">About</a>', "about-us": '<a href="/">Home</a>'}
    assert site_import._dead_links(html, {"", "about-us"}) == {}


def test_the_link_report_names_the_page_and_the_bad_address():
    rows = [
        {"path": "", "title": "Home",
         "html": '<a href="/about-us">A</a><a href="/admissions">B</a>'},
        {"path": "about-us", "title": "About", "html": '<a href="/">Home</a>'},
    ]
    report = asyncio.run(site_import._link_report(FakeSession(FakeApi(rows))))
    assert "/admissions" in report
    assert "on /:" in report


def test_the_link_report_says_so_when_the_site_is_clean():
    rows = [{"path": "", "title": "Home", "html": '<a href="/">Home</a>'}]
    report = asyncio.run(site_import._link_report(FakeSession(FakeApi(rows))))
    assert "no broken internal links" in report


# ---------------------------------------------------------------------------
# One page, for now
#
# A fifteen-page build is a quarter of an hour before the principal finds out
# whether they like it, and it repeats whatever the first page got wrong
# fourteen times. So a run writes the home page and stops — which only works if
# the pages that were not built are named, and if the turns that write the
# markup are told the other addresses do not exist.
# ---------------------------------------------------------------------------
def test_a_run_builds_the_home_page_and_nothing_else():
    pages = site_import._pages_from_form(
        {"pages": ["Home", "About Us", "Admissions", "Contact Us"]}
    )
    assert [p["title"] for p in pages] == ["Home"]
    assert pages[0]["is_home"]


def test_the_home_page_is_built_even_when_the_form_did_not_ask_for_one():
    pages = site_import._pages_from_form({"pages": ["Admissions", "Gallery"]})
    assert len(pages) == 1 and pages[0]["is_home"]


def test_a_one_page_site_is_told_to_use_anchors_not_to_invent_pages():
    block = site_import._nav_block(_plan("Home"))
    assert "ONE page" in block
    assert "not create any" in block  # ...no add_page, whatever the nav wants
    assert "#admissions" in block     # the anchor is what the nav links to


def test_the_link_report_does_not_offer_a_new_page_on_a_one_page_site():
    rows = [{"path": "", "title": "Home", "html": '<a href="/admissions">Apply</a>'}]
    report = asyncio.run(
        site_import._link_report(FakeSession(FakeApi(rows)), one_page=True)
    )
    assert "/admissions" in report
    assert "add_page" not in report


# ---------------------------------------------------------------------------
# Contact details, found rather than left blank
#
# Every rebuilt site came out saying "[School address to be confirmed]". Two
# separate faults: nothing extracted an address (a phone is ten digits and an
# email has an @, but an address is prose), and the prompt told the model to
# write a placeholder when a fact was missing. A parent cannot ring a
# placeholder, and the principal never sees it until the site is public.
# ---------------------------------------------------------------------------
from app import web_reader  # noqa: E402


def test_an_address_is_found_from_the_pin_code_line():
    text = "Contact Us\nSector-XII, R K Puram New Delhi 110022 India\nAdmissions"
    assert web_reader._find_addresses(text, "", []) == [
        "Sector-XII, R K Puram New Delhi 110022 India"
    ]


def test_a_hyphenated_pin_is_still_an_address():
    """"New Delhi-110065" is how half of India writes it."""
    found = web_reader._find_addresses("F-Block, East of Kailash New Delhi-110065", "", [])
    assert found == ["F-Block, East of Kailash New Delhi-110065"]


def test_a_year_range_is_not_an_address():
    """"2026-272027-28" carries six digits after a hyphen and means nothing."""
    assert web_reader._find_addresses("Admissions Open for2026-272027-28", "", []) == []


def test_a_six_figure_boast_is_not_an_address():
    assert web_reader._find_addresses("Ryanites 250000+", "", []) == []


def test_schema_org_beats_guessing_at_the_text():
    html = ('{"streetAddress":"12 Church Road","addressLocality":"Pune",'
            '"addressRegion":"MH","postalCode":"411001"}')
    assert web_reader._find_addresses("", html, [])[0] == (
        "12 Church Road, Pune, MH, 411001"
    )


def test_a_page_with_no_address_says_so_rather_than_inventing_one():
    assert web_reader._find_addresses("Welcome to our school. Admissions open.", "", []) == []


def test_no_brief_tells_the_model_to_write_a_placeholder():
    """The rule that produced "[School address to be confirmed]" is gone.

    Checked across every brief at once, because the instruction was repeated in
    four of them and removing three would have left the fourth writing them.
    """
    briefs = " ".join([
        site_import.TRUTH_FROM_FORM, site_import.TRUTH_FROM_SITE,
        site_import.PAGE_BRIEF, site_import.FORM_PAGE_BRIEF,
        site_import.REVIEW_BRIEF, site_agent.SYSTEM,
    ]).lower()
    assert "write it with an obvious placeholder" not in briefs
    assert "put in an obvious placeholder" not in briefs
    # ...and every one of them is told the opposite.
    for brief in (site_import.TRUTH_FROM_FORM, site_import.TRUTH_FROM_SITE):
        assert "write no placeholders" in brief.lower()


def test_a_spacer_gif_is_never_offered_as_the_logo():
    """A lazy-loader's 1x1 transparent GIF sits high in the markup and scores well."""
    page = {"src": "/img/1x1.trans.gif", "alt": "", "logo": False, "header": True}
    assert web_reader._logo_score(page, 0) > 0          # it does score...
    assert web_reader._NOT_A_LOGO.search("/img/1x1.trans.gif")  # ...and is filtered


def test_a_real_crest_is_not_filtered_as_a_spacer():
    for url in ("/assets/school-logo.svg", "/media/crest-round-204x198.png"):
        assert not web_reader._NOT_A_LOGO.search(url), url


def test_the_logo_instruction_forbids_a_substitute():
    """Both states of the block, because both end with the same prohibition."""
    got = site_import._logo_block([{"source": "https://s/c.png", "media": "/m/1"}]).lower()
    none = site_import._logo_block([]).lower()
    for brief in (got, none):
        assert "never substitute a stock logo" in brief
        assert "another school's badge" in brief
    # The text fallback is allowed only where there was genuinely nothing.
    assert "only if none of them is the school's mark" in got
    assert "set the school's name in text" in none


def test_the_thing_you_click_to_get_home_outranks_a_banner():
    """The strongest structural signal, and it was going unused."""
    crest = {"src": "/i/c.png", "alt": "", "logo": False, "header": True, "home_link": True}
    banner = {"src": "/i/band.png", "alt": "", "logo": False, "header": True, "home_link": False}
    assert web_reader._logo_score(crest, 0) > web_reader._logo_score(banner, 0)


def test_only_the_front_page_counts_as_a_home_link():
    for href in ("/", "index.html", "/index.php", "https://school.edu.in/"):
        assert web_reader._is_home_link(href), href
    for href in ("/about", "#main", None, "https://facebook.com/school"):
        assert not web_reader._is_home_link(href), href


def test_an_image_is_recognised_by_its_bytes_not_its_content_type():
    """A CDN calling its own logo application/octet-stream must not hide it."""
    assert web_reader._sniff_image(b"\x89PNG\r\n\x1a\n rest") == "image/png"
    assert web_reader._sniff_image(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == "image/webp"
    assert web_reader._sniff_image(b"\xff\xd8\xff\xe0") == "image/jpeg"
    assert web_reader._sniff_image(b"<html><body>nope") == ""


def test_only_displayable_types_are_sent_as_pictures():
    """SVG is most of the logos on the web and none of what can be shown."""
    assert "image/svg+xml" not in web_reader.VIEWABLE
    assert {"image/png", "image/jpeg", "image/webp", "image/gif"} == set(web_reader.VIEWABLE)


def test_the_build_is_told_to_look_before_choosing_a_logo():
    block = site_import._logo_block([{"source": "https://s/c.png", "media": "/m/1"}])
    assert "view_images" in block and "LOOK" in block
    # It must be shown the address it can fetch AND the one the markup needs.
    assert "https://s/c.png" in block and "/m/1" in block


def test_the_identity_brief_has_a_slot_for_the_prepared_logo():
    """A missing slot would raise KeyError mid-build, after pages were created."""
    rendered = site_import.IDENTITY_BRIEF.format(
        brief="b", identity="{}", count="one page", nav="n",
        logo=site_import._logo_block([]), finish="f",
    )
    assert "Settle the school's mark" in rendered


def test_the_crest_is_fetched_before_the_model_gets_a_turn():
    """The fix for a build that imported 18 photographs and no logo.

    Getting the file must not depend on the model choosing to ask for it, so
    this runs in code — and it runs over every candidate, not the one that
    happened to clear a scoring threshold.
    """
    class Api:
        def __init__(self): self.saved = []
        async def upload_media(self, *, filename, content_type, data_b64, alt_text=None):
            self.saved.append(filename)
            return {"filename": filename, "url": f"/api/erp/site/media/{len(self.saved)}/raw"}

    class Session:
        def __init__(self): self.api = Api()

    async def fake_view(urls, *, limit):
        return [{"url": u, "data_b64": "eA==", "content_type": "image/png",
                 "filename": u.rsplit("/", 1)[-1]} for u in urls[:limit]]

    session = Session()
    real = site_import.web_reader.view_images
    site_import.web_reader.view_images = fake_view
    try:
        got = asyncio.run(site_import._import_logo(session, {
            "logo_candidates": ["https://s/crest.png", "https://s/badge.png"],
        }))
    finally:
        site_import.web_reader.view_images = real

    assert [c["source"] for c in got] == ["https://s/crest.png", "https://s/badge.png"]
    assert [c["media"] for c in got] == ["/api/erp/site/media/1/raw", "/api/erp/site/media/2/raw"]
    assert session.api.saved == ["crest.png", "badge.png"]


def test_a_site_with_no_retrievable_crest_does_not_stop_the_build():
    class Session:
        api = None
    assert asyncio.run(site_import._import_logo(Session(), {})) == []
    assert asyncio.run(site_import._import_logo(Session(), {"logo_candidates": []})) == []


# ---------------------------------------------------------------------------
# A build outlives the tab that started it
#
# Closing the editor used to cancel the run wherever it had got to, so a
# principal who closed the tab eight pages into a fourteen-page site came back
# to a half-written website and nothing explaining why. It was also the wrong
# way round: a browser that crashed never sent the close, so an accident let the
# build finish while the deliberate action destroyed it.
# ---------------------------------------------------------------------------
from app import site_agent  # noqa: E402
from app.api.routes import site_agent as site_agent_routes  # noqa: E402


class FakePrincipal:
    # The routes are the principal's only, and a session belongs to its school.
    user_id = "user-1"
    school_id = "school-1"
    is_superadmin = False


def _session_with_a_build_running():
    session = site_agent.new_session(school_id="school-1", user_id="user-1")
    session.import_job = site_import.ImportJob(
        total=14, done=6, current="Admissions", stage="page"
    )
    return session


def test_closing_the_editor_does_not_cancel_a_running_build():
    async def scenario():
        session = _session_with_a_build_running()
        session.turn = asyncio.create_task(asyncio.sleep(5))
        await site_agent_routes.close_session(session.id, principal=FakePrincipal())
        await asyncio.sleep(0)
        kept = site_agent.get(session.id, user_id="user-1") is not None
        session.turn.cancel()
        await site_agent.end(session.id)
        return kept, session

    kept, session = asyncio.run(scenario())
    assert kept, "the session must survive so the build can finish"
    assert session.attached is False, "but nothing is listening to it any more"


def test_closing_an_idle_editor_does_end_the_session():
    async def scenario():
        session = site_agent.new_session(school_id="school-1", user_id="user-1")
        await site_agent_routes.close_session(session.id, principal=FakePrincipal())
        return site_agent.get(session.id, user_id="user-1")

    assert asyncio.run(scenario()) is None


def test_the_reaper_leaves_a_building_session_alone():
    async def scenario():
        session = _session_with_a_build_running()
        session.touched -= site_agent.SESSION_TTL_SECONDS + 60
        reaped = await site_agent.reap()
        alive = site_agent.get(session.id, user_id="user-1") is not None
        await site_agent.end(session.id)
        return reaped, alive

    reaped, alive = asyncio.run(scenario())
    assert reaped == 0 and alive


def test_the_reaper_collects_it_once_the_build_is_over():
    async def scenario():
        session = _session_with_a_build_running()
        session.import_job = None
        session.touched -= site_agent.SESSION_TTL_SECONDS + 60
        return await site_agent.reap()

    assert asyncio.run(scenario()) == 1


def test_reopening_the_editor_rejoins_the_build_in_progress():
    async def scenario():
        session = _session_with_a_build_running()
        found = site_agent.find_live_build(school_id="school-1", user_id="user-1")
        await site_agent.end(session.id)
        return session, found

    session, found = asyncio.run(scenario())
    assert found is not None and found.id == session.id


def test_a_build_for_another_principal_is_never_rejoined():
    async def scenario():
        session = _session_with_a_build_running()
        other = site_agent.find_live_build(school_id="school-1", user_id="somebody-else")
        wrong_school = site_agent.find_live_build(school_id="school-2", user_id="user-1")
        await site_agent.end(session.id)
        return other, wrong_school

    other, wrong_school = asyncio.run(scenario())
    assert other is None and wrong_school is None


def test_a_stopped_build_is_no_longer_protected():
    """Stop is the deliberate decision, and it must still end the run."""
    async def scenario():
        session = _session_with_a_build_running()
        session.import_job.cancelled = True          # what POST /stop sets
        building = session.building
        session.touched -= site_agent.SESSION_TTL_SECONDS + 60
        reaped = await site_agent.reap()
        return building, reaped

    building, reaped = asyncio.run(scenario())
    assert building is False and reaped == 1


def test_rebind_swaps_the_token_the_build_writes_with():
    session = site_agent.new_session(school_id="school-1", user_id="user-1")
    session.rebind(bearer="first", base_url="http://gateway")
    first = session.api
    session.rebind(bearer="second", base_url="http://gateway")
    assert session.bearer == "second"
    assert session.api is not first and session.api.bearer == "second"
    # An empty token is a bug upstream, not a reason to break a running build.
    session.rebind(bearer="", base_url="http://gateway")
    assert session.bearer == "second"
    asyncio.run(site_agent.end(session.id))


if __name__ == "__main__":  # pragma: no cover — pytest is not always installed
    import sys

    failed = 0
    for name, fn in sorted(globals().items()):
        if not name.startswith("test_") or not callable(fn):
            continue
        try:
            fn()
            print(f"  PASS  {name}")
        except AssertionError as exc:
            failed += 1
            print(f"  FAIL  {name}: {exc}")
    print(f"\n{'FAILED' if failed else 'OK'} — {failed} failure(s)")
    sys.exit(1 if failed else 0)
