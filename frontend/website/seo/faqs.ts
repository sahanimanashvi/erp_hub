/**
 * Per-feature FAQ content for Skolar Bot feature pages.
 *
 * These strings are rendered VISIBLY on the page by <FaqSection />, and the same
 * array is fed to the FAQPage JSON-LD. Never emit schema for a Q&A that is not
 * visible on the page — that is a structured-data violation.
 *
 * Answers are written to (a) carry long-tail keywords Indian school buyers
 * actually search, and (b) be quotable verbatim by AI answer engines.
 *
 * TODO markers flag answers that need a real number/fact from your side before
 * they go live. Do not ship a TODO — `visibleFaqs()` below drops them, so the
 * page and the schema only ever carry finished answers. Replace the TODO text
 * with the fact and the question appears on the next build.
 */

export type Faq = { q: string; a: string };

export const featureFaqs: Record<string, Faq[]> = {
  'erp-and-sms': [
    {
      q: 'What is school ERP software and how is it different from an LMS?',
      a: 'A school ERP (Enterprise Resource Planning) system runs the administrative side of a school — admissions, attendance, fees, timetable, staff records, transport and reporting — from one database. An LMS (Learning Management System) runs the teaching side: courses, assignments, exams and grades. Skolar Bot includes both, sharing one student and staff record, so a student admitted in the ERP appears in their classes automatically with no second data entry.',
    },
    {
      q: 'Which boards does Skolar Bot support — CBSE, ICSE or state boards?',
      a: 'Skolar Bot is board-agnostic. Grading scales, report card formats, subject structures, term patterns and promotion rules are configurable per school, so CBSE, ICSE, IB and state board schools each run their own scheme. Schools running more than one board or medium on the same campus can configure them separately within one installation.',
    },
    {
      q: 'How long does it take to migrate our existing student data?',
      a: 'Student, staff and fee data is imported from Excel or CSV using mapped templates, so most schools move historical records in a single onboarding cycle rather than re-entering them. Typical go-live timelines depend on how clean the source data is and how many past academic years you want carried over. TODO: replace with your actual average onboarding timeline, e.g. "most schools go live in 2–4 weeks".',
    },
    {
      q: 'Can parents, teachers, students and the principal all use the same system?',
      a: 'Yes. Skolar Bot uses one login per person with role-based access, so a parent sees only their own child\'s attendance, fees and results; a teacher sees their assigned classes; and the principal sees school-wide dashboards. Nobody sees data outside their role, and access rights are managed centrally by the school admin.',
    },
    {
      q: 'Is our school data secure and where is it hosted?',
      a: 'Skolar Bot is cloud-hosted with role-based access control on every portal, so records are reachable from any device while remaining restricted by role. Data belongs to the school and can be exported at any time. TODO: add your hosting region, backup frequency and any certifications (e.g. ISO 27001, data residency in India) — buyers ask this in every procurement.',
    },
  ],

  lms: [
    {
      q: 'What does the Skolar Bot LMS include?',
      a: 'The LMS includes a course and lesson builder, assignment set/submit/grade workflow, integrated exams and quizzes, a subject-wise gradebook, and a student and parent progress view. It runs against the same class roster the ERP already holds, so teachers never rebuild their class lists.',
    },
    {
      q: 'Do marks from the LMS gradebook flow into report cards automatically?',
      a: 'Yes. Marks recorded in the subject-wise gradebook feed directly into report cards and result analysis with no separate export or re-entry. That removes the spreadsheet step most schools run between assessment and reporting, and it means parents see progress the moment a teacher saves it.',
    },
    {
      q: 'Can teachers upload their own lesson material and worksheets?',
      a: 'Yes. Teachers publish lessons, resources and assignments per class and subject through the course builder, so everything for a course sits in one place instead of being scattered across WhatsApp groups and shared drives. Students see clear deadlines, submit online, and receive feedback in the same thread.',
    },
    {
      q: 'Does the LMS work for online, offline and blended classes?',
      a: 'It is built for all three. Classroom teachers use it to set and grade work against the physical timetable; fully online batches use it alongside the e-learning virtual classroom module; and blended schools mix the two without maintaining separate systems or duplicate rosters.',
    },
    {
      q: 'Can parents see what has been assigned and whether it was submitted?',
      a: 'Yes. The parent progress view shows assigned work, deadlines, submission status and grades for their own child only. This is usually the single biggest driver of parent satisfaction after fees, because it replaces the daily "did you finish your homework" conversation with a shared record.',
    },
  ],

  'ai-tutor': [
    {
      q: 'What is an AI tutor and how does it help students?',
      a: 'An AI tutor is an always-available assistant that answers a student\'s subject doubts in plain language, at their own pace, outside class hours. Skolar Bot\'s AI Tutor offers 24/7 doubt solving with voice and OCR input, so a student can type a question, speak it, or photograph a problem from their textbook and get a worked explanation. It is built around the student — closer to home tuition than to school software.',
    },
    {
      q: 'Our ERP plan already includes AI. Why is AI Tutor priced separately?',
      a: 'They serve different people. The AI included in the ERP plan is for your teachers — AI-assisted teaching through the LMS (and on Smart Board, where that add-on is enabled), AI checking of assignments teachers set, and automatic timetable generation. AI Tutor is for your students: a personal tutor each child can use around the clock. One reduces staff workload; the other is a learning product per student, which is why it is billed and recovered separately.',
    },
    {
      q: 'Does the AI Tutor answer from our own syllabus or from the open internet?',
      a: 'It uses RAG (retrieval-augmented generation) over your syllabus, so answers are grounded in the material your school actually teaches rather than generic web content. That keeps explanations aligned to your board, your textbooks and the method your teachers use, which is the main reason schools reject general-purpose chatbots.',
    },
    {
      q: 'Can students use the AI Tutor to cheat on homework?',
      a: 'The tutor is built to explain method rather than hand over answers, and teachers retain full visibility of assignment submissions through the LMS. Schools can also scope which subjects and which time windows the tutor is available in. TODO: confirm exactly which teacher-side controls and usage logs you expose — this question comes up in every demo.',
    },
    {
      q: 'Which languages does the AI Tutor support?',
      a: 'TODO: list the supported languages here. For Indian schools this is a high-intent question — English plus Hindi and regional-medium support is a genuine differentiator, and the answer should name the languages explicitly rather than saying "multilingual".',
    },
    {
      q: 'Is the AI Tutor safe for younger students?',
      a: 'Access runs through the same role-based school login as the rest of the platform, so only enrolled students can use it and usage sits inside the school\'s account rather than on a public consumer app. TODO: add your content-filtering and age-appropriateness controls — this is the first question a primary-school principal asks.',
    },
  ],

  'smart-board': [
    {
      q: 'What does the Smart Board module do?',
      a: 'Smart Board turns classroom display time into interactive lessons: teachers run AI-authored lesson content, generate quizzes on the spot, and annotate material live. Because it shares the platform\'s class and subject records, a lesson delivered on the board can be published to the LMS for students to revisit afterwards.',
    },
    {
      q: 'Is Smart Board included in the standard package?',
      a: 'Smart Board is an optional module rather than part of the core school ERP. Schools enable it on request and it is billed separately from the per-student plan. Tell us about the displays already installed in your classrooms when you ask for it, and we will confirm what your setup needs before you commit to anything.',
    },
    {
      q: 'Can teachers generate quizzes from lesson content automatically?',
      a: 'Yes. Quiz generation is built into the module, so a teacher can turn the lesson currently on screen into a quick formative check without preparing questions in advance. Responses can be recorded against the class roster rather than collected on paper.',
    },
    {
      q: 'Does Smart Board work without a reliable internet connection?',
      a: 'TODO: this matters enormously for tier-2 and tier-3 school buyers in India. State honestly whether lessons can be pre-downloaded and run offline, and what degrades when the connection drops. A candid answer here wins more trust than a vague one.',
    },
  ],

  'home-tutor': [
    {
      q: 'What is the Home Tutor marketplace?',
      a: 'Home Tutor is a vetted marketplace connecting families with expert tutors for one-to-one support outside school hours. It sits alongside the school platform so a parent already using Skolar Bot for attendance and fees can arrange additional tuition without moving to a separate app.',
    },
    {
      q: 'How are tutors vetted before they are listed?',
      a: 'TODO: describe your actual vetting process — qualification checks, subject tests, background verification, trial class, rating thresholds. Parents choosing a tutor who will enter their home treat this as the deciding question, and a vague answer loses the booking.',
    },
    {
      q: 'Are sessions online, at home, or both?',
      a: 'TODO: confirm the delivery modes you support and the cities or regions where in-person tutoring is available. If coverage is limited to specific cities today, say so — it sets correct expectations and this page will then rank for those city names.',
    },
    {
      q: 'How much does home tuition through Skolar Bot cost?',
      a: 'TODO: give a real range or a clear "tutors set their own rates, typically ₹X–₹Y per hour depending on subject and class". Pricing is the highest-volume query on any tutoring page; leaving it unanswered sends the visitor straight back to search results.',
    },
    {
      q: 'Can our school recommend Home Tutor to parents as an official option?',
      a: 'Yes. Schools can surface the marketplace to their own parent community as a supported extension of the platform, so families get vetted help rather than sourcing tutors informally. The school does not take on the scheduling or payment overhead.',
    },
  ],

  'online-admission': [
    {
      q: 'How does online admission work for parents?',
      a: 'Parents complete the admission form online, upload required documents, pay the application fee and track their application status without visiting the school. Each submission lands directly in the school\'s admission pipeline as a record, not an email attachment, so no one re-types data from a paper form.',
    },
    {
      q: 'Does an admitted student automatically become a student record?',
      a: 'Yes. On confirmation the applicant converts into a full student record with their class, section, fee plan and parent contacts already attached. Attendance, fees, LMS access and the parent portal all switch on from that same record, which is the main advantage over running admissions in a standalone form tool.',
    },
    {
      q: 'Can we collect admission and registration fees online?',
      a: 'Yes, through the integrated online payment gateway module. Application fees are reconciled against the applicant record automatically, so the admissions team sees who has paid without matching bank statements to names by hand.',
    },
    {
      q: 'Can we run different admission forms for different classes or boards?',
      a: 'Yes. Forms, required documents, eligibility rules and fee amounts are configurable per class, stream or board, so a pre-primary application and a Class XI science application collect different information through the same system.',
    },
    {
      q: 'Does it handle RTE and management quota admissions separately?',
      a: 'TODO: confirm how you handle RTE (Right to Education) quota tracking and separate admission categories. Indian school administrators search for this specifically, and no competitor page answers it well — it is an easy ranking win if you can answer it concretely.',
    },
  ],

  'fees-and-fine-management': [
    {
      q: 'How does Skolar Bot handle school fee collection?',
      a: 'Fee structures are defined per class, category or individual student, with instalments, due dates and applicable fines. Parents see what is due and pay online; the system issues receipts and updates the ledger instantly, so the accounts office is never reconciling a cash register against a spreadsheet at month end.',
    },
    {
      q: 'Can we apply concessions, scholarships and sibling discounts?',
      a: 'Yes. Concessions, scholarships, staff-ward discounts and sibling rebates are applied at the student level on top of the standard fee structure, and they carry through to the invoice, receipt and outstanding report automatically rather than being adjusted manually each term.',
    },
    {
      q: 'How are late fees and fines calculated?',
      a: 'Fines are rule-based — set the grace period, the amount or percentage, and whether it compounds per day, week or month — and they apply automatically once a due date passes. This removes the discretionary arguments that come with manually added late fees.',
    },
    {
      q: 'Can we send automatic fee reminders to parents?',
      a: 'Yes, through the alert management module. Reminders go out before and after the due date to parents with outstanding amounts, so the accounts team is not making individual phone calls. Schools typically see collection cycles shorten once reminders are automated.',
    },
    {
      q: 'What fee reports can the accounts team pull?',
      a: 'Day-book collections, class-wise and category-wise outstanding, defaulter lists, concession registers and date-range collection summaries are available on demand, with export for the auditor. Because receipts are generated in the same system, the reports reconcile without a separate tally step.',
    },
  ],

  'online-payment-gateway': [
    {
      q: 'Which payment methods can parents use to pay school fees?',
      a: 'TODO: list exactly what you support — UPI, net banking, debit and credit cards, wallets, NEFT. In India, UPI support is the first thing a parent looks for, so name it explicitly rather than saying "all major payment methods".',
    },
    {
      q: 'Which payment gateway does Skolar Bot integrate with?',
      a: 'TODO: name the gateways you integrate with (Razorpay, PayU, Cashfree, CCAvenue, etc.) and whether a school can bring its own merchant account. Procurement teams check this against their existing banking relationship before shortlisting.',
    },
    {
      q: 'Who pays the payment gateway transaction charges?',
      a: 'TODO: state whether charges are absorbed by the school, passed to the parent as a convenience fee, or configurable. This is a direct cost question that decides deals, and a clear answer here prevents a surprise late in the sales cycle.',
    },
    {
      q: 'Is the payment reconciled against the student ledger automatically?',
      a: 'Yes. A successful payment updates that student\'s fee ledger and issues a receipt immediately, so the accounts office does not match gateway settlement reports to student names by hand. Failed and pending transactions are visible as such rather than silently missing.',
    },
    {
      q: 'What happens if a payment fails but money is debited?',
      a: 'TODO: describe your refund and reconciliation handling for failed-but-debited transactions. Every school has had this call from an angry parent, so a concrete answer — auto-reversal window, support escalation path — is genuinely reassuring.',
    },
  ],

  'attendance-management': [
    {
      q: 'How is student attendance marked in Skolar Bot?',
      a: 'Teachers mark attendance against the class roster from any device in a few taps, or it is captured automatically through biometric or RFID integration where installed. Because attendance writes to the same student record as fees and results, absence patterns show up in reports without a separate register.',
    },
    {
      q: 'Are parents notified when a student is absent?',
      a: 'Yes. Absence alerts go to the parent through the alert management module on the day, rather than surfacing weeks later on a report card. For schools this is often the clearest safety benefit of moving off paper registers.',
    },
    {
      q: 'Does it support subject-wise or period-wise attendance?',
      a: 'Yes. Attendance can be taken per period against the timetable as well as once daily, which senior secondary schools and coaching institutes need to track subject-level participation and enforce minimum attendance requirements.',
    },
    {
      q: 'Can we track staff attendance in the same system?',
      a: 'Yes, through the employee and HR management modules, including biometric integration and leave management. Staff attendance feeds leave balances and payroll inputs from the same record, instead of being maintained in a parallel register.',
    },
    {
      q: 'Does attendance data feed UDISE+ reporting?',
      a: 'Attendance is available to the U-DISE reports module along with enrolment and staff data, so the annual return is compiled from records the school already maintains daily. TODO: confirm exactly which U-DISE+ fields you generate and in what export format.',
    },
  ],

  'examination-and-report-card': [
    {
      q: 'Can we configure our own report card format?',
      a: 'Yes. Grading scales, weightages, term structures, co-scholastic areas, remarks and the printed layout are configurable, so CBSE, ICSE and state board formats — including your school\'s own design and logo — are reproduced rather than approximated by a fixed template.',
    },
    {
      q: 'Do marks entered by teachers flow into report cards automatically?',
      a: 'Yes. Marks recorded in the LMS gradebook and exam modules feed report cards and result analysis directly, with no export-import step. That removes the transcription errors that appear when marks are collected on paper and typed into a separate spreadsheet.',
    },
    {
      q: 'What result analysis does the school get?',
      a: 'Subject-wise and class-wise performance, topper and improvement lists, pass percentages, grade distribution and trends across terms are available as graphical reports, so the academic head can act on a weak subject during the year rather than after the board result.',
    },
    {
      q: 'Can parents see results online instead of collecting a printed card?',
      a: 'Yes. Results publish to the parent and student portal on a date the school controls, and printed cards can still be generated for records or for parents who want a hard copy. Schools usually run both for the first year.',
    },
    {
      q: 'Does it support both CCE-style continuous assessment and term exams?',
      a: 'Yes. Continuous and periodic assessments, unit tests, practicals, internal marks and term examinations can all be weighted into the final result according to the scheme your board requires, including separate scholastic and co-scholastic reporting.',
    },
  ],

  'timetable-management': [
    {
      q: 'Does Skolar Bot generate the school timetable automatically?',
      a: 'Yes — automatic timetable generation is part of the School ERP with AI plan. The system builds the schedule from your actual teacher, subject and class records instead of a coordinator placing every period by hand. On the standard plan the timetable is built in the same module manually, with the clash checks described below.',
    },
    {
      q: 'Does it prevent teacher and room clashes?',
      a: 'Yes. Because the timetable is built against the same teacher, subject and class records the rest of the platform uses, a teacher or room already booked in a period is flagged rather than double-assigned. That is the failure mode spreadsheets cannot catch reliably.',
    },
    {
      q: 'Can we arrange substitutions when a teacher is on leave?',
      a: 'Yes. Leave approved in the leave management module surfaces the affected periods so a substitute can be assigned, and the updated timetable is visible to the teacher and the class the same day rather than being announced in the corridor.',
    },
    {
      q: 'Do students and parents see the timetable?',
      a: 'Yes. Each student sees their own class timetable in the portal and app, and teachers see their personal period-wise schedule. Changes made by the coordinator are live immediately, so no one is working from a printout that is two weeks old.',
    },
  ],

  'transport-management': [
    {
      q: 'What does school transport management cover?',
      a: 'Routes, stops, vehicles, drivers and student-to-route allocation are maintained centrally, with transport fees linked to the same fee ledger as tuition. That means a student\'s bus allocation and the amount billed for it stay consistent without a separate transport register.',
    },
    {
      q: 'Can parents track the school bus live?',
      a: 'Live bus tracking is available as an optional add-on rather than a standard part of the transport module. It is enabled on request and billed separately from the per-student plan. The core module — routes, stops, vehicles, drivers, student allocation and transport fees — is included as standard. Ask us about tracking for your fleet and we will confirm what it involves.',
    },
    {
      q: 'Are parents notified when the bus reaches their stop?',
      a: 'TODO: state whether pickup and drop alerts are supported and how they are triggered — GPS geofence, driver action, or student tap-in. If supported, this is the strongest single reason a school upgrades its transport system.',
    },
    {
      q: 'How are transport fees billed and collected?',
      a: 'Transport fees are defined per route or stop and attach to the student\'s regular fee structure, so parents pay tuition and transport in one transaction and the accounts team sees one reconciled ledger. Mid-year route changes adjust the billing rather than requiring a manual credit note.',
    },
    {
      q: 'Can we track driver details and vehicle documents?',
      a: 'Yes. Driver records and vehicle details are maintained against each route. TODO: confirm whether you track document expiry — licence, fitness certificate, insurance, PUC — because expiry reminders are a compliance requirement schools are audited on.',
    },
  ],

  'library-management': [
    {
      q: 'What does the library management module do?',
      a: 'It maintains the book catalogue, issue and return transactions, due dates, overdue fines and member records for students and staff — against the same people records the rest of the platform uses, so a student who leaves the school does not linger as an orphaned library member.',
    },
    {
      q: 'Does it support barcode or RFID scanning for issue and return?',
      a: 'TODO: confirm barcode and RFID support and whether you generate printable barcode labels for existing stock. Librarians evaluating a new system ask this first, because re-cataloguing thousands of books by hand is the real cost of switching.',
    },
    {
      q: 'Are library fines linked to the student fee ledger?',
      a: 'Overdue fines are recorded against the member. TODO: confirm whether they post automatically to the student fee ledger or are collected separately — schools care because uncollected library fines are a common leakage.',
    },
    {
      q: 'Can students search the catalogue and see what they have borrowed?',
      a: 'Yes. Students and parents can see currently issued books and due dates from the portal, which reduces the counter queries librarians handle daily and cuts overdue returns without extra reminders.',
    },
  ],

  'hr-management': [
    {
      q: 'What does the HR management module cover for schools?',
      a: 'Employee records, joining and service history, documents, attendance, leave, work allocation and duty monitoring are maintained for teaching and non-teaching staff in one place. Because it shares records with the timetable and attendance modules, a teacher\'s leave, substitution and workload are visible together.',
    },
    {
      q: 'Does it handle payroll and salary processing?',
      a: 'Payroll is not part of the standard HR module. Salary processing is available as an optional add-on, enabled on request and billed separately from the per-student plan. What is included as standard is everything payroll runs on — employee records, attendance, approved leave and workload — so the inputs are already in the system if you add it later.',
    },
    {
      q: 'How is staff leave applied for and approved?',
      a: 'Staff apply through the leave management module, the approver acts on it, and the approved leave flows into attendance records and surfaces the timetable periods needing a substitute. That closes the loop that normally breaks between a leave slip and the day\'s class arrangement.',
    },
    {
      q: 'Can we track teacher workload and duty allocation?',
      a: 'Yes. Work allocation and duty-and-activity monitoring show period load, assigned duties and activity responsibilities per staff member, so the principal can see whether workload is distributed evenly instead of relying on complaints to find out.',
    },
    {
      q: 'Are staff documents and certificates stored in the system?',
      a: 'Yes. Qualification certificates, appointment letters, ID proofs and service documents are held against the employee record and retrieved during inspections or audits without searching physical files.',
    },
  ],

  'parent-teacher-interaction': [
    {
      q: 'How do parents and teachers communicate through Skolar Bot?',
      a: 'Parents and teachers interact through the platform rather than personal phone numbers and WhatsApp groups — messages, queries, feedback and PTM scheduling sit against the student record. Teachers keep their private numbers private, and the school retains a record of what was communicated.',
    },
    {
      q: 'Can we schedule and run parent-teacher meetings online?',
      a: 'Yes. PTM scheduling and online PTM feedback are supported, so slots are booked rather than queued for, and the feedback captured in the meeting is stored against the student instead of on a form that is filed and forgotten.',
    },
    {
      q: 'Does this replace our school WhatsApp groups?',
      a: 'That is the usual intent. Announcements, alerts, homework, fee reminders and results all reach parents through the app and the alert module, so the WhatsApp group stops being the system of record. Schools typically run both briefly, then retire the groups once parents adopt the app.',
    },
    {
      q: 'Can parents raise a complaint or request through the system?',
      a: 'Yes, through the service requests module. Requests are logged, routed and tracked to closure, so a parent complaint has a status rather than depending on whether the person who took the call remembers it.',
    },
    {
      q: 'Do parents of more than one child need separate logins?',
      a: 'TODO: confirm whether one parent login covers multiple siblings in the school with a child switcher. Parents with two or three children raise this in every onboarding, and single-login multi-child support is a genuine differentiator worth stating.',
    },
  ],
};

/** Slugs that currently have FAQ content. Use to conditionally render the section. */
export const faqSlugs = Object.keys(featureFaqs);

/** FAQs safe to render: anything still carrying a TODO marker is dropped. */
export function visibleFaqs(slug: string): Faq[] {
  return (featureFaqs[slug] ?? []).filter((f) => !/\bTODO\b/.test(f.a));
}

/** Questions still waiting on a fact, per slug — for the content backlog. */
export function pendingFaqs(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [slug, faqs] of Object.entries(featureFaqs)) {
    const todo = faqs.filter((f) => /\bTODO\b/.test(f.a)).map((f) => f.q);
    if (todo.length) out[slug] = todo;
  }
  return out;
}
