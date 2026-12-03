"""No service may import its own ``app.*`` package from inside a request handler.

This is a real trap, not a style rule, and it cost two live 500s during
verification: a ``from app.reports import runner`` inside a route, and a ``from
app.api.deps import …`` inside an audit helper. Both looked harmless and both
blew up only when exercised.

The reason is the single-port backend (``backend/server.py``). Every service is
a package literally named ``app``, so they cannot all be resident in
``sys.modules`` at once — the loader purges between services and re-installs
exactly ONE tree afterwards (``_KEEP_RESIDENT``, currently ai-service). A
function-local ``from app.… import …`` therefore runs at REQUEST time against
whatever tree survived, which is almost never the service that wrote the line:

    ImportError: cannot import name 'get_session_factory' from 'app.api.deps'
                 (…/backend/ai-service/app/api/deps.py)

Hoisting the import to module level fixes it, because module bodies run during
loading while that service's own tree is installed.

Lives in tenancy-service only because the suite has to live somewhere; it scans
every service.
"""

from __future__ import annotations

import ast
from pathlib import Path

# …/backend/tenancy-service/tests/this_file.py → parents[2] is backend/
BACKEND = Path(__file__).resolve().parents[2]

# The one service whose module tree is deliberately kept resident, so its own
# lazy imports do resolve. Keep in step with server.py's _KEEP_RESIDENT.
EXEMPT = {"ai-service"}


def _lazy_app_imports(tree: ast.AST) -> list[tuple[int, str]]:
    """Every ``from app.… import …`` / ``import app.…`` nested inside a def."""
    found: list[tuple[int, str]] = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for inner in ast.walk(node):
            if isinstance(inner, ast.ImportFrom):
                mod = inner.module or ""
                if mod == "app" or mod.startswith("app."):
                    found.append((inner.lineno, f"from {mod} import …"))
            elif isinstance(inner, ast.Import):
                for alias in inner.names:
                    if alias.name == "app" or alias.name.startswith("app."):
                        found.append((inner.lineno, f"import {alias.name}"))
    return found


def test_no_service_lazily_imports_its_own_app_package():
    offenders: list[str] = []
    scanned = 0
    # control-plane is loaded into the same process, so the same rule holds.
    for service_dir in sorted([*BACKEND.glob("*-service"), BACKEND / "control-plane"]):
        if service_dir.name in EXEMPT:
            continue
        for path in sorted((service_dir / "app").rglob("*.py")):
            scanned += 1
            try:
                tree = ast.parse(path.read_text())
            except SyntaxError:  # pragma: no cover - a broken file fails elsewhere
                continue
            for lineno, what in _lazy_app_imports(tree):
                offenders.append(f"{path.relative_to(BACKEND)}:{lineno}  {what}")

    assert scanned > 0, "scanned nothing — has the layout moved?"
    assert not offenders, (
        "These imports run at REQUEST time, when `app` resolves to whichever "
        "service the single-port backend kept resident — not this one. Hoist "
        "them to module level:\n  " + "\n  ".join(offenders)
    )
