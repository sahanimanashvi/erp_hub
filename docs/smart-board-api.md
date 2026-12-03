# Smart board API (ERP)

The classroom smart board (the Android app in the `smart-board` repo) talks to the
ERP. It used to talk to the Skolar AI backend (`/board/*` on :8088); these routes
keep the same JSON shapes, so only the base URL and sign-in change on the device.

Base: the school's own ERP API, e.g. `https://app.skolarbot.com` (or that school
server's domain). The device never holds an AI provider key.

## Sign-in

1. `POST /api/auth/login` `{email, password}` → `{access_token, refresh_token}`
2. `GET /api/tenancy/memberships/me` → pick the teacher membership
3. `POST /api/tenancy/context/switch` `{school_id, role}` → a school-scoped `access_token`
4. Send `Authorization: Bearer <scoped token>` on every call below.
   Refresh with `POST /api/auth/refresh` `{refresh_token}`, then switch again.

The account must be a teacher (or principal). Every class route is limited to the
teacher's own classes: timetabled sections plus sections they are class teacher of.

## Routes

| Old (Skolar AI) | ERP | Notes |
|---|---|---|
| `GET /board/config` | `GET /api/ai/board/config` | `ai_available`, model, `max_image_bytes` (6 MB) |
| `POST /board/notes` | `POST /api/ai/board/notes` | body `{image}` (data URL or base64, PNG/JPEG/WebP) → `NotesOut` |
| `POST /board/lookup` | `POST /api/ai/board/lookup` | body `{image}` → `LookupOut` |
| `GET /board/classes` | `GET /api/ai/board/classes` | `[{id, name, section, subject, teacherId, studentCount, remoteId}]` |
| `GET /board/classes/{id}/students` | `GET /api/ai/board/classes/{id}/students` | `[{id, rollNumber, fullName, remoteId}]` |
| `GET /board/materials` | `GET /api/ai/board/materials?class_id=` | `[{id, teacherId, classId, title, kind, remoteUrl, sizeBytes, remoteId}]` |
| — | `POST /api/ai/board/notes/save` | `{class_id, subject_id?, title?, notes: NotesOut, share}` → saved into the teacher's My Notes |

`NotesOut`: `{title, summary, topics[], keyPoints[], definitions[{term, meaning}],
formulas[], followUpQuestions[], model}`. `LookupOut`: `{title, kind (TEXT |
EQUATION | DIAGRAM | CHEMISTRY | GEOMETRY | OTHER), explanation, transcription,
relatedTerms[], searchQuery, isUnreadable, model}`. Every field is always present.

`remoteUrl` for a material is `/api/erp/course-materials/{id}/file`, which returns
JSON `{file_name, file_type, file_data}` with the bytes in base64 — decode it on
the device (the old Skolar AI route streamed the file).

## Errors

The body is `{"error": {"code", "message"}}`, and `message` is written for the
teacher: show it as it is.

- `422` / `413`: a bad or oversized image.
- `403`: AI is not in the school's plan, or the account is not a teacher.
- `429`: the school's or the teacher's monthly AI allowance is used up.
- `404`: a class the teacher does not teach.

## Metering

Board calls are recorded as `board.notes` / `board.lookup` against the teacher.
The principal sees them under Smart Board; the platform's super admin sees them
under AI Usage.
