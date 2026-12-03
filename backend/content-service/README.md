# content-service

The LMS content bank's runtime (design: `LMS-Content/ARCHITECTURE.md`). It runs in
the single :8000 backend process like every other service. Its data lives in a
**database of its own** (`CONTENT_DATABASE_URL`, schema `content`), not the ERP's:
the bank holds no school data, and it is dumped, restored and synced on its own.

## The tutor's flow

```
student doubt ──> Skolar-Ai /tutor/ask
                    │  photo, follow-up, level/mode/assist twist ──> model (as before)
                    ▼
                  POST /api/content/tutor/ask
                    ├─ same wording stored ─────────────> served, no model call
                    ├─ close wording (needs_check) ─────> yes/no model check
                    │      yes ─> served + /items/{id}/confirm (wording kept as a paraphrase)
                    │      no  ─┐
                    └─ miss ────┴─> model answer, grounded on the topic's notes
                                      └─> POST /tutor/answers: kept as a candidate faq,
                                          served to the next student straight away
```

Practice works the same way: `/tutor/practice` hands out a question this student
has not had (exact-checkable types only); when the topic has none left, the model
writes one and `/tutor/questions` keeps it. A chapter's concepts come from its
bank topics. A bank answer costs no tokens and is metered in Skolar-Ai's
`ai_usage` as provider `content-bank`, so usage shows what the bank saves.

**Safety.** A candidate (an answer no reviewer has seen) is served at once, but
one student report (`/items/{id}/flag`, the "Report a mistake" control on the
board and the practice card) takes it off the air until a reviewer publishes or
retires it; a published item needs three. Content is only ever served in the
language it was written in.

## The shared library

The other half of the service, and the one schools see. The bank's taxonomy
(board, class, subject, chapter, topic) **is** the syllabus index, so a school
that is mapped to a board no longer types a chapter list for every class each
year: one bank serves every school. Beside the written `notes` items it serves
`content.resources` — files a platform reviewer uploaded for a chapter (the
NCERT chapter PDF, a board's notes, a syllabus document).

These routes are called by a **browser**, with the signed-in user's own token,
because a student and a teacher are shown different things: a file marked
`audience = teacher` (answer keys, solutions) never reaches a class. The guard
reads the staff way round on purpose — a token straight from `/login` carries no
role until a school context is switched into, so "not a student, so staff" would
have handed that token the answer key.

Uploading is the platform operator's alone (Super Admin → Content Library).
A school's own uploads are not this: they stay in the ERP's `course_materials`,
which is tenant-scoped.

| Route | What |
|---|---|
| `GET /api/content/library/boards` | the boards the bank covers |
| `GET /api/content/library/boards/{board}/classes` | the classes it has chapters for |
| `GET /api/content/library/boards/{board}/classes/{n}/subjects` | the subjects, with chapter counts |
| `GET /api/content/library/syllabus/{offering}` | one subject's chapters and topics |
| `GET /api/content/library/notes?offering=&chapter_id=` | a chapter's written notes and its files |
| `GET /api/content/library/resources/{id}/download` | the bytes, streamed through the API |
| `POST /api/content/library/admin/resources` | upload (multipart; Super Admin) |
| `DELETE /api/content/library/admin/resources/{id}` | retire a file and delete the bytes |

**Files.** `app/storage.py` is the bank's own S3 seam, not `skolar_common.storage`:
every service shares one :8000 process, so `STORAGE_PROVIDER` is global and
turning it to `s3` would move every ERP upload at once — onto URLs that, with
MinIO on 127.0.0.1, no browser could open. The bank stores the **key**, and the
download route streams the bytes, so the bucket is never public. Without
`CONTENT_S3_BUCKET` the upload route answers 503 and everything else still works.

**Connecting a school** (`/api/erp/content-context`, in erp-service): the ERP
answers "who is this and what do they study" from `schools.board` and
`subjects.content_offering`, and the portal then asks the bank. The bank never
learns who asked. An unmapped subject is not an error — it just shows nothing.

## API (internal)

All routes below need `X-Internal-Token: <INTERNAL_SERVICE_TOKEN>`; browsers never call them.

| Route | What |
|---|---|
| `POST /api/content/resolve` | board / class / subject / chapter title → bank chapter code and topics |
| `POST /api/content/tutor/ask` | a doubt → `{hit, kind, chat, card, needs_check, matched}` or a miss with `grounding` |
| `POST /api/content/tutor/answers` | keep a model's answer to a doubt (faq, candidate) |
| `POST /api/content/tutor/practice` | an unseen practice question on a topic, at a difficulty |
| `POST /api/content/tutor/questions` | keep a model-written practice question |
| `POST /api/content/items/{id}/confirm` | a close match was checked and served |
| `POST /api/content/items/{id}/flag` | a reported mistake |
| `POST /api/content/items/{id}/result` | a first-try answer, for the measured difficulty |
| `GET /api/content/status` | item counts per chapter, kind and status |

## Setting it up on a server (once)

1. In `ERP_SMS/backend/.env`:
   `CONTENT_DATABASE_URL=postgresql+asyncpg://<user>:<password>@<host>:<port>/skolar_content`.
   The first migration creates the database when that role may create databases;
   otherwise create it first (`CREATE DATABASE skolar_content OWNER <user>`).
2. In `Skolar-Ai/backend/.env`: `CONTENT_API_TOKEN=<the ERP's INTERNAL_SERVICE_TOKEN>`,
   and `CONTENT_API_URL=http://127.0.0.1:8000` unless `ERP_API_URL` already points
   at the ERP backend.
3. `scripts/deploy.sh` then migrates it, loads `LMS-Content/bundles/` on every deploy
   and restarts both backends. Without these settings nothing changes: the service
   answers 503 and the tutor calls the model as before.

## Locally

```bash
cd ERP_SMS/backend/content-service
(set -a; . ../.env; set +a; ../../.venv/Scripts/alembic upgrade head)      # creates skolar_content
(set -a; . ../.env; set +a; ../../.venv/Scripts/python -m app.index_importer)  # LMS-Content/index: the chapter index
(set -a; . ../.env; set +a; ../../.venv/Scripts/python -m app.importer)     # loads LMS-Content/bundles
../../.venv/Scripts/python -m pytest -q tests
```

Two loaders, because the taxonomy and the content arrive apart. `app.index_importer`
loads a board's published chapter list (`LMS-Content/index/`) into `offerings`,
`books` and `chapters` — the syllabus index a school reads, with nothing written for
those chapters yet; it takes `--dry-run`. `app.importer` loads the chapter bundles,
which bring the topics and the items. Either may run first and both are re-runnable.
`deploy.sh` runs the bundle loader only; the index is loaded by hand when a board
publishes a new one.
