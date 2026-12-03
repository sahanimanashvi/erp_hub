# School ERP: gap checklist

Features a competing school ERP brochure (EduSahaj.AI, 2026) offers that ours did not, checked against our code on
2026-10-13. School level first; the college list follows once this one is done. Tick an item when it is built,
verified and committed, with the commit next to it.

Legend: `[ ]` to do, `[~]` partly there (the gap is noted), `[x]` done.

## 1. Finance and owner view

- [x] Double-entry ledger: chart of accounts, journal entries with debit = credit (4b21e08f, 8537a5ed)
- [x] Receipt, payment, journal and contra vouchers, with reversal (8537a5ed)
- [x] Fee collections, refunds, salary payments and the old Finance records post to the ledger automatically (4b21e08f)
- [x] Trial Balance (8537a5ed)
- [x] Balance Sheet (8537a5ed)
- [x] Income & Expenditure from the ledger; the old Profit & Loss page stays (8537a5ed)
- [x] Day book (every entry of a day, with opening and closing cash and bank) (8537a5ed)
- [x] Bank reconciliation (tick entries cleared against the bank statement) (8537a5ed)
- [x] Tally import: ledgers, opening balances and vouchers from a Tally XML export (a7a16925, 57edb4b9)
- [x] Tally export: masters and vouchers of a period as Tally XML, so the books sync both ways (6f4a6284)
- [x] Per-student and per-class margin: fees collected against a headcount share of expenditure (9cab04fd, c859af9e)
- [x] Owner dashboard: cash flow, collection speed, admission cost against value (9cab04fd, c859af9e)
- [x] Dropout-risk alerts (Early Warning)

## 2. Admissions money flow

- [x] Application form sale (form fee, form number, sold / returned) (589684e1, ae8bf3c6)
- [x] Registration fee collected against the enquiry, with a receipt (589684e1, ae8bf3c6)
- [x] Seat confirmation (hold a seat, confirm it with a payment, seats left per class) (589684e1, ae8bf3c6)
- [x] Payment from a family before the child is a student (589684e1, ae8bf3c6)
- [x] Conversion analytics by source, month, counsellor, campaign, class and contact mode (3cbb9a7f, ee13bfa2)
- [x] Campaigns with a cost, their leads and admissions (3cbb9a7f, ee13bfa2)
- [x] Catchment map (where students and enquiries come from, by pincode or town) (b01d4dc3, 3e43e14a)
- [x] Catchment density heatmap and month-by-month replay (time machine) (8548ee97)
- [x] Fee estimator for parents during an enquiry (4c922a3e, e51b2966)
- [x] Preferred contact mode on an enquiry (589684e1, ee13bfa2)
- [x] Bulk message to prospects: SMS / e-mail through the school's gateway, WhatsApp click-to-chat (c08c3718, 8a4f5761)
- [x] Enquiry pipeline, follow-ups and next action, lead sources

## 3. Payroll compliance

- [x] PF / ESI / professional tax / TDS calculated under Payroll Rules, with ECR and ESI files (6420e875, 98335ed9)
- [x] Pay scales, increments and arrears (3650149f, 40203d75)
- [x] Bank salary export file (6420e875, 98335ed9)
- [x] Staff attendance marked in the portal flows into payroll as loss of pay (6420e875, 98335ed9)
- [~] Biometric device sync (FkWeb): the Biometric Devices and Device Logs pages are only manual record lists;
  nothing receives punches from a device and turns them into staff attendance
- [x] Staff transfers (department, designation, campus) with history (1cb70aeb, c1d96ff9)
- [x] Exit workflow: notice, acceptance, clearance, full and final settlement with gratuity, completion (1cb70aeb, c1d96ff9)

## 4. Fees

- [x] GST on fee invoices: GSTIN, HSN / SAC, tax invoice with CGST / SGST, GST report (8cabad8e, 44063307)
- [x] UPI QR at the cashier desk for the exact amount (8cabad8e, 44063307)
- [x] APAAR: coverage by class, invalid and duplicate IDs, consent, bulk import from the portal's file, the list still to generate; U-DISE counts social category (120b7273)
- [x] Post-dated cheque register (received, banked, cleared with receipt, bounced with charge, returned) (8cabad8e, 44063307)
- [x] Student imprest accounts (deposits with receipts, charges, refunds) (8cabad8e, 44063307)
- [x] Discount for paying the remaining instalments in advance (8cabad8e, 44063307)
- [x] Fee day book by mode, with admission and imprest money and the cash to hand over (8cabad8e, 44063307)
- [x] Group fee analytics: every campus the owner or accountant runs, side by side, with totals and monthly collections (7caed61b)

## 5. Hostel

- [x] Room and bed allocation: rooms with numbered beds; allocate, move and check out (ee636df6, 5c36bbd3)
- [x] Mess and meal planning: weekly menu and each meal's headcount, less those away (ee636df6, 5c36bbd3)
- [x] In / out register and gate pass: approve, out at the gate, back in, overdue and late flagged (ee636df6, 5c36bbd3)
- [x] Hostel leave register: home leave with the escort's name and phone (ee636df6, 5c36bbd3)
- [x] Hostel complaints with priority and a required resolution (ee636df6, 5c36bbd3)
- [x] Hostel fees billed through the main fee system: monthly invoices, pro-rated by days in residence (ee636df6, 5c36bbd3)

## 6. Students, exams, transport

- [x] Student document storage: files per student with type, verification, expiry, and a register of who is missing what (1fed8f42, fe52d1df)
- [x] Student portfolio: history, attendance, exams with rank, achievements, activities, ratings; printable, and for parents (1fed8f42, fe52d1df)
- [x] Subject-wise attendance: a period register from the timetable, reports by subject, parents see it (d56caa15, 45cfa487)
- [x] Fee-due check when promoting: dues shown, and students who owe can be held back (1fed8f42, fe52d1df)
- [x] Upload marks from Excel: template, checked before saving, AB for absent (981b853e, 32d75de9)
- [x] Merit list: class-wide across sections, section rank, subject toppers (981b853e, 32d75de9)
- [x] Subject and class performance analytics: spread, subjects, sections, top five, who needs help (981b853e, 32d75de9)
- [x] Awards tied to results: top places, subject toppers and distinctions recorded as achievements (981b853e, 32d75de9)
- [x] Driver app / driver logins: a route's driver runs trips from the Staff Portal (e5d9b761, 69035bf1)
- [x] "Bus is near" alerts to parents, once per stop per trip (e5d9b761, 69035bf1)
- [x] Live GPS: the driver's phone feeds the existing live map on Bus & Student Tracking and the parents' Bus Tracker (e5d9b761, 69035bf1)

## 7. Other

- [x] Capex / budget planning: yearly budget per ledger head with approval and budget vs actual; capex plan from proposal to completion (fc3545dc, cde3df71)

## Not software

- Study abroad loans (a lending partnership)

## College level

Checked against the code on 2026-10-14. The ERP is school-first: there is no college mode and no tables for
programme, department, semester, credit, backlog, OBE, placement, alumni, grievance, AISHE or NAAC. A first
version can lean on what exists (class with class_type "Semester" as programme, stream as branch, year detail
as year / semester, subject-wise period attendance), but SGPA / CGPA, backlogs and transcripts need new tables.

### Structure
- [x] College mode: Super Admin picks School or College; the portal shows that ERP (02397208, fd8f1e31)
- [x] Academic departments with a head (HOD) (0ac00523, fd8f1e31)
- [x] Programmes (level, degree, duration, semesters, intake) and branches (0ac00523, fd8f1e31)
- [x] Batches with their semester calendar (odd / even, dates), moving to the next semester, students and university registration numbers (0ac00523, fd8f1e31)
- [x] Teachers assigned to each course and batch; in the staff portal they take class attendance and enter marks for those courses only (5d12e152)

### Attendance
- [x] Course attendance with the minimum-attendance rule: classes per course with hours, totalled per semester; a stored rule (minimum %, condonable floor), condonation with a reason, detention, and the exam block (DT result); students and parents see their standing (04e82f91)

### Exams and results
- [x] Assessment components and internal marks: each course has internal and external components with marks and weightage that must add up to its internal / external maximum; a marks grid per course, AB for absent (6643bc39, 59b4145e)
- [x] Examiner assignment: paper setters, moderators, internal and external examiners and evaluators per course and exam session; staff accept their duties in the staff portal (76f53b9c)
- [x] Course registration and electives: core courses registered for a whole batch in one step, electives chosen one per group, a choice changed until marks exist (6643bc39, 59b4145e)
- [x] Credits per course (L-T-P), grades on the UGC 10-point scale, SGPA and CGPA, processed then published (6643bc39, 59b4145e)
- [x] Backlogs, ATKT and supplementary exams: backlogs listed and re-attempted, CGPA on the latest attempt (6643bc39, 59b4145e); an ATKT limit with detention and reinstatement, and supplementary sittings that register every student with the course outstanding, internal marks carried over (54ef47dc)
- [x] Grade card and transcript: a printable grade card with every semester's courses, credits, SGPA and CGPA — in the principal portal (59b4145e) and, once published, on Semester Results in the student and parent portals, who are notified on publishing (080e85e7)

### Fees
- [x] Semester fees: fee heads priced per semester of a programme, with a batch's own price where it differs; a batch billed per semester (one invoice per student, concessions applied, never twice), and dues by semester (542a8041)

### Compliance and quality
- [x] AISHE return: readiness by block and every figure the ERP can work out (enrolment by programme, year, gender, category, minority; foreign students; final-year results; staff; infrastructure; fees), with the institution's AISHE identification (97c0ded3). Disability (PwD) is not captured on the student record
- [x] NAAC / IQAC: the seven criteria's metrics for an academic year, worked out from the ERP where it holds the data and entered with evidence where not; IQAC meetings log; export (248b9aae)
- [x] Outcome-based education: programme outcomes (PO, PSO), course outcomes with Bloom levels, the CO-PO matrix, assessments mapped to COs, and CO and PO attainment from the marks (976fa670)

### Student services
- [x] Placement cell: companies, drives with eligibility (CGPA, backlogs, programmes), student applications and offers, and the placement report per batch (2e0c2dfe)
- [x] Alumni: every graduate, what they do now and how to reach them; graduates update their own record and consent to contact; messages and export (71e80ea1)
- [x] Grievance redressal: students lodge grievances by category; the committee acknowledges, assigns, answers and settles them within the days allowed, with appeal, overdue flags and a report (4f14872e)
