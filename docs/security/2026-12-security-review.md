# Security and tenant-isolation review — December 2026

Branch `fix/security-scale-review`. This document lists what was found, what
changed, and the evidence for each fix, so an auditor can check every claim
against the code and re-run every test.

**Method.** Code review of every service, then for each finding: a fix, a
regression test that fails on the old code and passes on the new, and, where
the attack could be staged, a live re-run of the attack against a local stack
(Docker Postgres 16, the real backend, seeded demo school). Nothing was tested
against production. Test data created by live checks was removed afterwards.

**Result.** 28 findings fixed: 6 critical, 14 high, 8 medium. The residual
risks that remain, and why, are in [Residual risks](#residual-risks).

---

## 1. How one school is kept from another

| Layer | Mechanism | Where |
|---|---|---|
| Database | Every table holding one school's data has `FORCE ROW LEVEL SECURITY` and a `tenant_isolation` policy `school_id = current_setting('app.current_school_id')`. The app connects as a non-superuser role (`skolar_app`) and sets the school per transaction (`set_config(..., true)`), so it cannot leak to the next pooled connection. | `skolar_common/database.py` `tenant_session` |
| Database | Cross-school work (super admin, schedulers, the event consumer) runs as `skolar_platform`, a `NOLOGIN BYPASSRLS` role entered with `SET LOCAL ROLE` for one transaction. It replaces a session setting (`app.bypass_rls`) that the app role could switch on for itself. | tenancy `0012_rls_platform_role`, `enter_platform_scope` |
| Database | Policies have no `OR`, so `school_id` is an index condition (measured: 2.2 ms → 0.18 ms for one school's attendance on a date, and the gap grows with every school). | 0012, analytics `0005` |
| Identity | A login belongs to the school that issued it (`users.managed_by_school_id`). A school may set a password or change the e-mail of a login only if it issued it and the login is in no other school; never a super admin's. auth-service makes the decision. | auth `0003`, `app/login_owner.py`, `/internal` routes |
| Identity | Any `user_id` a client puts on a staff, student or guardian record must be a member of the caller's school. | erp `app/school_logins.py` `member_login` |
| Tokens | Every request is scoped by the school in a verified JWT; the gateway's own guards verify signatures before trusting claims. | `backend/server.py` |
| Messaging | Notices, e-mail, SMS and push go only to members of the sending school; the analytics consumer files an event only under its student's own school. | `skolar_common/notify.py`, analytics `app/store.py` |

**Tables with a `school_id` and no RLS, reviewed and accepted** (asserted by the live suite):

| Table | Why |
|---|---|
| `cp_schools`, `cp_school_payments`, `cp_ai_usage` | control-plane's platform register; every route that touches them is the super admin's. |
| `device_tokens` | Push registry keyed by login, not school (one handset serves a person at every school they are in, and senders read recipients' tokens). Bounded by the members-only rule in `notify_users`; only the owner can remove a token. |

`memberships` keeps a second policy clause (a login sees its own memberships
at every school) because the school picker needs it; it exposes only the
caller's own rows.

---

## 2. Findings and fixes

Severity: **Critical** — one school, or anyone, can take over accounts, money or
another school's data. **High** — data of other people exposed or changed beyond
the caller's role. **Medium** — narrower exposure, defence in depth, or audit.

### Critical

| # | Finding | Fix | Evidence |
|---|---|---|---|
| C1 | **Account takeover.** "Set password" / Invite on any e-mail added that login to the caller's school and reset its password: another school's principal, a shared parent, or the super admin. | Login ownership (§1). Existing logins join a school without a password change. Invite by raw `user_id` is super-admin-only. | auth `test_login_owner.py` (14), tenancy `test_security_shared_logins.py` (8), erp `test_security_school_logins.py`; live: 14/14 takeover attempts refused, including against another school's principal. |
| C2 | **Payment replay.** `/verify` was not bound to an order, invoice or amount: one valid Razorpay triple could be replayed against any invoice and credited for its whole balance. The webhook took the invoice from the payment's notes. | `payment_orders` binds an order to school, invoice and amount; the payment is fetched from Razorpay and checked against it. | payment `test_gateway_payment_binding.py` (19); live: replay refused. |
| C3 | **Double credit.** No unique key on the gateway reference and no row lock: the same payment could be credited twice; two clicks paid a refund out twice or cleared a cheque twice. | Unique `(school_id, gateway, reference)`; every money step reads its row `FOR UPDATE`. | `test_money_row_locks.py` (5), `test_migration_0009_gateway_orders.py` (3). |
| C4 | **Cross-school file download.** `GET /api/files/{key}` checked only that the caller was signed in; keys carried no school. | Keys are `erp/<school_id>/<kind>/<uuid>`; the route compares the school with the token. Legacy keys are super-admin-only. | erp `test_files_are_school_scoped.py` (12). |
| C5 | **SSRF through a message attachment.** An attachment whose data was a URL was stored as-is and fetched by the server when opened (e.g. internal endpoints). | Attachments must be real file data; storage never fetches a URL as a stored reference. | comm `test_attachment_ssrf.py` (6), py-common `test_storage.py`. |
| C6 | **Stored XSS from the public admission form.** A child's name was rendered unescaped into issued documents, shown in an unsandboxed frame on the portal origin where tokens live. | Values escaped in every document part; documents shown in sandboxed frames (`lib/safe-document.ts`); CSP with `script-src-attr 'none'`; uploads served `nosniff`, SVG sandboxed. | erp `test_xss_documents_escape_every_part.py` (4); browser check: all five portals load with no CSP errors. |

### High

| # | Finding | Fix | Evidence |
|---|---|---|---|
| H1 | The cross-school bypass was a setting the app role could turn on itself (`app.bypass_rls`), so any SQL injection read every school. | Platform role (§1); the setting now opens nothing. | py-common `test_rls_platform_role.py` (8); live: setting on → 0 rows. |
| H2 | **Report rows followed the user, not the school.** A login at two schools read, from School B, a report exported at A (file contents included), listed A's saved reports and schedules, deleted A's schedule, and read A's report log. | analytics `0005_report_rls_school_only`: school-only policies on all four report tables. | `test_report_rls_school_only.py` (3); live before/after: 5 leaks on the old policy, 0 on the new (18/18 checks). |
| H3 | **Reports engine ignored its permission.** `can_access()` checked only for a school, so parents, students and every employee could run, export and schedule any school report (fee defaulters, staff attendance). | `can_access` enforces the mapped permission (`reports.*` → `analytics:view`); an unmapped key fails at start-up. | py-common `test_can_access.py` (15); live: principal allowed, teacher/parent/student 403 on all 5 routes (19/19). |
| H4 | **Assistant persona from the request body.** A parent sending `persona: "principal"` got class rosters, fee defaulters, staff attendance and leave; `"platform"` read the platform's admin log. | The caller's role decides the persona. | ai `test_security_assistant_persona.py` (26). Not live-tested (needs an LLM provider). |
| H5 | Parents and students could list every family's concessions, refunds and dues. | Restricted to the fee office; families see their own. | payment `test_fee_privacy.py` (6); live: 403 for parent and student. |
| H6 | **Sign-in takeovers.** Google/Microsoft sign-in matched accounts by e-mail, so a provider account with someone's address (or an unverified one, or Microsoft's `preferred_username`) signed into their password account or the super admin; OTP wrong guesses were not counted across codes; anyone could self-register; auth cookies were not `Secure` outside development. | Tokens fully verified (issuer, audience, expiry, key, verified e-mail; Microsoft tenant allowlist and `xms_edov`); OAuth only signs into accounts that provider created, never the super admin; OTP lockout across codes, off unless `OTP_ENABLED`; `/register` off unless `ALLOW_SELF_SIGNUP`; `Secure` cookies by default. | auth `test_signin_hardening.py` (42). |
| H7 | Production started on default secrets, published API docs, compared internal tokens in non-constant time; the gateway's guards trusted unverified token claims. | Refuses to start on weak secrets; docs off unless `ENABLE_API_DOCS`; `compare_digest`; guards verify signatures. | `test_production_safety.py` (10), `test_server_guards.py` (9). |
| H8 | SSRF: the site importer followed redirects into the server's network (cloud metadata). | Every hop re-checked, hop limit, robots/sitemap through the same path. | ai `test_web_reader_redirect_ssrf.py` (8). |
| H9 | The website agent (a CLI subprocess acting with the caller's token) was open to any signed-in user. | Principal / super admin only; session tied to its school; per-user cap. | ai `test_site_agent_principal_only.py` (6). |
| H10 | Scheduled reports kept running as their creator after the creator was removed, deactivated or lost the role. | The runner re-checks the creator before minting a token; otherwise the schedule is paused and the reason recorded. | analytics `test_reports_runner.py`. |
| H11 | A staff, student or guardian record could be linked to another school's login (client-supplied `user_id`), which then received this school's notices, and deleting the record purged that login. | `member_login` on create and update; the purge is limited to logins this school issued. | erp `test_security_school_logins.py`. |
| H12 | The deploy-time seed script (run on every deploy) reset demo passwords on real logins and could promote one to platform admin. | Never promotes, never touches another school's login; a production super admin needs `SEED_SUPERADMIN_PASSWORD` (≥ 12 chars). | `tests/scripts/test_seed_login_accounts.py` (9). |
| H13 | Simulated payments were reachable in production. | Need `PAYMENTS_ALLOW_SIMULATED=1` and a non-production environment. | `test_simulated_payment_guard.py`. |
| H14 | The analytics consumer wrote whatever the event bus said into the named school's records (the local broker accepts anonymous publishers): a forged event made a profile and history for another school's child. | Each event's student must belong to its school, and an existing profile to the same school. | analytics `test_security_event_school_pair.py` (6); live: forged event dropped, 0 rows written. |

### Medium

| # | Finding | Fix | Evidence |
|---|---|---|---|
| M1 | Any teacher could delete any class's attendance, one record or a whole day. | Same rule as marking: the class teacher's sections only; a mixed day is refused whole. | erp `test_security_teacher_scope_reads_and_deletes.py`; live: 403 and all 1,151 records intact. |
| M2 | Any teacher could read every family's names, phones and e-mail (`/guardians`, `/students/{id}/guardians`). | Scoped to the teacher's sections, like the student record. | same file; live: teacher sees 242 families, principal 2,244; another class's family 403. |
| M3 | `notify_users` sent to whatever ids it was given: a non-member got the school's e-mail, SMS and push. | Recipients filtered to the school's members; fails closed. | py-common `test_notify_members_only.py` (6). |
| M4 | Any signed-in user could unregister another person's push token. | Only the owner's token is removed. | `test_push_unregister_owner.py` (2). |
| M5 | The super admin entering a school left no record. | `platform.school_entered` on the activity log, naming an impersonator where there is one. | tenancy `test_security_school_entry_logged.py` (3); live: logged for the super admin, not for a principal. |
| M6 | A server's key (`X-Cell-Key`) was sent over plain http to any host. | https required except loopback, private-range addresses and internal service names. | control-plane `test_security_cell_url_https.py` (15). |
| M7 | RLS policies with `OR` defeated index use: one school's query scanned every school's rows. | OR-free policies (§1). | `EXPLAIN` before/after; 0012 test. |
| M8 | Made-up login addresses for parents and students could collide across schools, and a taken one could be reissued, linking a child to an existing login. | Per-school addresses, never reissued. | erp `test_security_school_logins.py`. |

---

## 3. How to re-run the evidence

Unit and regression tests (each service from its own directory, Windows needs UTF-8 mode):

```bash
cd backend/<service> && PYTHONUTF8=1 PYTHONPATH=../../libs/py-common python -m pytest -q
cd libs/py-common && PYTHONUTF8=1 python -m pytest -q
```

Results on this branch: 3,647 passed. Five erp tests fail identically on the
untouched baseline (a pydantic generic-source test and four timezone tests on
Windows) and are unrelated.

Live cross-tenant suite (local stack only; it refuses any non-loopback address):

```bash
bash infra/local.sh up && bash infra/local.sh migrate && bash infra/local.sh seed
bash infra/local.sh backend &
SKOLAR_LIVE_BASE=http://127.0.0.1:8010 \
SKOLAR_LIVE_DB_URL=postgresql://<superuser>:<password>@127.0.0.1:5535/skolar \
python -m pytest tests/security -v
```

It creates a second school, its principal and a login at both schools; tries
14 attacks from School B against School A (records by id, lists, context
switch, password resets, raw-id invites, reports, and direct SQL as the app
role with and without the retired bypass setting); asserts every tenant table
has forced RLS; and removes everything it made. Result: 14/14.

---

## Residual risks

| Risk | Why it remains | Recommended next step |
|---|---|---|
| A SQL injection could still run `SET ROLE skolar_platform`, because the app role is a member. | The bypass is now a role, not a setting, but the same login holds both. | Give platform work its own database login and engine, without membership for the request path. |
| The app role may own the tables (deploy.sh migrates with the app's `DATABASE_URL`); a table owner can disable RLS. | Ownership is a deployment choice. | Migrate with a separate owner role; the app role gets DML only. |
| Super admin has no MFA, no role tiers, no IP allowlist. | Needs a design (planned with `admin.skolarbot.com`). | MFA + allowlist on the admin host; split support / billing / full admin. |
| CSP still allows `'unsafe-inline'` scripts; school website custom pages run their own script on the portal's origin; tokens are in `localStorage`. | Removing inline script needs a nonce pipeline in Next.js; custom pages need their own origin. | Serve school sites from a separate origin; move tokens to `HttpOnly` cookies. |
| Files uploaded before this change have keys without a school and are served only to the super admin (unless `STORAGE_LEGACY_KEYS=allow`). Profile files' keys also lack the school. | No migration script yet. | One-off script to re-key existing objects. |
| The assistant persona fix (H4) is unit-tested only. | No LLM provider in the local stack. | Re-check on staging with a provider configured. |
| Running the service test suites with production environment variables loaded writes audit rows into that database (auth-service's audit writer uses the configured database). | Test isolation gap, found when an earlier run wrote fake sign-in events locally. | Never load production env when running tests; give the audit writer a test double. |
| A cell reachable on a private-network IP may still be called over http. | Common inside a VPC. | Prefer https everywhere; private http is a convenience. |
| A device token can be re-registered by someone who knows it (shared handsets are allowed by design). | FCM tokens are not guessable. | Accept, or bind tokens to a device attestation. |

---

## Deployment notes

| Item | Action |
|---|---|
| Migrations | auth `0003_login_owner`, tenancy `0012_rls_platform_role`, payment `0009_gateway_orders`, analytics `0005_report_rls_school_only`. |
| `0012` needs a superuser once | Or create the role first: `CREATE ROLE skolar_platform NOLOGIN BYPASSRLS; GRANT skolar_platform TO <app login>;`. Without it the migration stops with that SQL. |
| Restart right after migrating | Between `0012` and the restart, old code's bypass setting no longer works (super admin lists and schedulers would see nothing). |
| Payments | `0009` must run before the new code. Open Razorpay orders created before it need manual reconciliation. A gateway payment can still overpay if the office took cash in between (reported, not blocked). The production demo can no longer simulate payments. |
| New settings | `ALLOW_SELF_SIGNUP`, `OTP_ENABLED`, `MICROSOFT_ALLOWED_TENANTS`, `COOKIE_SECURE`, `ENABLE_API_DOCS`, `PAYMENTS_ALLOW_SIMULATED`, `STORAGE_LEGACY_KEYS`, `DB_PLATFORM_ROLE`, `DB_APP_ROLES`, `SEED_SUPERADMIN_PASSWORD`. |
| Secrets | Production refuses to start on default or short secrets. |
| Staging over http | Set `COOKIE_SECURE=0`, or sign-in cookies are dropped. |
| Microsoft sign-in | Requires the `xms_edov` optional claim in the app registration. |
