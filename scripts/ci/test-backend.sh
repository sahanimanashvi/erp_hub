#!/usr/bin/env bash
# Every backend unit suite, one at a time (each service has its own `app`
# package, so they cannot share one pytest run). They use in-memory fakes: no
# Postgres, Redis or broker needed. Used by CI (.github/workflows/ci.yml) and by
# hand from the repository root, with the backend's packages installed:
#
#   pip install -r deploy/backend/requirements.txt -c deploy/backend/constraints.txt \
#       -r scripts/ci/requirements-test.txt
#   bash scripts/ci/test-backend.sh            # all suites
#   bash scripts/ci/test-backend.sh auth-service erp-service
#
# tests/portals and tests/security are live tests against a running stack and
# are not run here.
#
# Exit status: 0 when every suite passed, 1 when any failed (they are listed
# at the end). A suite with no tests collected counts as passed.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export PYTHONPATH="$ROOT/libs/py-common${PYTHONPATH:+:$PYTHONPATH}"
# As the production image runs (deploy/backend.Dockerfile): files read as UTF-8
# whatever the machine's locale.
export PYTHONDONTWRITEBYTECODE=1 PYTHONUTF8=1

suites=()
if [ $# -gt 0 ]; then
  for s in "$@"; do suites+=("backend/$s"); done
else
  for d in "$ROOT"/backend/*/; do [ -f "$d/pytest.ini" ] && suites+=("backend/$(basename "$d")"); done
  suites+=("libs/py-common")
fi

failed=()
for s in "${suites[@]}"; do
  echo "::group::$s"
  (cd "$ROOT/$s" && python -m pytest -q -p no:cacheprovider)
  rc=$?
  echo "::endgroup::"
  # 5 = no tests collected: not a failure.
  if [ $rc -ne 0 ] && [ $rc -ne 5 ]; then failed+=("$s"); echo "✗ $s (exit $rc)"; else echo "✓ $s"; fi
done

# The seed scripts' own test (it imports scripts/seed directly).
echo "::group::tests/scripts"
(cd "$ROOT" && python -m pytest -q -p no:cacheprovider tests/scripts) || failed+=("tests/scripts")
echo "::endgroup::"

if [ ${#failed[@]} -gt 0 ]; then
  echo "failed: ${failed[*]}"
  exit 1
fi
echo "all backend suites passed"
