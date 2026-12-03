"""Bug sheet round 12: Principal TEST 3 BUG-167 and Teacher TEST 2 BUG-011.

BUG-167 (Admission Enquiry): "the stages sort option is not working". The Stage
        filter now applies as soon as a stage is picked (the other fields still
        wait for Filter), and the Stage column header sorts the whole list by the
        pipeline order (enquiry to enrolled), a second click reversing it, with an
        arrow for the direction. Every enquiry is loaded (fetchAllPages), so the
        sort orders the list before it is cut into pages.
BUG-011 (Teacher AI Studio): the Overview was buttons to the other tools, so it
        is gone from the menu, the AI Studio group lists the tools, and /ai (kept
        for bookmarks and /ai-tools) opens the first tool the teacher can use.
There is no JS test runner in this frontend, so these read the source.
"""

from __future__ import annotations

import pathlib
import re

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
ENQUIRY = WEB / "app" / "(principal)" / "app" / "(app)" / "admissions" / "enquiry" / "page.tsx"
AI_PAGE = WEB / "app" / "(staff)" / "staff" / "(app)" / "ai" / "page.tsx"
AI_TOOLS_PAGE = WEB / "app" / "(staff)" / "staff" / "(app)" / "ai-tools" / "page.tsx"
STAFF_NAV = WEB / "portals" / "staff" / "lib" / "nav.ts"
TREE = WEB / "app" / "(principal)" / "app" / "(app)" / "staff" / "designation" / "privilege-tree.ts"
ADMISSIONS_API = ERP / "backend" / "erp-service" / "app" / "api" / "routes" / "admissions.py"
ENDPOINTS = ERP / "packages" / "shared-api" / "src" / "endpoints.ts"


def read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


# ── BUG-167 ──────────────────────────────────────────────────────────────────


def test_bug_167_stage_order_is_the_pipeline_order() -> None:
    src = read(ENQUIRY)
    assert 'const STAGES = ["enquiry", "application", "interview", "offer", "enrolled"] as const;' in src
    # The same order the server ranks stages by.
    assert 'STAGE_RANK = {"enquiry": 0, "application": 1, "interview": 2, "offer": 3, "enrolled": 4}' in read(ADMISSIONS_API)


def test_bug_167_stage_filter_applies_on_pick() -> None:
    src = read(ENQUIRY)
    select = src.split('<span className="sr-only">Stage</span>', 1)[1].split("</select>", 1)[0]
    assert "setDraft({ ...draft, stage: e.target.value });" in select
    assert "setApplied({ ...applied, stage: e.target.value });" in select
    assert "setPage(1);" in select
    # The Filter button still applies the rest of the draft.
    assert "setApplied(draft);" in src and '<Filter className="h-4 w-4" /> Filter' in src


def test_bug_167_stage_header_sorts_and_reverses() -> None:
    src = read(ENQUIRY)
    assert 'const [stageSort, setStageSort] = useState<"asc" | "desc" | null>(null);' in src
    head = src.split("<thead>", 1)[1].split("</thead>", 1)[0]
    assert 'c === "Stage" ?' in head and 'data-testid="sort-stage"' in head
    assert 'setStageSort(stageSort === "asc" ? "desc" : "asc");' in head
    assert 'aria-sort={stageSort === "asc" ? "ascending" : stageSort === "desc" ? "descending" : "none"}' in head
    assert "<ArrowUp " in head and "<ArrowDown " in head and "<ArrowUpDown " in head
    filtered = src.split("const filtered = useMemo(", 1)[1].split("const pages =", 1)[0]
    assert "(STAGES as readonly string[]).indexOf(r.stage)" in filtered
    assert 'stageSort === "asc" ? rank(a) - rank(b) : rank(b) - rank(a)' in filtered
    assert "[rows, tab, applied, stageSort]" in filtered


def test_bug_167_sort_covers_every_page() -> None:
    src = read(ENQUIRY)
    # Sorted before the page is cut, from every enquiry the API holds.
    assert src.index("out.sort((a, b) => (stageSort") < src.index("const shown = filtered.slice(")
    assert 'queryFn: () => api.admissions() }' in src
    assert "return params?.limit !== undefined ? page(params.limit, 0) : fetchAllPages(page);" in read(ENDPOINTS)


# ── BUG-011 ──────────────────────────────────────────────────────────────────


def test_bug_011_overview_is_not_in_the_menu() -> None:
    nav = read(STAFF_NAV)
    assert 'label: "Overview"' not in nav
    assert not re.search(r'href: "/ai",', nav)
    assert '{ href: "/ai-studio", label: "AI Studio", icon: Sparkles, header: true, ai: "any" }' in nav


def test_bug_011_ai_studio_lists_every_tool() -> None:
    nav = read(STAFF_NAV)
    group = nav.split('label: "AI Studio"', 1)[1].split("header: true", 2)[1]
    hrefs = re.findall(r'\{ href: "([^"]+)"[^}]*child: true', group)
    # The AI Assistant first: /ai opens it. The AI Lab, once only a hub tile, is here too.
    assert hrefs == ["/ai/assistant", "/ai/quiz", "/ai/assignments", "/ai/check", "/ai/lab"]


def test_bug_011_ai_address_opens_the_first_tool() -> None:
    src = read(AI_PAGE)
    assert "const TOOLS = [" not in src and "<Link" not in src
    assert 'NAV.findIndex((i) => i.header && i.label === "AI Studio")' in src
    assert "ai.allows(t.ai) && allowed(t.module, t.href)" in src
    assert 'router.replace(first?.href ?? "/ai/assistant");' in src
    assert 'import { useRouter } from "@staff/navigation";' in src
    assert 'redirect("/ai");' in read(AI_TOOLS_PAGE)


def test_bug_011_overview_was_never_a_grant() -> None:
    # The privilege tree lists only entries with a module; the Overview had none,
    # so no saved grant names it, and the tools keep their own modules.
    assert "if (!item.module || item.header) continue;" in read(TREE)
    nav = read(STAFF_NAV)
    assert '{ href: "/ai/quiz", label: "AI Quiz Builder", icon: FileQuestion, child: true, module: "exam", ai: "quiz" }' in nav
    assert '{ href: "/ai/assistant", label: "AI Assistant", icon: Bot, child: true, ai: "assistant" }' in nav
