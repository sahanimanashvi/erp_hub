# Skolar ERP_SMS — end-to-end data flow

One diagram, four chronological stages, every process box named after a real endpoint and
every store named after a real table. Built by reading the SQLAlchemy models, the FastAPI
routers and the Next.js pages — not the folder names.

Scope: the **ERP_SMS** product (one Next.js web app serving every portal as a path + nine FastAPI services folded into one
process on port 8000 by [server.py](ERP_SMS/backend/server.py)). `Skolar-Ai` is a separate
product over a separate database and is not in this diagram.

---

## Notation

| Shape | Colour | Meaning |
|---|---|---|
| `["…"]` | yellow | **External entity** — a human at a portal, or the public website |
| `("…")` | green | **Process** — a real screen action and the endpoint it calls |
| `[("…")]` | blue | **Data store** — a real table, with the columns that matter |
| `{{"…"}}` | purple | **Computation** — the actual formula, as the code does it |
| `["…"]` red dashed | red | **GAP** — the rule is *not* enforced; the note says what would close it |
| `A -->|"x"| B` solid | | data that moves today |
| `A -.->|"x"| B` dotted | | a **re-read** of a store written in an earlier stage — these are what make it one graph |
| ★ | | the two or three facts everything else hangs off |
| ⚠ | | a fact that silently breaks a downstream flow |

Path params are written `:id` (the code uses `{id}`); everything else is verbatim.

---

## Where each question is answered

| # | Question | Path through the diagram |
|---|---|---|
| **Q1** | How a student gets into the system, and how the fee is calculated | **Entry:** 2.1 → 2.2 → **★2.3** → C1 → D14  *(or the direct route 2.5 → 2.4 → D14)*<br>**Fee:** D14 ⇢ 3.1 → C2 → D18 → 3.3 → C3 → D19 — **⚠ there is no calculation; see GAP G3** |
| **Q2** | How a class is created, up to assigning it to a teacher | 1.3 → 1.5 → 1.6 → 1.7 → 1.8 → 1.9 → **★1.10** → D9 → *(read again in stage 4)* C4<br>The `class_teacher_id` route is **GAP G1** |
| **Q3** | How the transport fee is merged into fee management | 1.13 → D12 → 3.7 → D20 → **⚠ GAP G4** — the chain stops here; nothing joins D20/D12 to D18 |
| **Q4** | How a teacher marks attendance | 4.1 → **C4** *(fed by D9 ⇢ and D6 ⇢ from stage 1)* → 4.2 *(fed by D14 ⇢ from stage 2)* → 4.3 → D21 → 4.4 / 4.5 / 4.6 / 4.7 |
| **Q5** | How the admin manages all the setup | 1.1 → 1.2 → **★1.3** → {1.4, 1.5, 1.6, 1.7, 1.8+1.9, 1.10, 1.11, 1.12, 1.13} — with **GAP G2** on two of the Setup pages |

---

## The diagram

```mermaid
flowchart TB

%% ==========================================================================
%% STAGE 1 — the admin builds the school
%% ==========================================================================
subgraph S1["STAGE 1 — Admin sets up the school · answers Q5, and Q2 (class created → assigned to a teacher)"]
  E1["Super Admin<br/>skolarbot.com/super-admin"]:::ext
  E2["Principal / school admin<br/>skolarbot.com/app"]:::ext

  P11("1.1 Create the tenant school<br/>POST /api/tenancy/schools"):::proc
  P12("1.2 Sign in · 5 tries / 60s / IP<br/>POST /api/auth/login"):::proc
  P13("1.3 ★ Pick the school, get a SCOPED token<br/>POST /api/tenancy/context/switch"):::proc
  P14("1.4 Create the session / academic year<br/>POST /api/erp/academic-years"):::proc
  P15("1.5 Create a class · Academics › Class<br/>POST /api/erp/classes"):::proc
  P16("1.6 Add a section + capacity<br/>POST /api/erp/sections"):::proc
  P17("1.7 Create a subject<br/>POST /api/erp/subjects"):::proc
  P18("1.8 Add Teacher — provision the login<br/>POST /api/tenancy/schools/me/members"):::proc
  P19("1.9 Save the staff record<br/>POST /api/erp/staff"):::proc
  P110("1.10 ★ ASSIGN THE TEACHER TO THE CLASS<br/>one slot per period · Principal › Timetable<br/>POST /api/erp/timetable<br/>POST /api/erp/timetable/generate"):::proc
  P111("1.11 Setup pages persist one JSON doc per key<br/>PUT /api/erp/settings/:key"):::proc
  P112("1.12 Add a catalog fee item<br/>POST /api/payments/fee-items"):::proc
  P113("1.13 Create a bus route + fare<br/>POST /api/erp/transport/routes"):::proc

  D1[("D1 · schools<br/>id, name, slug, plan, status")]:::store
  D2[("D2 · users + refresh_tokens<br/>email, hashed_password, is_superadmin")]:::store
  D3[("D3 · memberships<br/>user_id, school_id, role, status")]:::store
  D4[("D4 · academic_years<br/>name, start_date, end_date, is_current")]:::store
  D5[("D5 · classes<br/>id, name 'Grade 5', level")]:::store
  D6[("D6 · sections<br/>id, class_id, name 'A', capacity,<br/>class_teacher_id ⚠ never written by any UI")]:::store
  D7[("D7 · subjects<br/>name, code")]:::store
  D8[("D8 · staff<br/>employee_no, user_id, designation, profile")]:::store
  D9[("D9 · timetable_slots<br/>★ section_id + subject_id + teacher_id<br/>+ day_of_week + period_no")]:::store
  D10[("D10 · school_settings<br/>key → value JSONB<br/>key='fee_setup_config' holds heads/lateFee/discounts")]:::store
  D11[("D11 · fee_items<br/>name, amount, due_date, is_active")]:::store
  D12[("D12 · transport_routes<br/>name, vehicle_no, stops JSONB, fare")]:::store

  G1["GAP — sections.class_teacher_id<br/>PATCH /api/erp/sections/:id accepts it and the client<br/>method exists, but no screen ever sends it; only<br/>scripts/seed/demo_school.py sets it.<br/>Close it: a class-teacher picker on Academics › Class"]:::gap
  G2["GAP — /setup/classes and /setup/transport are<br/>client-only mocks: useState seeds, zero API calls.<br/>Nothing typed there is saved anywhere.<br/>Real class setup lives at /academics/class (1.5 / 1.6)"]:::gap
end

%% ==========================================================================
%% STAGE 2 — the student record enters
%% ==========================================================================
subgraph S2["STAGE 2 — How a student gets into the system · answers Q1 (first half)"]
  E3["Prospective parent<br/>public marketing site /apply"]:::ext

  P21("2.1 Public admission enquiry · no auth, school by slug<br/>POST /api/erp/admissions/public/enquiry"):::proc
  P22("2.2 Advance the funnel<br/>PATCH /api/erp/admissions/:id"):::proc
  P23("2.3 ★ ADMIT → create the real Student row<br/>POST /api/erp/admissions/:id/enroll"):::proc
  C1{{"section_id = first section (ordered by name) of the<br/>class whose classes.name == admission.class_applied<br/>→ NULL if that class was never created"}}:::calc
  P24("2.4 Direct admission · Start Admission / Add Student<br/>POST /api/erp/students"):::proc
  P25("2.5 Provision the student login (role=student)<br/>POST /api/tenancy/schools/me/members"):::proc
  P26("2.6 Add a guardian<br/>POST /api/erp/students/:id/guardians"):::proc
  P27("2.7 Grant Parent Portal access · sets guardians.user_id<br/>PATCH /api/erp/guardians/:id"):::proc
  P28("2.8 Promote to the next class<br/>PATCH /api/erp/students/:id<br/>POST /api/erp/records/promotion-history"):::proc

  D13[("D13 · admission_applications<br/>application_no, stage, source, class_applied,<br/>fee_status, enrolled_student_id")]:::store
  D14[("D14 · students<br/>★ admission_no, first/last_name, section_id,<br/>user_id, status, profile JSONB")]:::store
  D15[("D15 · guardians<br/>first_name, relation, phone, email, user_id")]:::store
  D16[("D16 · student_guardians<br/>student_id, guardian_id, is_primary")]:::store
  D17[("D17 · module_records<br/>module='promotion-history', data JSONB")]:::store
end

%% ==========================================================================
%% STAGE 3 — the money
%% ==========================================================================
subgraph S3["STAGE 3 — Fees and transport fee · answers Q1 (second half) and Q3"]
  E5["Parent / Student portals<br/>skolarbot.com/parent · /student"]:::ext

  P31("3.1 Issue an invoice · Principal › Billing<br/>POST /api/payments/invoices"):::proc
  C2{{"if fee_item_id is sent → title / amount / due_date are<br/>COPIED from that fee_items row;<br/>otherwise the amount typed in the modal is used verbatim"}}:::calc
  P32("3.2 Counter collection = issue + pay in one click<br/>POST /invoices then POST /invoices/:id/pay"):::proc
  P33("3.3 Record a payment · cash / card / upi / bank<br/>POST /api/payments/invoices/:id/pay"):::proc
  C3{{"amount_paid = amount_paid + amount<br/>status = paid if amount_paid &gt;= amount,<br/>partial if amount_paid &gt; 0, else pending"}}:::calc
  P34("3.4 Online payment · Razorpay<br/>POST /invoices/:id/create-order<br/>POST /invoices/:id/verify<br/>POST /api/payments/webhooks/razorpay"):::proc
  P35("3.5 Fee reminders to student + guardians<br/>POST /api/payments/reminders"):::proc
  P36("3.6 Collection summary · billed, collected, outstanding<br/>GET /api/payments/summary"):::proc
  P37("3.7 Assign a student to a route + stop<br/>POST /api/erp/transport/assignments"):::proc

  D18[("D18 · invoices<br/>★ recipient_user_id, student_id, title,<br/>amount, amount_paid, due_date, status")]:::store
  D19[("D19 · payments<br/>invoice_id, amount, method, reference, paid_by")]:::store
  D20[("D20 · transport_assignments<br/>student_id, route_id, stop_name")]:::store

  G3["GAP ⚠ — THERE IS NO FEE CALCULATION.<br/>D10.fee_setup_config (heads, frequency, discounts,<br/>late fee) is written and read back ONLY by its own<br/>page. No backend code reads it, and D11 fee_items is<br/>optional. Every invoice amount is typed by a human.<br/>Close it: a rule that expands fee heads × class ×<br/>frequency into invoices at 3.1"]:::gap
  G4["GAP ⚠ — TRANSPORT FEE IS NEVER MERGED INTO FEES.<br/>transport_routes.fare is rendered on two screens and<br/>read nowhere else — grep 'fare' hits models, schemas,<br/>the migration and 2 JSX lines only. Nothing joins<br/>transport_assignments → invoices.<br/>Close it: on 3.1, join D20 → D12.fare and add a line"]:::gap
  G5["GAP ⚠ — INVOICES ARE OWNED BY THE PRINCIPAL.<br/>issue_invoice does recipient_user_id or principal.user_id<br/>and no UI ever sends recipient_user_id, so the payer is<br/>the issuing principal. GET /invoices/me is therefore<br/>empty for the parent and /pay + /create-order 403 via<br/>_guard_payable. Only the seed scripts set it correctly.<br/>Close it: resolve the primary guardian's users.id at 3.1"]:::gap

  G6["GAP — the whole /fees/* menu tree<br/>(class-fee-type, class-fee-structure, manage-class-fee,<br/>transport-fee-type, transport-fee-manage) is five<br/>client-only mock pages: hardcoded CLASSES arrays and<br/>in-memory SEED rows, zero API calls"]:::gap
end

%% ==========================================================================
%% STAGE 4 — the daily loop
%% ==========================================================================
subgraph S4["STAGE 4 — Daily operations · answers Q4, and closes the loop on Q2 and Q3"]
  E4["Teacher<br/>skolarbot.com/staff"]:::ext

  P41("4.1 Open Mark Attendance · Teacher › Attendance"):::proc
  C4{{"my sections = sections in MY timetable slots<br/>+ sections where class_teacher_id = my staff.id;<br/>⚠ if that set is EMPTY the picker falls back to<br/>EVERY section in the school"}}:::calc
  P42("4.2 Load the roster<br/>GET /api/erp/students?section_id="):::proc
  P43("4.3 Save the register · upsert on<br/>school_id+person_type+person_id+date<br/>POST /api/erp/attendance/bulk"):::proc
  P44("4.4 Emit attendance.marked onto the bus<br/>best-effort, swallowed on failure → analytics-service"):::proc
  P45("4.5 Principal day summary · present/absent/late %<br/>GET /api/erp/attendance/summary?date="):::proc
  P46("4.6 Student's own history<br/>GET /api/erp/attendance/mine"):::proc
  P47("4.7 Parent sees the child's attendance<br/>GET /api/erp/guardians/me/children/:id/attendance"):::proc
  P48("4.8 Parent's fee view — reads invoices BY student_id<br/>GET /api/erp/guardians/me/children/:id/fees"):::proc

  D21[("D21 · attendance<br/>person_type, person_id, date, status,<br/>section_id, marked_by")]:::store
end

%% ==========================================================================
%% EDGES — stage 1
%% ==========================================================================
E1 -->|"school name + slug"| P11
P11 -->|"tenant row"| D1
D1 -.->|"D1 read: slug resolves the tenant"| P21
E2 -->|"email + password"| P12
P12 -->|"verify hash, store refresh jti"| D2
P12 -->|"identity token"| P13
D3 -.->|"D3 read: is there an ACTIVE membership here?"| P13
P13 -->|"★ scoped JWT carrying sch + role + perms —<br/>every call below is refused without it"| P14
P13 -->|"scoped JWT"| P15
P13 -->|"scoped JWT"| P111
P14 -->|"session row"| D4
E2 -->|"'Grade 5'"| P15
P15 -->|"class row"| D5
P15 -->|"class_id"| P16
E2 -->|"'A', capacity 40"| P16
P16 -->|"section row"| D6
E2 -->|"name + code"| P17
P17 --> D7
E2 -->|"teacher email + role"| P18
P18 -->|"user row + emailed temp password"| D2
P18 -->|"membership role=teacher"| D3
P18 -->|"user_id"| P19
P19 -->|"staff row"| D8
P19 -->|"staff.id"| P110
D6 -.->|"D6 read: section picker"| P110
D7 -.->|"D7 read: subject picker"| P110
D8 -.->|"D8 read: teacher picker"| P110
E2 -->|"section + subject + teacher + day + period"| P110
P110 -->|"★ the ONLY teacher↔class link the UI writes"| D9
D6 -.->|"class_teacher_id stays NULL forever"| G1
E2 -.->|"typed here, saved nowhere"| G2
E2 -->|"general / grading / fee_setup_config / …"| P111
P111 -->|"one JSONB doc per key"| D10
E2 -->|"name + amount + due date"| P112
P112 --> D11
E2 -->|"vehicle, driver, stops, fare"| P113
P113 --> D12

%% ==========================================================================
%% EDGES — stage 2
%% ==========================================================================
E3 -->|"applicant, class_applied, parent, phone"| P21
P21 -->|"stage='enquiry', source='website'"| D13
E2 -->|"enquiry → application → interview → offer"| P22
P22 -->|"stage, doc_status, fee_status"| D13
D13 -.->|"D13 read: the application to admit"| P23
E2 -->|"Admit"| P23
P23 --> C1
D5 -.->|"D5 read again: class matched BY NAME, not by id"| C1
D6 -.->|"D6 read again: its first section"| C1
C1 -->|"section_id (may be NULL)"| P23
P23 -->|"★ new student row + unique admission_no"| D14
P23 -->|"enrolled_student_id + stage='enrolled'"| D13
E2 -->|"full admission form (name, DOB, docs, parents)"| P25
P25 -->|"user row + emailed temp password"| D2
P25 -->|"membership role=student"| D3
P25 -->|"user_id + temp password"| P24
D5 -.->|"D5 read again: class dropdown"| P24
D6 -.->|"D6 read again: section dropdown —<br/>no section ⇒ invisible to every class-scoped module"| P24
P24 -->|"student row, profile JSONB carries the rest"| D14
P24 -.->|"best-effort mirror, stage='enrolled'"| D13
E2 -->|"father / mother / guardian"| P26
P26 -->|"guardian row"| D15
P26 -->|"link row"| D16
E2 -->|"the parent's users.id"| P27
P27 -->|"guardians.user_id"| D15
D14 -.->|"D14 read: who is being promoted"| P28
E2 -->|"target class + section"| P28
P28 -->|"section_id OVERWRITTEN in place"| D14
P28 -->|"from/to section, session, timestamp"| D17

%% ==========================================================================
%% EDGES — stage 3
%% ==========================================================================
E2 -->|"student, fee type, amount, due date"| P31
D14 -.->|"D14 read again: student resolved by<br/>exact admission_no or exact full name"| P31
P31 --> C2
D11 -.->|"D11 read again — ONLY when fee_item_id is sent;<br/>the Billing modal never sends one"| C2
C2 -->|"title, amount, due_date, status='pending'"| D18
E2 -->|"student + amount + mode"| P32
P32 -->|"invoice row"| D18
P32 -->|"then immediately pays it"| P33
E2 -->|"amount + method"| P33
P33 --> C3
C3 -->|"amount_paid + status rolled forward"| D18
P33 -->|"payment row + fee.pay audit event"| D19
E5 -->|"Razorpay checkout, signature-verified"| P34
P34 --> C3
P34 -->|"payment row, idempotent on gateway payment id"| D19
D18 -.->|"D18 read: unpaid invoices"| P35
D16 -.->|"D16 read: fan the reminder out to the guardians"| P35
P35 -->|"🔔 bell notification"| E5
D18 -.->|"D18 read"| P36
D19 -.->|"D19 read"| P36
P36 -->|"billed / collected / outstanding"| E2
E2 -->|"student + route + stop"| P37
D14 -.->|"D14 read again: student picker"| P37
D12 -.->|"D12 read again: route + stop picker"| P37
P37 -->|"one active assignment per student"| D20
D10 -.->|"⚠ fee_setup_config round-trips to its own page and dies there"| G3
G3 -.->|"nothing derives an amount — a human types it"| P31
D20 -.->|"⚠ no join to billing exists"| G4
D12 -.->|"fare is rendered, never charged"| G4
G4 -.->|"no transport line ever reaches an invoice"| D18
P31 -.->|"recipient_user_id omitted ⇒ defaults to principal.user_id"| G5
G5 -.->|"⚠ parent's /invoices/me is empty and /pay returns 403"| E5
E2 -.->|"five mock screens"| G6

%% ==========================================================================
%% EDGES — stage 4
%% ==========================================================================
E4 -->|"same 1.2 → 1.3 sign-in, role=teacher"| P41
D3 -.->|"D3 read again at every portal login — role drives the menu"| P41
D9 -.->|"D9 read again: which sections do I actually teach?"| C4
D6 -.->|"D6 read again: am I the class teacher?<br/>(always NULL — see GAP G1)"| C4
P41 --> C4
C4 -->|"the section dropdown"| P42
D14 -.->|"D14 read again: the roster for that section"| P42
P42 -->|"students, defaulted to present"| P43
E4 -->|"present / late / absent per student + date"| P43
P43 -->|"one row per person per day, idempotent"| D21
P43 -->|"per-student event"| P44
D21 -.->|"D21 read"| P45
P45 -->|"today's %"| E2
D21 -.->|"D21 read, own rows only via students.user_id"| P46
D14 -.->|"D14 read again: resolve the caller to their student row"| P46
P46 --> E5
D21 -.->|"D21 read"| P47
D16 -.->|"D16 read again: does this guardian own this child?"| P47
P47 --> E5
D16 -.->|"D16 read again: ownership check"| P48
D18 -.->|"D18 read again BY student_id — the parent's<br/>only working fee view, because of GAP G5"| P48
P48 -->|"billed / paid / outstanding + invoice list"| E5

%% ==========================================================================
classDef ext fill:#ffec99,stroke:#e8590c,stroke-width:2px,color:#000
classDef proc fill:#b2f2bb,stroke:#2f9e44,stroke-width:2px,color:#000
classDef store fill:#a5d8ff,stroke:#1971c2,stroke-width:2px,color:#000
classDef calc fill:#d0bfff,stroke:#6741d9,stroke-width:2px,color:#000
classDef gap fill:#ffc9c9,stroke:#e03131,stroke-width:2px,stroke-dasharray:5 5,color:#000
```

---

## Q1 — how a student gets in, and how the fee is calculated

**Two doors into `students`, and they meet at D14.**

*Door A — the pipeline.* A prospective parent posts the public form at
[apply/page.tsx:49](ERP_SMS/frontend/website/app/%28site%29/apply/page.tsx#L49) to
[public_enquiry](ERP_SMS/backend/erp-service/app/api/routes/admissions.py#L112). That route is
the only unauthenticated write in the ERP — it takes an RLS-bypassing session
([get_public_db](ERP_SMS/backend/erp-service/app/api/deps.py#L53)) and resolves the school from
the subdomain slug itself. The row lands at `stage='enquiry'`. Staff walk it forward with
[update_admission](ERP_SMS/backend/erp-service/app/api/routes/admissions.py#L288), then
[enroll_admission](ERP_SMS/backend/erp-service/app/api/routes/admissions.py#L320) creates the
real `students` row. ★ Note the class mapping at
[admissions.py:342-349](ERP_SMS/backend/erp-service/app/api/routes/admissions.py#L342-L349): the
applicant's free-text `class_applied` is matched against `classes.name` **by string**, and the
student is dropped into that class's first section by name. No match ⇒ `section_id` is NULL ⇒
the student is invisible to attendance, homework, exams and every other class-scoped module.

*Door B — direct admission.* "Add Student" is a three-line re-export of the Start Admission form
([students/add/page.tsx:3](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/students/add/page.tsx#L3)),
so both buttons run the same mutation at
[admissions/start/page.tsx:186-235](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/admissions/start/page.tsx#L186-L235):
if the student has a valid email it first calls
[provision_member](ERP_SMS/backend/tenancy-service/app/api/routes/schools.py#L201) (creates
`users` + `memberships`, emails a temp password), then posts
[create_student](ERP_SMS/backend/erp-service/app/api/routes/people.py#L228) with that `user_id`
attached — which is what later makes `/students/me` resolve — and finally mirrors the admission
into the pipeline as `stage='enrolled'`.

**The fee: there is no calculation.** This is the single biggest finding. Three separate
fee "structures" exist and none of them feeds an invoice:

1. `/setup/fees` persists heads, frequency, discounts and a late-fee rule into
   `school_settings` under key `fee_setup_config`
   ([setup/fees/page.tsx:86-103](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/setup/fees/page.tsx#L86-L103)).
   Nothing on the backend reads that key.
2. `fee_items` is a real table with a real CRUD API
   ([fees.py:41](ERP_SMS/backend/payment-service/app/api/routes/fees.py#L41)) — and
   [issue_invoice](ERP_SMS/backend/payment-service/app/api/routes/fees.py#L104-L111) *will*
   copy title/amount/due_date from it — but the Billing modal never sends a `fee_item_id`
   ([billing/page.tsx:229](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/billing/page.tsx#L229)).
3. The `/fees/*` menu tree is five mock pages (GAP G6).

So the amount on every invoice is whatever a human typed into the modal. The only real
arithmetic in the money path is
[_apply_payment](ERP_SMS/backend/payment-service/app/api/routes/payments.py#L66) rolling
`amount_paid` forward and re-deriving `status` — the single place invoice status changes, so
counter payments and gateway payments can't diverge.

## Q2 — how a class is created, up to assigning it to a teacher

Create the session, class, section and subject from Academics
([academics/class/page.tsx:30](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/academics/class/page.tsx#L30),
[:59](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/academics/class/page.tsx#L59)) against
[academics.py](ERP_SMS/backend/erp-service/app/api/routes/academics.py). `sections` is the unit
everything downstream hangs off — students, homework, exams, timetable and attendance all carry
`section_id`, not `class_id`.

★ **Teacher assignment happens through the timetable, not through the section.** The schema has
the obvious column — [`sections.class_teacher_id`](ERP_SMS/backend/erp-service/app/models.py#L88)
— and `PATCH /api/erp/sections/:id` accepts it, and the client method exists at
[endpoints.ts:645](ERP_SMS/packages/shared-api/src/endpoints.ts#L645). No screen calls it. A
repo-wide grep for `class_teacher_id` returns only reads in three portals plus writes in
`scripts/seed/demo_school.py`. In practice the teacher↔class
link is written by
[timetable/page.tsx:129](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/timetable/page.tsx#L129), one
`timetable_slots` row per period, or in bulk by
[generate_timetable](ERP_SMS/backend/erp-service/app/api/routes/timetable.py#L97), which picks
grade-appropriate subjects and assigns teachers round-robin while avoiding clashes.

## Q3 — how the transport fee is merged into fee management

It isn't. The transport module itself is real: routes with a `fare` column
([models.py:683-700](ERP_SMS/backend/erp-service/app/models.py#L683-L700)), created at
[transport/page.tsx:102](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/transport/page.tsx#L102), and
per-student assignment at
[assign_student](ERP_SMS/backend/erp-service/app/api/routes/transport.py#L85) (one active
assignment per student — it deletes any prior row first). Parents see their child's route via
[/transport/mine](ERP_SMS/backend/erp-service/app/api/routes/transport.py#L138).

The chain then stops. Grepping `fare` across the entire repo returns exactly six hits: the model,
two schema fields, the migration, and two JSX lines that render it as a label. There is no join
from `transport_assignments` to `invoices`, and `Transport Fee` appears only as a *string* in the
seed data of the mocked fee screens
([setup/fees/page.tsx:50](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/setup/fees/page.tsx#L50),
[manage-class-fee/page.tsx:12](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/fees/manage-class-fee/page.tsx#L12)).
Closing it means, at invoice time, joining `transport_assignments → transport_routes.fare` for
the student and emitting it as a line — which needs multi-line invoices, since `invoices` today
is one flat `amount` per row.

## Q4 — how a teacher marks attendance

[staff/attendance/page.tsx](ERP_SMS/frontend/website/app/%28staff%29/staff/%28app%29/attendance/page.tsx) resolves
the signed-in user to their `staff` row, then builds the section picker at
[lines 37-46](ERP_SMS/frontend/website/app/%28staff%29/staff/%28app%29/attendance/page.tsx#L37-L46) from two
sources — sections in their own timetable, plus sections where they are `class_teacher_id`. ⚠
Because of GAP G1 the second source is always empty, and the whole set falls back to **every
section in the school** when a teacher has no timetable slots yet. Pick a section, load the
roster with `GET /api/erp/students?section_id=`, then
[mark_bulk](ERP_SMS/backend/erp-service/app/api/routes/attendance.py#L47) upserts on
`(school_id, person_type, person_id, date)` — re-saving the same day corrects rather than
duplicates. It then emits `attendance.marked` per student off the request path
([attendance.py:78-81](ERP_SMS/backend/erp-service/app/api/routes/attendance.py#L78-L81)),
swallowed on failure so the bus can never break attendance. The same rows are read back three
ways: principal `/summary`, student `/mine`, parent `/children/:id/attendance`.

## Q5 — how the admin manages all the setup

★ Everything begins with the **context switch**. A login token alone is useless against the ERP:
[get_tenant_db](ERP_SMS/backend/erp-service/app/api/deps.py#L38) rejects any principal without
`school_id`, and [switch_context](ERP_SMS/backend/tenancy-service/app/api/routes/context.py#L24)
is what mints the scoped JWT carrying `sch` + `role` + `perms` after verifying an active
membership. Roles map to permissions in
[rbac.py:114](ERP_SMS/libs/py-common/skolar_common/rbac.py#L114); every ERP route is gated by an
explicit `require(Permission.X)`.

Setup then splits into two persistence shapes, documented at the top of
[setup.py](ERP_SMS/backend/erp-service/app/api/routes/setup.py): singleton config pages write one
JSONB document per key into `school_settings` (`PUT /api/erp/settings/:key`, audited into
`setup_audit_log`), while collection pages get normalized tables (`houses`, and the academic
tables above). Two Setup screens are still mocks —
[setup/classes/page.tsx](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/setup/classes/page.tsx) seeds
`ClassRow[]` into `useState` with a hardcoded `TEACHERS` array and makes zero API calls, as does
[setup/transport/page.tsx](ERP_SMS/frontend/website/app/%28principal%29/app/%28app%29/setup/transport/page.tsx).
The working equivalents are Academics › Class and the Transport module.

---

## Data stores

| ID | Table(s) | Owned by | Key columns | Written at | Read again at |
|---|---|---|---|---|---|
| D1 | `schools` | tenancy | `slug`, `plan`, `status` | 1.1 | 2.1 (public enquiry resolves the tenant by slug) |
| D2 | `users`, `refresh_tokens` | auth | `email`, `hashed_password`, `is_superadmin` | 1.2, 1.8, 2.5 | every login |
| D3 | `memberships` | tenancy | `user_id`, `school_id`, `role`, `status` | 1.8, 2.5 | 1.3 context switch, and every portal login (4.1) |
| D4 | `academic_years` | erp | `name`, `is_current` | 1.4 | — (invoices and admissions carry the year as free text) |
| D5 | `classes` | erp | `name`, `level` | 1.5 | C1 (matched by **name**), 2.4 |
| D6 | `sections` | erp | `class_id`, `name`, `capacity`, `class_teacher_id` | 1.6 | C1, 2.4, 1.10, C4 |
| D7 | `subjects` | erp | `name`, `code` | 1.7 | 1.10 |
| D8 | `staff` | erp | `employee_no`, `user_id`, `designation`, `profile` | 1.9 | 1.10, 4.1 |
| D9 | `timetable_slots` | erp | `section_id`, `subject_id`, `teacher_id`, `day_of_week`, `period_no` | 1.10 | **C4** — the teacher's section scope in stage 4 |
| D10 | `school_settings` | erp | `key`, `value` JSONB | 1.11 | only by the page that wrote it — see GAP G3 |
| D11 | `fee_items` | payment | `name`, `amount`, `due_date`, `is_active` | 1.12 | C2, but only if `fee_item_id` is sent (it never is) |
| D12 | `transport_routes` | erp | `name`, `stops` JSONB, **`fare`** | 1.13 | 3.7 picker; `fare` is never billed — GAP G4 |
| D13 | `admission_applications` | erp | `application_no`, `stage`, `source`, `class_applied`, `enrolled_student_id` | 2.1, 2.2, 2.4 | 2.3 |
| D14 | `students` | erp | `admission_no`, `section_id`, `user_id`, `status`, `profile` | 2.3, 2.4 | 2.8, 3.1, 3.7, 4.2, 4.6 |
| D15 | `guardians` | erp | `relation`, `phone`, `email`, `user_id` | 2.6, 2.7 | parent self-service |
| D16 | `student_guardians` | erp | `student_id`, `guardian_id`, `is_primary` | 2.6 | 3.5, 4.7, 4.8 (the ownership check) |
| D17 | `module_records` | erp | `module`, `data` JSONB | 2.8 | student detail page timeline |
| D18 | `invoices` | payment | `recipient_user_id`, `student_id`, `amount`, `amount_paid`, `status` | 3.1, 3.2 | 3.3, 3.5, 3.6, **4.8** |
| D19 | `payments` | payment | `invoice_id`, `amount`, `method`, `reference` | 3.3, 3.4 | 3.6, student fee page |
| D20 | `transport_assignments` | erp | `student_id`, `route_id`, `stop_name` | 3.7 | `/transport/mine`; **not** billing |
| D21 | `attendance` | erp | `person_type`, `person_id`, `date`, `status`, `section_id` | 4.3 | 4.5, 4.6, 4.7 |

Every store above except `users`/`refresh_tokens`/`memberships` is tenant-scoped by `school_id`
under Postgres RLS.

---

## Validation

`mermaid.parse()` under jsdom → **PARSE OK** (`flowchart-v2`). Rendered end-to-end with
`@mermaid-js/mermaid-cli` → a 291 KB SVG with no error node: 5 `ext`, 36 `proc`, 21 `store`,
4 `calc`, 6 `gap` = 72 nodes, and a separate check confirms all 72 are declared inside a subgraph
and all 72 are connected (no node invented by a typo'd edge, no orphan).
