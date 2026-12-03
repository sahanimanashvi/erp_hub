#!/usr/bin/env python3
"""Is the sidebar's "Soon" badge telling the truth?

The badge says "this page is not connected yet". It had drifted to the point of
being wrong two times in three: 93 hrefs carried it while only 31 were unbuilt,
so sixty-one working pages — every certificate page, /students/add, /notices,
/events and fifty more — were quietly telling people not to bother.

A page counts as BUILT when its component tree makes an API call. It counts as a
SHELL when it makes none: a filter bar over hard-coded options and a button that
fetches nothing. The shell is the more misleading of the two, because it looks
finished right up until you press the button.

    python3 portals/principal/tool/audit_soon.py            # report (from frontend/website)
    python3 portals/principal/tool/audit_soon.py --paths    # also list the endpoints behind each

Run it after building one of the shells, and move the href out of SOON in
components/shell/Sidebar.tsx.
"""
import collections
import pathlib
import re
import sys

# portals/principal; its pages are the website app's app/(principal)/app.
HERE = pathlib.Path(__file__).resolve().parent.parent
APP = HERE.parent.parent / "app" / "(principal)" / "app" / "(app)"
SIDEBAR = HERE / "components" / "shell" / "Sidebar.tsx"

IMPORT = re.compile(r'from "@principal/((?:components|lib)/[A-Za-z0-9_/.-]+)"')
REEXPORT = re.compile(r'export \{ default \} from "([^"]+)"')
CALL = re.compile(r"\bapi\.([a-zA-Z][A-Za-z0-9]*)\(")


def badged():
    m = re.search(r"const SOON = new Set\(\[(.*?)\]\)", SIDEBAR.read_text(), re.S)
    return re.findall(r'"([^"]+)"', m.group(1)) if m else []


def calls(path, seen=None, depth=0):
    """API calls a page makes, following its local imports and re-exports."""
    seen = seen if seen is not None else set()
    p = pathlib.Path(path)
    if not p.exists() or str(p) in seen or depth > 2:
        return set()
    seen.add(str(p))
    src = p.read_text()
    found = set(CALL.findall(src))
    for rel in REEXPORT.findall(src):
        found |= calls((p.parent / rel).with_suffix(".tsx"), seen, depth + 1)
    for imp in IMPORT.findall(src):
        for cand in (HERE / (imp + ".tsx"), HERE / (imp + ".ts"), HERE / imp / "index.tsx"):
            if cand.exists():
                found |= calls(cand, seen, depth + 1)
                break
    return found


def main(argv):
    wired, shells, missing = {}, [], []
    for href in badged():
        page = APP / href.lstrip("/") / "page.tsx"
        if not page.exists():
            missing.append(href)
            continue
        c = sorted(calls(page))
        (wired.setdefault(href, c) if c else shells.append(href))

    print(f"badged Soon      : {len(badged())}")
    print(f"  still a shell  : {len(shells)}")
    print(f"  no page at all : {len(missing)}")
    print(f"  WIRED ALREADY  : {len(wired)}   <- these should not be badged")

    if wired:
        print("\nBadge is wrong on:")
        for href, c in sorted(wired.items()):
            extra = f"   {', '.join(c[:4])}" if "--paths" in argv else ""
            print(f"   {href}{extra}")

    print("\nStill to build:")
    by = collections.defaultdict(list)
    for h in shells:
        by[h.strip('/').split('/')[0]].append(h)
    for area in sorted(by, key=lambda a: -len(by[a])):
        print(f"   /{area} ({len(by[area])}): {', '.join(by[area])}")
    if missing:
        print(f"\nBadged but no page file: {', '.join(missing)}")
    return 1 if wired else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
