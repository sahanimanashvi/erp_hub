# ERP portal tests

Live tests for the four portals a person signs in to — Principal, Staff,
Student and Parent. They complement the per-service suites under
`backend/*/tests`, which prove a service's logic against fakes; these prove the
product on top of it still works.

```sh
cd ERP_SMS
.venv-local/bin/python -m pytest tests/portals -v
```

Nothing is mocked, so nothing that is not running is failed — it is **skipped**.
A red run should mean the product is broken, not that pm2 is stopped.

## The three files

| file | what it answers | needs |
|---|---|---|
| `test_portal_pages.py` | does every page each portal claims to have get served, and does a made-up URL still 404? | the portals |
| `test_portal_api.py` | can each role read what its pages need, and *not* read what belongs to someone else? | the backend |
| `test_portal_auth.py` | one sign-in — the hub lands you on a dashboard, and no portal offers a login of its own | portals, website, headless Chrome |

Routes in `test_portal_pages.py` are **discovered from disk**, not listed: every
directory under the portal's `frontend/website/app/(<group>)/<path>/(app)`
holding a `page.tsx` (e.g. `app/(principal)/app/(app)`). A new page is covered the day
it is added. The first version of this file used a hand-written list and six of
its principal "routes" were section folders with no index page — `/fees` 404s
correctly, and the nav points at `/fees/class-fee-structure`.

## Pointing it somewhere else

```sh
SKOLAR_API=http://103.127.28.228:8000 \
SKOLAR_PRINCIPAL_URL=https://skolarbot.com/app \
  .venv-local/bin/python -m pytest tests/portals
```

`SKOLAR_API`, `SKOLAR_WEBSITE_URL`, `SKOLAR_{PRINCIPAL,TEACHER,STUDENT,PARENT}_URL`,
`SKOLAR_DEMO_PASSWORD`, `SKOLAR_TEST_TIMEOUT`, `CHROME_BIN`. Every portal is a
path of the one website, so the portal URLs default to
`http://localhost:3000/<student|staff|parent|app>`.

## Two things that will bite you

**Sign-in is rate limited to five attempts per window.** The token fixture is
session-scoped and logs in once per role for the entire run. If you see the
whole suite skip with "rate limit hit", something else has been signing in —
wait for the window rather than doubting the password.

**The principal portal runs on `next dev` and compiles each route on first
request.** A full `test_portal_pages.py` sweep is ~20 minutes and pegs the
machine hard enough to distort its own results. Two defences, both added after
being caught out:

* the reachability probe is cached per portal and generous — a short one timed
  out against the other three portals mid-sweep and reported 72 healthy pages
  as "not running";
* page requests get 90s (`SKOLAR_PAGE_TIMEOUT`) and three tries with backoff.
  A first sweep called 23 principal pages missing; every one returned 200 when
  asked again on a quiet machine;
* and when a page still never answers, the suite asks the portal for a route
  that is certainly compiled by now. If *that* answers too, the server is fine
  and the page under test **fails** as a route that hangs. If it does not, the
  machine is saturated and the case is **skipped** — because a sweep that times
  out under its own load has proved nothing either way, and reporting it as a
  missing page is worse than reporting nothing.

Point it at `next start` builds if you want it quick.

## What these deliberately do not assert

Row counts. Which rows come back depends on which database is behind the API —
the local one at `127.0.0.1:5433` is seeded thinly, and the student demo login
there is linked to no student record, so `/api/erp/certificates/mine` 403s and
every student screen is empty. That is data, not code: the same account against
the remote backend returns 5 certificates and 26 attendance rows. A suite that
demanded data would fail on a fresh checkout for reasons no one could act on.

The one exception is `test_a_student_sees_only_their_own_invoices`, which
compares two counts rather than asserting one — because a status code cannot
tell a scoped list from a leaked one. It skips when there is nothing to compare.
