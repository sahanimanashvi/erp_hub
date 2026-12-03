/** Shared response types mirroring the backend schemas. */

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export interface UserOut {
  id: string;
  email: string;
  full_name: string | null;
  is_active: boolean;
  is_verified: boolean;
  is_superadmin: boolean;
  auth_provider: string;
}

export interface MyMembership {
  school_id: string;
  school_name: string;
  school_slug: string;
  role: string;
  /** Usable status. A membership in a suspended or archived school reports the
   *  school's status, so a portal filtering on "active" refuses the sign-in. */
  status: string;
  school_status?: string;
  /** ERP modules the school's plan includes (see modules.ts); null = every module. */
  modules?: string[] | null;
  /** Whether this institution is a school or a college: decides which ERP the portal shows. */
  institution_type?: InstitutionType;
}

export type InstitutionType = "school" | "college";

export interface ScopedToken {
  access_token: string;
  token_type: string;
  expires_in: number;
  school_id: string;
  role: string;
}

/** "Log in as": a finished staff-portal session the principal opened for one of
 *  the school's staff. No refresh token: it ends when `expires_in` runs out. */
export interface ImpersonationSession {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: UserOut;
  school: MyMembership;
  impersonator_email: string | null;
}

export interface PageMeta {
  total: number;
  limit: number;
  offset: number;
  page: number;
  pages: number;
  has_next: boolean;
  has_prev: boolean;
}
export interface Page<T> {
  items: T[];
  meta: PageMeta;
}

export interface StudentRecord {
  id: string;
  /** Tenant the record belongs to — the only way to tell rows apart in the
   *  super admin's pooled "All schools" view. */
  school_id?: string;
  admission_no: string;
  first_name: string;
  last_name: string | null;
  gender: string | null;
  date_of_birth: string | null;
  roll_no: string | null;
  section_id: string | null;
  academic_year_id: string | null;
  status: string;
  user_id: string | null;
  profile?: Record<string, unknown>;
  /** Bulk-migration provenance — present only on records imported from a
   *  school's previous ERP, absent on anything entered through a form. */
  legacy_id?: string | null;
  source_system?: string | null;
  migration_batch_id?: string | null;
  orig_admission_date?: string | null;
  attendance_from?: string | null;
  /** When the record was created — the admission date when none was recorded. */
  created_at?: string | null;
  /** "Class 10 · A", filled in for readers whose caller cannot look a section
   *  up themselves — `myChildren`, where a parent holds no ERP_READ. Absent on
   *  staff reads, which join the section for themselves. */
  class_label?: string | null;
  /** The section's class teacher, on `myChildren` only; the user id opens a conversation. */
  class_teacher?: string | null;
  class_teacher_user_id?: string | null;
  /** The student's linked primary guardian, so a roster can name the same
   *  parent the student's own profile does. Null when no guardian is on file —
   *  fall back to the admission form's `profile.parent` / `profile.contact`. */
  guardian_name?: string | null;
  guardian_phone?: string | null;
}

/** One family's Parent Portal access, as Mobile App > Parent Login shows it. */
export interface ParentLoginRow {
  student_id: string;
  student_name: string;
  admission_no: string | null;
  class_name: string | null;
  section_name: string | null;
  guardian_id: string | null;
  guardian_name: string | null;
  relation: string | null;
  phone: string | null;
  /** The e-mail the parent signs in with; null until a login exists. */
  username: string | null;
  has_login: boolean;
  is_active: boolean;
}

/** Issued once, on the screen that created it — nothing stores it in clear. */
export interface ParentLoginCreated {
  guardian_id: string;
  guardian_name: string;
  username: string;
  /** Null when an existing login was linked: its owner keeps their own password. */
  password: string | null;
  existed: boolean;
}

/** Issued once, on the screen that asked for it — nothing stores it in clear. */
export interface StudentLoginCreated {
  student_id: string;
  student_name: string;
  username: string;
  /** Null when an existing login was linked: its owner keeps their own password. */
  password: string | null;
  existed: boolean;
}

export interface GuardianStudentLink {
  student_id: string;
  student_name: string;
  section_id: string | null;
  is_primary: boolean;
}

export interface GuardianRecord {
  id: string;
  first_name: string;
  last_name: string | null;
  relation: string;
  phone: string | null;
  email: string | null;
  user_id: string | null;
  students: GuardianStudentLink[];
}

export interface StaffRecord {
  id: string;
  employee_no: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  designation: string;
  status: string;
  user_id: string | null;
  profile?: Record<string, unknown>;
  /** Tenant the record belongs to — the only way to tell rows apart in the
   *  super admin's pooled "All schools" view. */
  school_id?: string;
}

export interface AcademicYear {
  id: string;
  name: string;
  code?: string | null;
  description?: string | null;
  /** Session whose timetable this one inherits, if any. */
  timetable_session_id?: string | null;
  start_date: string | null;
  end_date: string | null;
  /** Selectable anywhere in the system — distinct from `is_current`, the one active session. */
  is_enabled?: boolean;
  is_current: boolean;
  created_at?: string | null;
}

export interface Membership {
  id: string;
  user_id: string;
  school_id: string;
  role: string;
  status: string;
  // Resolved from the auth account behind the membership, so a member list can
  // name a person instead of showing eight characters of a uuid. Null when the
  // login has since been deleted.
  email?: string | null;
  full_name?: string | null;
}

/** Add School's place and board for the school's own profile (tenancy app/school_profile.py). */
export interface SchoolProfileSeed {
  country: string;
  state?: string | null;
  pincode?: string | null;
  /** The profile's "Affiliation board": CBSE, ICSE, State Board, IB or IGCSE. */
  board?: string | null;
  /** The logo as Setup > General stores it: an image data URL, and its file name. */
  logo_url?: string | null;
  logo_name?: string | null;
}

export interface School {
  id: string;
  name: string;
  slug: string;
  status: string;
  plan: string;
  phone?: string | null;
  city?: string | null;
  address?: string | null;
  institution_type?: InstitutionType;
  /** The board it teaches, as a content-bank code ("cbse", "cisce"); null when unset. */
  board?: string | null;
  created_at?: string | null;
  // Derived server-side from memberships: the principal who owns this tenant,
  // and how many people hold a role in it.
  owner_email?: string | null;
  owner_name?: string | null;
  members?: number | null;
}

// A dated record about a student — powers the achievements, behaviour, discipline,
// medical-room, healthcare and co-curricular modules (distinguished by `kind`).
/** One parent/guardian on a student's own profile. */
export interface StudentGuardianSummary {
  name: string;
  relation: string;
  phone: string | null;
  email: string | null;
  is_primary: boolean;
}

/**
 * Everything the student portal's Profile page needs, in one call: the pupil's
 * own record plus the labels that describe it. Each label is resolved
 * server-side from the caller's row, because the tables they live in
 * (classes, sections, staff, guardians) are staff-read only.
 */
export interface StudentSelfProfile {
  student: StudentRecord;
  class_name: string | null;
  section_name: string | null;
  /** "Class 6 · A", ready to print on a report card. */
  class_label: string | null;
  academic_year: string | null;
  class_teacher: string | null;
  email: string | null;
  phone: string | null;
  guardians: StudentGuardianSummary[];
}

export interface StudentRecordEntry {
  id: string;
  student_id: string;
  kind: string;
  title: string;
  category: string | null;
  points: number | null;
  occurred_on: string;
  note: string | null;
  /** Papers that go with the entry — each one of the student's documents. */
  attachments?: StudentRecordAttachment[];
  student_name: string | null;
}

/** A student document attached to a record (opened with studentDocumentFile). */
export interface StudentRecordAttachment {
  document_id: string;
  file_name: string;
  content_type?: string | null;
}

/** One assignment as a teacher sees it on a student's page: the task, and this
 *  student's own hand-in (none yet when submitted_at is null). */
export interface StudentHomeworkRow {
  id: string;
  title: string;
  task_type: string;
  subject: string | null;
  teacher: string | null;
  assigned_date: string | null;
  due_date: string | null;
  max_marks: number | null;
  /** completed (handed in) | overdue | due_soon | active */
  status: string;
  submitted_at: string | null;
  is_late: boolean;
  grade: string | null;
  feedback: string | null;
}

export interface CourseMaterial {
  id: string;
  section_id: string | null;
  subject_id: string | null;
  title: string;
  file_name: string;
  file_type: string;
  file_size: number;
  /** resource | lesson_plan | note */
  category: string;
  uploaded_by: string | null;
  /** False for a note its teacher kept out of the class's view. */
  visible_to_students?: boolean;
  description?: string | null;
  /** Whether the text reached the AI: pending | indexed | unsupported | empty | failed. */
  ai_status?: string | null;
  ai_error?: string | null;
  created_at: string;
  /** The subject's name, on the student's and parent's class lists. */
  subject_name?: string | null;
}

// ---- Super Admin control plane (Module 20) ----
export interface PlatformStats {
  /** Live tenants (archived excluded). */
  schools: number;
  active_schools: number;
  archived_schools?: number;
  /** Memberships. `people` is the distinct-human count. */
  members: number;
  people?: number;
}

export interface PlatformOverview {
  /** Live tenants — archived ones are soft-deleted and reported separately. */
  schools: number;
  active_schools: number;
  archived_schools?: number;
  /** Distinct people, not memberships. */
  users: number;
  memberships?: number;
  students: number;
  staff: number;
  courses: number;
  revenue: string;
  billed?: string;
  outstanding: string;
  invoices?: number;
  /** Sources that did not answer ("tenancy", "erp", "lms", "payments"): their
   *  figures above are zero because they are missing, not measured. */
  unavailable?: string[];
}

export interface ActivityLog {
  id: string;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown> | null;
  created_at: string;
}

export interface SchoolClass {
  id: string;
  name: string;
  /** Also the Add Class screen's "Class Sequence" — orders every class picker. */
  level: number;
  academic_year_id?: string | null;
  department?: string | null;
  class_type?: string | null;
  no_of_sessions?: number;
  code?: string | null;
  description?: string | null;
  is_enabled?: boolean;
}

export interface ClassYearDetail {
  id: string;
  class_id: string;
  academic_year_id?: string | null;
  year_no: number;
  name?: string | null;
  code?: string | null;
  max_internal_exam?: number | null;
  /** How many internal exams count toward the result — "best 3 of 5". */
  best_internal_count?: number | null;
  elective_subject_count?: number | null;
  is_enabled?: boolean;
}

export interface Subject {
  id: string;
  name: string;
  code: string;
  academic_year_id?: string | null;
  class_id?: string | null;
  /** Which year/semester of a multi-year class this subject belongs to. */
  class_year_detail_id?: string | null;
  /** "Order" on the subject list — the sequence subjects are shown and marked in. */
  sort_order?: number;
  total_marks?: number | null;
  passing_marks?: number | null;
  is_elective?: boolean;
  is_enabled?: boolean;
  created_at?: string | null;
}

export interface Section {
  id: string;
  class_id: string;
  name: string;
  capacity: number;
  class_teacher_id: string | null;
  /** The co-class teacher: a section's second class teacher (Principal BUG-004). */
  assistant_teacher_id?: string | null;
}

export interface Course {
  id: string;
  title: string;
  description: string | null;
  subject_id: string | null;
  section_id: string | null;
  teacher_id: string | null;
  academic_year_id: string | null;
  status: string;
}

export interface Lesson {
  id: string;
  course_id: string;
  title: string;
  position: number;
  content_type: string;
  body: string | null;
  content_url: string | null;
  is_published: boolean;
}

export interface Assignment {
  id: string;
  course_id: string;
  title: string;
  description: string | null;
  due_date: string | null;
  max_points: number;
  is_published: boolean;
}

export interface Submission {
  id: string;
  assignment_id: string;
  student_id: string;
  content: string | null;
  attachment_url: string | null;
  status: string;
  submitted_at: string;
}

export interface ExamResult {
  id: string;
  exam_id: string;
  student_id: string;
  /** Null when the student was absent (lms 0004_result_absent). A numeric
   *  string otherwise — Postgres numeric crosses JSON as text. */
  marks_obtained: string | null;
  is_absent?: boolean;
  grade_letter: string | null;
  remarks: string | null;
}

export interface Exam {
  id: string;
  course_id: string | null;
  subject_id: string | null;
  title: string;
  exam_type: string;
  exam_date: string | null;
  max_marks: number;
  /** Who the sheet belongs to and which class it is for (lms 0003_exam_scope).
   *  Absent on sheets written before those columns existed — a null here means
   *  "unattributed", not "everyone's". */
  teacher_id?: string | null;
  section_id?: string | null;
  class_id?: string | null;
}

export interface TimetableSlot {
  id: string;
  section_id: string;
  subject_id: string | null;
  teacher_id: string | null;
  day_of_week: number;
  period_no: number;
  start_time: string | null;
  end_time: string | null;
  is_break?: boolean;
  label?: string | null;
}

// ---- AI Engine (Module 13) ----

/** Ask for a quiz or assignment draft (see api.aiTeacherGenerate). */
export interface AiGenerateRequest {
  kind: "quiz" | "assignment";
  topic: string;
  class_name?: string;
  subject?: string;
  section_id?: string;
  subject_id?: string;
  /** The teacher's notes to write from. */
  material_ids?: string[];
  num_questions?: number;
  difficulty?: "easy" | "medium" | "hard" | "mixed";
  /** Assignment only. */
  question_type?: "short" | "long" | "mcq" | "mixed";
  total_marks?: number;
  language?: string;
  instructions?: string;
}

export interface AiQuizQuestion {
  question: string;
  options: string[];
  correct_index: number;
  explanation: string;
  difficulty: "easy" | "medium" | "hard";
  marks: number;
}

export interface AiAssignmentQuestion {
  question: string;
  type: "short" | "long" | "mcq";
  options: string[];
  marks: number;
  /** Teacher-only: the expected answer. */
  answer_guide: string;
}

export interface AiGenerateResult {
  kind: "quiz" | "assignment";
  draft:
    | { title: string; questions: AiQuizQuestion[] }
    | { title: string; instructions: string; questions: AiAssignmentQuestion[]; max_marks: number };
  /** Assignment only: what the class reads, and the teacher-only answer key. */
  description?: string | null;
  marking_guide?: string | null;
  /** The notes the draft was written from. */
  sources: { title: string; document_id: string }[];
  model: string;
}

/**
 * Where the caller stands in a portal's four-question free trial.
 *
 * `remaining` is -1, not 0, when the plan has no ceiling: 0 has to keep meaning
 * "none left" or every paid user renders as locked.
 */
export interface TrialQuota {
  used: number;
  limit: number;
  remaining: number;
  locked: boolean;
  unlimited: boolean;
  plan: string;
}

export interface ProviderInfo {
  provider: string;
  model: string;
  live: boolean;
}

/** A feature group a school's plan can include (skolar_common.ai_features). */
export type AiFeatureGroup =
  | "assistant" | "tutor" | "quiz" | "assignment" | "grading" | "notes" | "board" | "reports";

/** This school's AI, as its subscription sets it (GET /api/ai/policy). */
export interface AiPolicy {
  /** A provider is connected, so AI calls can run at all. */
  live: boolean;
  provider: string | null;
  /** The central server has pushed a policy; false = no subscription limits. */
  configured: boolean;
  /** AI is on for the school (plan, override, status and term all allow it). */
  enabled: boolean;
  /** Why AI is off, written for the person reading it. */
  reason: string | null;
  /** The plan's feature groups; empty = every feature. */
  features: AiFeatureGroup[];
  /** Each group, yes or no — `enabled` and the plan's features combined. */
  allowed: Record<AiFeatureGroup, boolean>;
  plan: string | null;
  trial_chats: number;
  monthly_tokens: number;
}

export interface AiDocument {
  id: string;
  title: string;
  source_type: string;
  course_id: string | null;
  chunk_count: number;
  created_at: string;
}

export interface AiSource {
  title: string;
  document_id: string;
}

export interface TutorAnswer {
  conversation_id: string;
  answer: string;
  sources: AiSource[];
  grounded: boolean;
}

export interface AiConversation {
  id: string;
  title: string;
  course_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AiMessage {
  id: string;
  role: string;
  content: string;
  sources: AiSource[] | null;
  created_at: string;
}

export interface SubjectScore {
  name: string;
  score: number;
  max: number;
}

export interface AiReport {
  id: string;
  student_id: string | null;
  student_name: string;
  kind: string;
  title: string;
  content: string;
  created_at: string;
}

// ---- Home Tutor marketplace (Module 14) ----
export interface TutorProfile {
  id: string;
  user_id: string;
  display_name: string;
  headline: string | null;
  bio: string | null;
  subjects: string[];
  hourly_rate: string;
  experience_years: number;
  mode: string;
  city: string | null;
  is_active: boolean;
  rating_avg: string;
  rating_count: number;
}

export interface TutorBooking {
  id: string;
  tutor_profile_id: string;
  requester_id: string;
  student_id: string | null;
  subject: string;
  scheduled_at: string;
  duration_mins: number;
  mode: string;
  status: string;
  notes: string | null;
  price: string | null;
}

export interface TutorReview {
  id: string;
  booking_id: string;
  tutor_profile_id: string;
  reviewer_id: string;
  rating: number;
  comment: string | null;
  created_at: string;
}

// ---- Communication (Module 15) ----
export interface Announcement {
  id: string;
  author_id: string;
  title: string;
  body: string;
  audience_type: string;
  audience_value: string | null;
  is_pinned: boolean;
  /** Display window; null at either end means no bound. */
  starts_on?: string | null;
  ends_on?: string | null;
  created_at: string;
}

/** One send from a communication screen — the ledger row it leaves behind. */
export interface OutboundMessage {
  id: string;
  sent_by: string | null;
  /** sms | email | app | whatsapp | diary */
  channel: string;
  audience_type: string;
  audience_value: string | null;
  audience_label: string;
  template: string | null;
  subject: string | null;
  body: string;
  recipient_count: number;
  /** How many notification feeds it actually landed in. */
  delivered_count: number;
  /** not_configured | sent | partial | failed */
  provider_status: string;
  provider_detail: string | null;
  created_at: string;
}

export interface CommConversation {
  id: string;
  participant_a: string;
  participant_b: string;
  last_message_at: string | null;
  created_at: string;
  /** The other person in this thread, named by the server. A portal's contact
   *  list only holds the people it may START a thread with, so it cannot name
   *  everyone it is already talking to — a student writing to their teacher
   *  showed as "School member" (COM-091). */
  other_name?: string | null;
  other_role?: string | null;
  /** The last message as one line ("Photo", "Message deleted"), and whose it was. */
  last_message?: string | null;
  last_sender_id?: string | null;
  /** Their messages the caller has not read. */
  unread?: number;
  /** The caller's own view of the thread. */
  archived?: boolean;
  muted?: boolean;
  marked_unread?: boolean;
  /** When the other person was last on Skolar, if known; "Online" within two
   *  minutes of it (Teacher BUG-022). */
  other_last_seen?: string | null;
  /** The caller blocked the other person (comm 0013). */
  blocked?: boolean;
  /** False while either side has blocked the other: the composer says so
   *  instead of failing on send. */
  can_send?: boolean;
}

/** Why a message is reported; the screens word them (MESSAGE_REPORT_REASONS). */
export type MessageReportReason = "harassment" | "inappropriate" | "spam" | "other";

export const MESSAGE_REPORT_REASONS: Array<{ value: MessageReportReason; label: string }> = [
  { value: "harassment", label: "Bullying or harassment" },
  { value: "inappropriate", label: "Inappropriate content" },
  { value: "spam", label: "Spam" },
  { value: "other", label: "Something else" },
];

/** A report to the principal about a message or a chat (comm 0013). `evidence`
 *  is the copy of the messages kept when it was made. */
export interface MessageReport {
  id: string;
  conversation_id: string;
  message_id: string | null;
  reporter_id: string;
  reporter_name: string | null;
  reporter_role: string | null;
  reported_user_id: string;
  reported_name: string | null;
  reported_role: string | null;
  reason: MessageReportReason;
  note: string | null;
  evidence: Array<{ message_id: string; sender_id: string; body: string; created_at: string | null }>;
  status: "open" | "reviewed" | "dismissed";
  resolution_note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  /** Reports about the same person before this one. */
  prior_reports: number;
}

export interface CommAttachment {
  index: number;
  name: string;
  type: string;
  size: number;
}

export interface CommMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  /** "" once deleted. */
  body: string;
  read_at: string | null;
  created_at: string;
  attachments?: CommAttachment[];
  edited_at?: string | null;
  deleted_at?: string | null;
}

export interface Notification {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  reference_id: string | null;
  read_at: string | null;
  created_at: string;
}

// ---- Payments (Module 16) ----
export interface FeeItem {
  id: string;
  name: string;
  description: string | null;
  amount: string;
  due_date: string | null;
  is_active: boolean;
}

export interface Invoice {
  id: string;
  /** The school's invoice number (INV… series); absent only on very old rows. */
  invoice_no?: string | null;
  recipient_user_id: string;
  student_id: string | null;
  student_name: string | null;
  fee_item_id: string | null;
  title: string;
  amount: string;
  amount_paid: string;
  /** Knocked off / added on top of the (net) amount — informational. */
  discount?: string;
  fine?: string;
  /** Paid back to the family so far (refunds marked paid). */
  refunded?: string;
  due_date: string | null;
  status: string;
  created_at: string;
}

export interface PaymentTxn {
  id: string;
  invoice_id: string;
  /** The receipt number the school issued (REC…; RCP/… for older receipts). */
  receipt_no?: string | null;
  amount: string;
  method: string;
  reference: string | null;
  status: string;
  paid_by: string | null;
  created_at: string;
  /** Last change — for a reverted receipt, the revert date. */
  updated_at?: string | null;
}

/** A payment joined with its invoice — one receipt line for the reports. */
export interface PaymentTransaction extends PaymentTxn {
  receipt_no: string;
  invoice_title: string;
  student_id: string | null;
  student_name: string | null;
}

/** Receipt ledger row (`/api/payments/payments`): payment + invoice, incl. reverted receipts. */
export interface Receipt extends PaymentTxn {
  student_id: string | null;
  student_name: string | null;
  invoice_title: string | null;
  invoice_status: string | null;
  fee_item_id: string | null;
}

// A parent's post-payment form sent to the fee department.
export interface FeeSubmission {
  id: string;
  student_id: string | null;
  student_name: string | null;
  payment_id: string | null;
  invoice_id: string | null;
  submitted_by: string | null;
  parent_name: string;
  contact: string | null;
  purpose: string;
  amount: string | null;
  reference: string | null;
  message: string | null;
  status: string;
  created_at: string;
}

// Everything the browser checkout needs to open the gateway (Razorpay or the
// simulated fallback). `amount` is in paise; `key_id` is "" when simulated.
export interface PaymentOrder {
  provider: "razorpay" | "simulated";
  order_id: string;
  amount: number;
  currency: string;
  key_id: string;
  invoice_id: string;
  name: string;
  description: string;
}

/** Authoritative money totals, computed in the database over EVERY invoice.
 *  `pending_count` is partial + unpaid; the two are also reported separately,
 *  because "still owes something" and "has paid nothing" are different questions
 *  and a screen answering one while filtering by the other contradicts itself. */
export interface CollectionSummary {
  invoices: number;
  total_billed: string;
  total_collected: string;
  outstanding: string;
  paid_count: number;
  pending_count: number;
  partial_count?: number;
  unpaid_count?: number;
  cancelled_count?: number;
  collection_rate_pct?: number;
}

// ---- Analytics (Module 17) ----
export interface AnalyticsFees {
  total_billed: string;
  total_collected: string;
  outstanding: string;
  paid_count: number;
  pending_count: number;
}

export interface AnalyticsOverview {
  students: number;
  staff: number;
  classes: number;
  courses: number;
  exam_avg_pct: number;
  announcements: number;
  fees: AnalyticsFees;
}

export interface ExamPerf {
  title: string;
  avg_pct: number;
  results: number;
}

export interface AnalyticsAcademic {
  enrollment: { students: number; staff: number; classes: number; courses: number };
  exam_performance: ExamPerf[];
  overall_avg_pct: number;
}

export interface AnalyticsFinance {
  total_billed: string;
  total_collected: string;
  outstanding: string;
  invoices: number;
  paid_count: number;
  pending_count: number;
  collection_rate_pct: number;
}

// ---- Bulk Migration & Provisioning (Module 19) ----
export interface MigrationBatch {
  id: string;
  source_system: string;
  file_name: string | null;
  uploaded_by: string | null;
  /** Who uploaded it, by name (else e-mail). */
  uploaded_by_name?: string | null;
  /** Whether the uploaded file itself is kept, and its size in bytes. */
  has_file?: boolean;
  file_size?: number | null;
  total_rows: number;
  success_count: number;
  error_count: number;
  status: string;
  started_at: string;
  completed_at: string | null;
}

/** What deleting an import batch takes with it (sheet Pushkar BUG-171):
 *  students it created still in the school, class records it added to students
 *  already there, and parents left with no other child. `removed` (after a
 *  delete) names the sessions, classes and sections it had added. */
export interface MigrationBatchImpact {
  rows: number;
  students: number;
  class_records: number;
  parents: number;
  removed: string[];
}

/** Every import of the school, counted from its rows (sheet Pushkar BUG-170). */
export interface MigrationSummary {
  batches: number;
  batches_provisioned: number;
  batches_pending_validation: number;
  total_rows: number;
  /** Students in the school that an import created. */
  students: number;
  rows: Record<"uploaded" | "validated" | "approved" | "provisioned" | "failed" | "skipped" | "rolled_back", number>;
}

/** One thing done to an import batch, and who did it. */
export interface MigrationActivity {
  id: string;
  action: string;
  summary: string | null;
  actor_name: string | null;
  actor_email: string | null;
  created_at: string | null;
}

export interface MigrationRow {
  id: string;
  batch_id: string;
  row_index: number;
  raw: Record<string, unknown>;
  validation_errors: string[] | null;
  dedup_status: string;
  matched_student_id: string | null;
  status: string;
  student_id: string | null;
  provisioning: Record<string, string> | null;
}

// ---- Setup module (Configuration) ----
export interface House {
  id: string;
  name: string;
  color: string;
  master: string | null;
  members: number;
  points: number;
  senior: number;
  middle: number;
  junior: number;
  male: number;
  female: number;
  is_active: boolean;
  /** The classes it takes, by name; empty when it takes every class. */
  classes?: string[];
}

export interface HouseInput {
  name: string;
  color?: string;
  master?: string | null;
  members?: number;
  points?: number;
  senior?: number;
  middle?: number;
  junior?: number;
  male?: number;
  female?: number;
  is_active?: boolean;
  /** The classes it takes, by name; [] for every class. */
  classes?: string[];
}

export interface SchoolSetting<T = Record<string, unknown>> {
  key: string;
  value: T;
  updated_at: string | null;
}

export interface SetupAuditEntry {
  id: string;
  actor_id: string | null;
  resource: string;
  action: string;
  summary: string | null;
  created_at: string;
}

// ---- RBAC ----
export interface RbacModule {
  key: string;
  label: string;
  category: string;
  actions: string[];
}
export interface RbacRole {
  key: string;
  name: string;
  scope_type: string;
  is_system: boolean;
}
export interface RbacCatalog {
  actions: string[];
  modules: RbacModule[];
  roles: RbacRole[];
}
export interface PermCell {
  allowed: boolean;
  locked: boolean;
  sensitive?: boolean;
}
export interface RoleMatrix {
  role_key: string;
  school_id: string | null;
  permissions: Record<string, PermCell>;
}
export interface SchoolRole {
  key: string;
  name: string;
  scope_type: string;
  is_system: boolean;
  is_custom: boolean;
}
export interface GrantsResult {
  saved: number;
  skipped_locked: string[];
}
export interface PermissionLock {
  permission_key: string;
  role_key: string;
  reason: string | null;
  created_at: string;
}
export interface ModuleAccess {
  school_id: string;
  modules: Record<string, boolean>;
}
export interface RichMember {
  id: string;
  user_id: string;
  school_id: string;
  role: string;
  status: string;
  email: string | null;
  full_name: string | null;
  department: string | null;
  designation: string | null;
  invited_at: string | null;
  joined_at: string | null;
  temp_password?: string | null;
}
export interface MemberCreateBody {
  email?: string;
  user_id?: string;
  full_name?: string;
  phone?: string;
  role: string;
  department?: string;
  designation?: string;
  status?: "active" | "invited" | "suspended";
  send_invite?: boolean;
  scopes?: Record<string, string[]>;
}
export interface AuditEntry {
  id: string;
  actor_user_id: string | null;
  actor_role: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  school_id: string | null;
  platform_scope: boolean;
  metadata?: Record<string, unknown> | null;
  created_at: string;
}

// ---- Reports engine ----
export interface ReportCatalogItem {
  key: string;
  title: string;
  live: boolean;
  filters: string[];
}
export interface ReportCatalogCategory {
  key: string;
  label: string;
  icon: string;
  description: string;
  reports: ReportCatalogItem[];
}
export interface ReportCatalog {
  scope: "school" | "platform";
  categories: ReportCatalogCategory[];
}
export interface ReportSummaryCard {
  label: string;
  value: string | number;
  note?: string | null;
}
export interface ReportChart {
  type: "line" | "bar" | "donut";
  title: string;
  points?: { label: string; value: number }[];
  segments?: { label: string; value: number }[];
}
export interface ReportColumn {
  key: string;
  header: string;
  align?: "left" | "right" | "center";
}
export interface ReportResult {
  reportKey: string;
  title: string;
  category: string;
  categoryLabel: string;
  scope: "school" | "platform";
  live: boolean;
  summary: ReportSummaryCard[];
  charts: ReportChart[];
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  filtersApplied: Record<string, unknown>;
  generatedAt: string;
  generatedBy: string;
}
export interface ReportJob {
  id: string;
  report_key: string;
  status: string;
  export_format: string;
  file_name: string | null;
  file_content: string | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}
export interface ReportTemplate {
  id: string;
  name: string;
  report_key: string;
  filters: Record<string, unknown>;
  columns: string[];
  visibility: string;
  created_at: string;
}
export interface ReportSchedule {
  id: string;
  report_key: string;
  name: string;
  filters: Record<string, unknown>;
  frequency: string;
  recipients: string[];
  export_format: string;
  next_run_at: string | null;
  status: string;
  created_at: string;
  /** Outcome of the most recent run; null until the scheduler has run it once.
   *  `partial` = generated but not delivered to every recipient. */
  last_run_at?: string | null;
  last_status?: "ok" | "partial" | "failed" | null;
  last_error?: string | null;
}
export interface ReportScheduleCreate {
  report_key: string;
  name: string;
  filters?: Record<string, unknown>;
  frequency?: "daily" | "weekly" | "monthly";
  recipients?: string[];
  export_format?: string;
  /** "HH:MM" on the school's clock; weekday 0 = Monday (weekly); month_day 1-28 (monthly). */
  at_time?: string;
  weekday?: number;
  month_day?: number;
}
export interface ReportAuditEntry {
  id: string;
  actor_user_id: string | null;
  actor_role: string | null;
  action: string;
  report_key: string | null;
  school_id: string | null;
  platform_scope: boolean;
  metadata?: Record<string, unknown> | null;
  created_at: string;
}

export interface AttendanceSummary {
  date: string;
  person_type: string;
  total: number;
  present: number;
  absent: number;
  late: number;
  present_pct: number;
}

// ---- HR: leave & payroll ----
export interface LeaveRequest {
  id: string;
  staff_id: string;
  leave_type: string;
  from_date: string;
  to_date: string;
  days: number;
  reason: string | null;
  status: string;
  decided_by?: string | null;
  decided_at?: string | null;
}

/** One leave type's allowance for one employee this year (GET /api/erp/hr/leave/.../balance).
 *  `used` = pending + approved, what the server refuses against; `taken` = approved only. */
export interface LeaveBalance {
  code: string;
  name: string;
  paid: boolean;
  assigned: number;
  taken: number;
  pending: number;
  used: number;
  balance: number;
}

export interface PayrollRun {
  id: string;
  month: string;
  status: string;
  staff_count: number;
  total_net: number;
  notes?: string | null;
  created_at?: string | null;
  /** This run only: payslips written now, and ticked employees who already had one (left as they were). */
  generated?: number | null;
  already?: number | null;
}

export interface Payslip {
  id: string;
  run_id: string;
  staff_id: string;
  month: string;
  basic: number;
  allowances: number;
  deductions: number;
  net: number;
  status: string;
  /** Made under Setup > Payroll Rules: each earning and deduction, the employer's share, days paid and not. */
  lines?: PayslipLine[];
  employer?: PayslipEmployer;
  gross?: number | null;
  working_days?: number | null;
  paid_days?: number | null;
  lop_days?: number;
  arrears?: number;
  /** When the salary was released; null while pending. */
  paid_at?: string | null;
}
export interface PayslipLine {
  code: string;
  label: string;
  kind: "earning" | "deduction";
  amount: number;
}
export interface PayslipEmployer {
  pf_wage?: number;
  pf_base?: number;
  epf?: number;
  eps?: number;
  pf_total?: number;
  edli_wage?: number;
  esi_wage?: number;
  esi?: number;
  tds?: { regime: string; projected_income: number; taxable: number; annual_tax: number };
}
export interface PayrollRules {
  days_basis?: "calendar" | "fixed30";
  lop?: { enabled: boolean };
  pf?: { enabled: boolean; employee_rate: number; employer_rate: number; eps_rate: number; ceiling: number; cap_at_ceiling: boolean };
  esi?: { enabled: boolean; employee_rate: number; employer_rate: number; gross_limit: number };
  pt?: { enabled: boolean; state: string; slabs: Array<{ from: number; to: number | null; amount: number }>; february_amount: number | null };
  tds?: { enabled: boolean; default_regime: "new" | "old" };
}
/** POST /api/erp/hr/payroll/preview: one month's payslip for salary figures not yet saved, under the Payroll Rules. */
export interface StructurePayPreview {
  month: string;
  lines: PayslipLine[];
  basic: number;
  gross: number;
  allowances: number;
  deductions: number;
  net: number;
  employer: PayslipEmployer;
  /** The statutory rules switched on: "pf" | "esi" | "pt" | "tds". */
  rules_on: Array<"pf" | "esi" | "pt" | "tds">;
  /** Of those, the ones switched off for this employee (Employee Payroll Details). */
  off_for_employee: Array<"pf" | "esi" | "pt" | "tds">;
}
export interface PayrollPreviewIn {
  basic: number;
  hra?: number;
  da?: number;
  other_allowances?: number;
  deductions?: number;
  staff_id?: string;
  month?: string;
}
export interface PayrollDetails {
  staff_id: string;
  employee_no: string;
  name: string;
  designation: string;
  statutory: { pf?: boolean; esi?: boolean; pt?: boolean; tds?: boolean; regime?: "new" | "old" | null; declared_80c?: number | null; declared_other?: number | null; uan?: string | null; esic_no?: string | null; pan?: string | null };
  /** pay_mode: how the salary is paid; none saved reads as "bank" (bank transfer). */
  bank: { holder?: string | null; account_no?: string | null; ifsc?: string | null; bank_name?: string | null; pay_mode?: "bank" | "cash" | "cheque" | null };
  basic: number | string | null;
  has_structure: boolean;
}
export interface PayrollLopRow {
  staff_id: string;
  employee_no: string;
  name: string;
  days: number;
  absent: number;
  paid_leave: number;
  unpaid_leave: number;
  lop: number;
}
export interface PayrollRegister {
  month: string;
  items: Array<{
    payslip_id: string;
    staff_id: string;
    employee_no: string;
    name: string;
    designation: string;
    status: string;
    basic: number;
    allowances: number;
    gross: number;
    deductions: number;
    net: number;
    lines: PayslipLine[];
    employer: PayslipEmployer;
    working_days: number | null;
    paid_days: number | null;
    lop_days: number;
    arrears: number;
    bank: PayrollDetails["bank"];
  }>;
  heads: Array<{ code: string; label: string; kind: "earning" | "deduction" }>;
  totals: { gross: number; deductions: number; net: number; by_head: Record<string, number>; employer_pf: number; employer_eps: number; employer_esi: number };
}
export interface PayScale {
  id: string;
  name: string;
  basic_min: number;
  basic_max: number | null;
  increment_type: "amount" | "percent";
  increment_value: number;
  increment_month: number;
  notes: string | null;
  active: boolean;
  employees: number;
}
/** One employee's salary for a month as generating it would make it (GET /hr/payroll/preview). */
export interface PayrollPreviewEmployee {
  staff_id: string;
  name: string;
  employee_no: string | null;
  lines: Array<{ code: string; label: string; kind: "earning" | "deduction"; amount: number; loan_id?: string }>;
  gross: number;
  deductions: number;
  net: number;
  working_days: number | null;
  paid_days: number | null;
  lop_days: number;
  /** What the unpaid days took off the month's earnings. */
  lop_amount: number;
  arrears: number;
  /** The payslip already generated for this month, if any. */
  existing: { status: string; net: number } | null;
}
export interface PayrollPreview {
  month: string;
  /** Payroll Rules switched on: "Loss of Pay", "EPF", "ESI", "Professional Tax", "TDS". */
  rules_active: string[];
  statutory: boolean;
  employees: PayrollPreviewEmployee[];
  totals: { gross: number; deductions: number; net: number };
}
export interface SalaryComponents {
  basic: number;
  da?: number;
  hra?: number;
  otherAllowances?: number;
  deductions?: number;
}
export interface ArrearsMonth {
  month: string;
  share: number;
  amount: number;
  pf_wage: number;
}
export interface SalaryRevision {
  id: string;
  staff_id: string;
  name: string;
  employee_no: string;
  /** "structure": a pay change made on Assign Salary Structure (no arrears). */
  kind: "increment" | "promotion" | "revision" | "scale" | "structure";
  effective_from: string;
  old_gross: number;
  new_gross: number;
  old: SalaryComponents;
  new: SalaryComponents;
  reason: string | null;
  order_no: string | null;
  scale: string | null;
  arrears: ArrearsMonth[];
  arrears_total: number;
  /** The month the arrears were paid in; null while still owed. */
  arrears_paid_in: string | null;
  /** When it was taken back (Undo); null while it stands. */
  undone_at?: string | null;
  can_undo?: boolean;
  /** Why it cannot be undone, when it cannot. */
  undo_problem?: string | null;
}
export interface IncrementDue {
  staff_id: string;
  name: string;
  employee_no: string;
  scale: string;
  basic: number;
  new_basic: number;
  at_max: boolean;
  done: boolean;
}
export interface StaffTransfer {
  id: string;
  staff_id: string;
  name: string;
  employee_no: string;
  effective_from: string;
  order_no: string | null;
  reason: string | null;
  changes: Array<{ what: string; from: string | null; to: string | null }>;
}
export type StaffExitKind = "resignation" | "retirement" | "termination" | "contract_end" | "death" | "other";
export interface SettlementLine {
  key: string;
  label: string;
  kind: "payable" | "recoverable";
  amount: number;
  basis?: string | null;
}
export interface StaffExit {
  id: string;
  staff_id: string;
  name: string;
  employee_no: string;
  designation: string;
  kind: StaffExitKind;
  kind_label: string;
  submitted_on: string;
  reason: string | null;
  notice_days: number;
  notice_served: number;
  last_working_day: string;
  status: "submitted" | "accepted" | "withdrawn" | "completed";
  decided_on: string | null;
  clearance: Array<{ key: string; label: string; done: boolean; notes: string | null; done_on: string | null }>;
  cleared: number;
  settlement: { lines?: SettlementLine[]; payable?: number; recoverable?: number; net?: number; saved_on?: string };
  completed_on: string | null;
  notes: string | null;
}
export interface PayrollFile {
  filename: string;
  content: string;
  count: number;
  total?: number;
  warnings: string[];
}

/** One row per staff member for the HR & Payroll table. */
export interface StaffHrRow {
  staff_id: string;
  attendance_present: number;
  attendance_total: number;
  attendance_pct: number | null;
  leave_allotment: number;
  leave_balance: number;
  payroll_status: string | null;
  net_pay: number | null;
}

export interface StaffHrSummary {
  month: string;
  pending_leave: number;
  payroll_total: number | null;
  payroll_status: string | null;
  rows: StaffHrRow[];
}

// ---- Admissions ----
export type AdmissionStage = "enquiry" | "application" | "interview" | "offer" | "enrolled";
// The five built-ins, or a school-defined Primary Source slug (e.g. "newspaper").
export type AdmissionSource = "website" | "walk_in" | "referral" | "campaign" | "other" | (string & {});
export type AdmissionDocStatus = "pending" | "complete" | "missing";
export type AdmissionFeeStatus = "not_started" | "registration_paid" | "admission_paid";

export interface AdmissionApplication {
  id: string;
  application_no: string;
  academic_year: string;
  applicant_name: string;
  class_applied: string | null;
  parent_name: string | null;
  phone: string | null;
  email: string | null;
  source: AdmissionSource;
  stage: AdmissionStage;
  doc_status: AdmissionDocStatus;
  missing_docs: number;
  fee_status: AdmissionFeeStatus;
  notes?: string | null;
  /** Student created when this enquiry was converted (null until then). */
  enrolled_student_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  /** Following the enquiry up: where it has got to, the next thing to do, and when (YYYY-MM-DD). */
  follow_status?: AdmissionFollowStatus;
  next_action?: string | null;
  next_action_on?: string | null;
  /** Who follows the enquiry up, how the family wants to be reached, and the campaign it came from. */
  assigned_to?: string | null;
  contact_mode?: AdmissionContactMode | null;
  campaign_id?: string | null;
  /** The application form, once its fee is paid: its number, when it was sold and returned. */
  form?: { number?: string; sold_on?: string; returned_on?: string | null } | null;
  /** A seat held for the class applied for: reserved (no payment) or confirmed (paid). */
  seat?: { status?: "reserved" | "confirmed" | "released"; reserved_on?: string; confirmed_on?: string | null; released_on?: string } | null;
}

export type AdmissionFollowStatus = "new" | "contacted" | "follow_up" | "not_interested";
export type AdmissionContactMode = "call" | "whatsapp" | "sms" | "email" | "any";

export type AdmissionPaymentKind = "form" | "registration" | "seat" | "other";
export interface AdmissionPayment {
  id: string;
  application_id: string | null;
  receipt_no: string;
  kind: AdmissionPaymentKind;
  kind_label: string;
  amount: number;
  method: "cash" | "upi" | "card" | "bank" | "cheque" | "online";
  reference: string | null;
  paid_on: string;
  payer_name: string | null;
  applicant_name: string;
  class_applied: string | null;
  notes: string | null;
  status: "paid" | "cancelled";
  cancelled_reason: string | null;
  cancelled_at: string | null;
  created_at: string | null;
  /** On a single payment: the enquiry's details for the receipt. */
  application_no?: string;
  parent_name?: string | null;
  phone?: string | null;
  form_number?: string | null;
}
export interface AdmissionPaymentList {
  items: AdmissionPayment[];
  total: number;
  by_kind: Record<AdmissionPaymentKind, number>;
  by_method: Record<string, number>;
}
export type CampaignChannel = "newspaper" | "hoarding" | "social" | "search" | "event" | "referral" | "sms" | "other";
export interface AdmissionCampaign {
  id: string;
  name: string;
  channel: CampaignChannel;
  start_on: string | null;
  end_on: string | null;
  cost: number;
  notes: string | null;
  active: boolean;
  leads: number;
  enrolled: number;
  cost_per_lead: number | null;
  cost_per_admission: number | null;
}
export interface AdmissionConversion {
  key: string;
  enquiries: number;
  contacted: number;
  applied: number;
  enrolled: number;
  lost: number;
  conversion_rate: number | null;
  contact_rate: number | null;
}
export interface AdmissionAnalytics {
  from: string;
  to: string;
  total: Omit<AdmissionConversion, "key">;
  avg_days_to_admit: number | null;
  /** How many admissions the average is over (sheet round 9, BUG-62). */
  admitted_timed?: number;
  by_source: AdmissionConversion[];
  by_month: AdmissionConversion[];
  by_counsellor: AdmissionConversion[];
  by_campaign: Array<AdmissionConversion & { campaign_id: string | null; cost: number; cost_per_lead: number | null; cost_per_admission: number | null }>;
  by_class: AdmissionConversion[];
  by_contact_mode: AdmissionConversion[];
}
export interface FeeEstimateLine {
  component: string;
  code: string;
  category: string | null;
  optional: boolean;
  included: boolean;
  frequency: string;
  frequency_label: string;
  per_occurrence: number | null;
  times: number;
  installments: Array<{ label: string; amount: number; due_date: string | null }>;
  annual: number;
  tax: number;
  one_time: boolean;
  refundable: boolean;
}
export interface FeeEstimate {
  class_id: string;
  lines: FeeEstimateLine[];
  optional_categories: string[];
  one_time_total: number;
  recurring_total: number;
  /** One-time and recurring charges for the first session, plus the admission fee from Admission Settings. */
  first_year_total: number;
  monthly_total: number;
  before_admission: Array<{ label: string; amount: number }>;
  admission_fee: number;
  seat_confirmation: number;
  has_structures: boolean;
}
export interface CatchmentArea {
  key: string;
  label: string;
  /** The geocoder's name for the place ("Bengaluru, Bangalore North"). */
  place: string | null;
  students: number;
  enquiries: number;
  enrolled: number;
  conversion_rate: number | null;
  lat: number | null;
  lng: number | null;
  looked_up: boolean;
  found: boolean;
  /** What the area is: a pincode, or a town (no pincode given, or grouped by town). Sheet round 9, BUG-67. */
  kind?: "pincode" | "town";
  /** For a pincode area, the town most often typed on its records. */
  town?: string | null;
  /** Month by month ("2026-04"), for the replay; students admitted before the period are under "before". */
  by_month?: Record<string, { students: number; enquiries: number; enrolled: number }>;
}
export interface Catchment {
  /** The months of the period, in order ("2026-04"…). */
  months?: string[];
  from: string;
  to: string;
  areas: CatchmentArea[];
  /** Students and enquiries with no pincode or town to place them by. */
  unplaced: { students: number; enquiries: number };
  /** Place keys not yet looked up on the map. */
  pending: string[];
  school: {
    name: string | null; city: string | null; lat: number | null; lng: number | null;
    /** How the school was put on the map (sheet round 9 and 10, BUG-68): the map location saved in School Profile
     *  (exact), the centre of a pincode, or its city's centre. */
    placed_by?: "location" | "pincode" | "city" | null;
    pincode?: string | null;
    /** Where that pincode came from: School Profile's Pincode, or one found in the address. */
    pincode_from?: "profile" | "address" | null;
  };
  group?: "pincode" | "town";
}
export interface AdmissionSeats {
  class_id: string;
  class_name: string;
  capacity: number;
  filled: number;
  reserved: number;
  confirmed: number;
  available: number;
}

export interface AdmissionSummary {
  total_enquiries: number;
  applications_received: number;
  interviews: number;
  offers_sent: number;
  enrolled: number;
  enrolled_students: number;
  conversion_pct: number;
  funnel: { label: string; value: number }[];
  sources: { source: AdmissionSource; value: number }[];
}

// ---- Certificates ----
/** "transfer" is what the School Leaving certificate is stored as. */
export type CertType =
  | "bonafide" | "transfer" | "character" | "study" | "fee" | "conduct"
  | "migration" | "provisional" | "attendance" | "experience" | "salary" | "insurance";
/** "revoked": withdrawn by the school after issue (Parent BUG-110); kept in the register. */
export type CertStatus = "draft" | "pending" | "issued" | "verified" | "rejected" | "revoked";

export interface Certificate {
  id: string;
  certificate_no: string;
  student_id: string | null;
  student_name: string;
  adm_no: string | null;
  class_section: string | null;
  cert_type: CertType;
  request_date: string;
  issued_date: string | null;
  status: CertStatus;
  approved_by: string | null;
  /** The document issued from the school's own template (§22–26), once it has one. */
  issued_document_id?: string | null;
}

export interface CertificateSummary {
  issued: number;
  pending: number;
  transfer: number;
  verification: number;
  verified: number;
  rejected: number;
  total: number;
  types: { cert_type: CertType; value: number }[];
}

// ---- Homework & Assignments ----
export type HomeworkType = "homework" | "assignment";
export type HomeworkStatus = "active" | "due_soon" | "overdue" | "completed";

/** draft = authored, not yet visible to students. Distinct from HomeworkStatus,
 *  which is derived from the calendar. */
export type HomeworkPublishStatus = "draft" | "published" | "closed";

export interface HomeworkAttachment {
  name: string;
  type: string;
  url: string;
}

/** What the AI made of a submission. Kept separate from the teacher's own
 *  grade so the UI can always say which one a reader is looking at. */
export interface AiMark {
  ai_status?: "pending" | "graded" | "unreadable" | "failed" | null;
  ai_marks?: number | null;
  ai_max_marks?: number | null;
  ai_feedback?: string | null;
  ai_confidence?: "high" | "medium" | "low" | null;
  ai_model?: string | null;
  ai_graded_at?: string | null;
  ai_error?: string | null;
}

/** One question on a task set question by question. `answer` is the
 *  teacher's expected answer: present for staff, never sent to a student. */
export interface HomeworkQuestion {
  id?: string;
  text: string;
  marks: number;
  answer?: string;
  options?: string[];
}

/** A student's answer to one question — typed text, pages, or both. */
export interface HomeworkAnswer {
  question_id: string;
  text: string;
  attachments: HomeworkAttachment[];
}

/** A question's mark as it stands: the teacher's where they changed it,
 *  otherwise the AI's. `marks` is null until one of them has marked it. */
export interface HomeworkQuestionResult {
  question_id: string;
  max_marks: number;
  marks: number | null;
  feedback: string | null;
  by: "teacher" | "ai" | null;
  /** The AI's own mark, kept beside a teacher's change. */
  ai_marks: number | null;
}

export interface HomeworkTask {
  id: string;
  section_id: string;
  academic_year_id?: string | null;
  subject_id: string | null;
  teacher_id: string | null;
  title: string;
  /** What the work is marked out of, and the ceiling the AI grades against.
   *  Null on tasks set before marks existed — the grader assumes 100 and says so. */
  max_marks?: number | null;
  description?: string;
  task_type: HomeworkType;
  publish_status?: HomeworkPublishStatus;
  allow_upload?: boolean;
  notify?: boolean;
  assigned_date: string;
  due_date: string | null;
  last_submission_date?: string | null;
  total_students: number;
  submissions_count: number;
  late_count: number;
  reviewed_count: number;
  status: HomeworkStatus;
  /** On the staff list only: the class teacher's staff id when the task was set
   *  from outside the class (by the principal or the office) — theirs to mark. */
  looked_after_by?: string | null;
  attachments?: HomeworkAttachment[];
  /** Staff only: the answers the AI marker checks against. */
  marking_guide?: string | null;
  /** Set question by question when non-empty; max_marks is then their sum. */
  questions?: HomeworkQuestion[];
}

/** One student's hand-in for a task. */
export interface HomeworkSubmission extends AiMark {
  id: string;
  task_id: string;
  student_id: string;
  student_name: string | null;
  admission_no: string | null;
  content: string;
  attachments: HomeworkAttachment[];
  submitted_at: string | null;
  is_late: boolean;
  status: "submitted" | "reviewed";
  grade: string | null;
  feedback: string | null;
  reviewed_at: string | null;
  // See AiMark — the machine's reading, beside the teacher's own grade.
  /** Question by question: the student's answers and each question's mark. */
  answers?: HomeworkAnswer[];
  question_results?: HomeworkQuestionResult[];
}

/** A task as the student sees it, with their own submission attached. */
export interface MyHomeworkTask {
  id: string;
  title: string;
  description: string;
  task_type: HomeworkType;
  subject: string | null;
  teacher: string | null;
  /** What the work is marked out of, so a score can be printed as "16 / 20"
   *  rather than a bare number whose scale the student cannot know. */
  max_marks?: number | null;
  assigned_date: string | null;
  due_date: string | null;
  last_submission_date: string | null;
  status: string;
  attachments?: HomeworkAttachment[];
  /** Answer these one by one when non-empty (without their expected answers). */
  questions?: HomeworkQuestion[];
  can_submit: boolean;
  /** Why a hand-in can no longer be changed: a teacher has checked it, or the
   *  due date has passed with no late window open (Student BUG-007). */
  locked_reason?: "checked" | "due_passed" | null;
  my_submission: {
    id: string;
    content: string;
    attachments: HomeworkAttachment[];
    submitted_at: string | null;
    is_late: boolean;
    status: "submitted" | "reviewed";
    grade: string | null;
    feedback: string | null;
    answers?: HomeworkAnswer[];
    question_results?: HomeworkQuestionResult[];
  } & AiMark | null;
}

export interface HomeworkSummary {
  active_homework: number;
  active_assignments: number;
  pending_submissions: number;
  overdue_tasks: number;
  submitted: number;
  pending: number;
  late: number;
  reviewed: number;
  total: number;
  statuses: { status: HomeworkStatus; value: number }[];
}

// ---- Exam datesheet, marks, grading ----
/** One subject sat within an exam — the row a datesheet is made of. */
export interface ExamPaper {
  id: string;
  exam_id: string;
  subject_id: string | null;
  subject_name: string;
  paper_date: string | null;
  start_time: string | null;
  end_time: string | null;
  room: string | null;
  max_marks: number;
  pass_marks: number;
  position: number;
}

/** A datesheet row. `id` names the saved paper it edits; omitted for a new paper. */
export type ExamPaperInput = Omit<ExamPaper, "id" | "exam_id"> & { id?: string | null };

/** A student's line on one paper's mark sheet. */
export interface ExamMarkRow {
  student_id: string;
  student_name: string | null;
  roll_no: string | null;
  admission_no: string | null;
  marks_obtained: number | null;
  is_absent: boolean;
  grade_letter: string | null;
  remarks: string | null;
}

export interface ExamPaperMarks {
  paper: ExamPaper;
  rows: ExamMarkRow[];
}

/** A student's attendance across one exam's whole datesheet. */
export interface ExamAttendanceRow {
  student_id: string;
  student_name: string | null;
  roll_no: string | null;
  admission_no: string | null;
  /** paper_id → status. A paper missing from the map hasn't been taken yet. */
  attendance: Record<string, "present" | "absent">;
  present: number;
  absent: number;
}

/**
 * One assessment on a student's record.
 *
 * Two stores feed this: `exam` rows are formal exam marks from Result
 * Management, `gradebook` rows are the class assessments teachers record. The
 * readers merge them, so a marksheet covers both.
 */
/** The areas a teacher assesses a child on, beyond their marks. */
export type RatingCategory = "academics" | "sports" | "co_curricular" | "behaviour";

export const RATING_CATEGORY_LABEL: Record<RatingCategory, string> = {
  academics: "Academics",
  sports: "Sports",
  co_curricular: "Co-curricular",
  behaviour: "Behaviour",
};

export interface StudentRating {
  id: string;
  student_id: string;
  category: RatingCategory;
  rating: number;
  term: string | null;
  remark: string | null;
  rated_by: string | null;
  rated_by_name: string | null;
  created_at: string;
}

export interface CategoryAverage {
  category: RatingCategory;
  /** On the 1-5 scale teachers rate on. */
  average: number;
  /** The same figure on 0-10 — what the screens show. */
  average_10: number;
  count: number;
}

/** A child's standing: the average per area, plus every rating behind it. */
export interface StudentRatingCard {
  student_id: string;
  student_name: string | null;
  /** Mean of every rating, 1-5. */
  overall: number | null;
  /** The year's headline: the same mean on 0-10, across all areas and terms. */
  year_score: number | null;
  /** Which terms the year score draws on. */
  terms: string[];
  by_category: CategoryAverage[];
  ratings: StudentRating[];
}

/** A guardian's notice that their child will be away, and its approval state. */
export interface StudentLeaveRequest {
  id: string;
  student_id: string;
  student_name: string | null;
  leave_type: string;
  from_date: string;
  to_date: string;
  days: number;
  reason: string | null;
  status: "pending" | "approved" | "rejected";
  requested_by_name: string | null;
  decided_at: string | null;
  created_at: string;
}

/** One position report from a bus. */
export interface TransportPing {
  lat: number;
  lng: number;
  speed_kmph: number | null;
  heading_deg: number | null;
  last_stop: string | null;
  occupancy: number | null;
  recorded_at: string;
}

/** A route as the tracking screens show it. `status` is derived from the newest
 *  ping's age, so a bus that stops reporting goes quiet on its own. */
export interface RouteTracking {
  route_id: string;
  route_name: string;
  vehicle_no: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  is_active: boolean;
  stops: Array<{ name?: string; time?: string; lat?: number | null; lng?: number | null }>;
  gps_device_id?: string | null;
  students: number;
  status: "moving" | "idle" | "offline" | "no_signal";
  minutes_since_ping: number | null;
  last: TransportPing | null;
}

/** The GPS provider behind the tracking (GPS_PROVIDER on the server). */
export interface GpsStatus {
  provider: "traccar" | "fleettrack";
  label: string;
  connected: boolean;
  /** Why it is not connected, in words; null when it is. */
  reason: string | null;
  /** What a route's GPS tracker box should hold for this provider. */
  device_hint: string;
}

/** One child's bus, for the parent tracker and the student's own view. */
export interface ChildBusTracking {
  student_id: string;
  student_name: string | null;
  stop_name: string | null;
  stop_index: number | null;
  /** Stops between the bus's last reported stop and this child's. */
  stops_away: number | null;
  route: RouteTracking;
  /** The school sends "bus is near your stop" notifications. */
  alerts_on?: boolean | null;
}

export interface GradeRow {
  exam: string;
  exam_type: string;
  subject: string | null;
  exam_date: string | null;
  /** null when the student was marked absent for that paper. */
  marks_obtained: number | null;
  max_marks: number | null;
  grade_letter: string | null;
  remarks: string | null;
  is_absent?: boolean;
  source?: "exam" | "gradebook";
  /** False while the school is still holding this exam's result back. Staff
   *  reads (`resultsByStudent`) return held-back marks so they can be checked
   *  before release; `myGrades` / a parent's child grades only ever return
   *  released ones, so there the flag is always true. */
  published?: boolean;
}

export interface ExamAttendanceSheet {
  exam_id: string;
  exam: string;
  papers: ExamPaper[];
  rows: ExamAttendanceRow[];
}

export interface SubjectResult {
  paper_id: string;
  subject: string;
  max_marks: number;
  pass_marks: number;
  marks_obtained: number | null;
  is_absent: boolean;
  grade_letter: string | null;
  passed: boolean;
}

/** One student's whole result for an exam — the report-card row. */
export interface StudentResult {
  student_id: string;
  student_name: string | null;
  roll_no: string | null;
  admission_no: string | null;
  subjects: SubjectResult[];
  total_marks: number;
  total_max: number;
  percentage: number | null;
  grade_letter: string | null;
  passed: boolean;
  /** "pending" until every paper is marked: no result yet, not a fail. */
  result?: "pass" | "fail" | "pending";
  rank: number | null;
}

export interface GradeBand {
  grade: string;
  min_pct: number;
  max_pct: number;
  points?: number | null;
  remark?: string | null;
}

export interface GradingScheme {
  id: string;
  name: string;
  description: string;
  bands: GradeBand[];
  is_default: boolean;
  is_enabled: boolean;
}

export interface HallTicket {
  /** Identifies the card itself: exam code + the student's admission no. */
  hall_ticket_no: string;
  exam: string;
  exam_type: string;
  student_name: string | null;
  guardian_name: string | null;
  photo_url: string | null;
  roll_no: string | null;
  admission_no: string | null;
  class_name: string | null;
  section: string | null;
  /** "Term 1" / "Annual" — the card's Semester / Year line. */
  semester: string;
  /** The centre as a whole; each paper carries its own room. */
  exam_center: string | null;
  instructions: string;
  papers: Array<{
    subject: string;
    paper_date: string | null;
    start_time: string | null;
    /** When to be at the centre — 30 min before the paper starts. */
    reporting_time: string | null;
    end_time: string | null;
    room: string | null;
    max_marks: number;
  }>;
}

// ---- Online Exams & Quizzes ----
export type ExamType = "exam" | "quiz";
export type ExamStatus = "draft" | "scheduled" | "live" | "completed" | "cancelled";

// ---- Quiz engine: questions, attempts, results ----
export interface ExamQuestion {
  id: string;
  exam_id: string;
  text: string;
  options: string[];
  correct_index: number;
  marks: number;
  position: number;
}

export interface StudentQuestion {
  id: string;
  text: string;
  options: string[];
  marks: number;
  position: number;
}

export interface ExamAttempt {
  id: string;
  exam_id: string;
  student_id: string;
  status: "in_progress" | "submitted";
  score: number;
  max_score: number;
  answers: Record<string, number>;
  /** When this student opened the paper — the start of their own clock. The
   *  take view counts down from it to the same deadline submit_attempt
   *  enforces, so the student can see the time they have left (SP-086). */
  started_at: string | null;
  submitted_at: string | null;
}

export interface TakeExam {
  exam: OnlineExam;
  questions: StudentQuestion[];
  attempt: ExamAttempt | null;
}

export interface StudentExamRow {
  exam: OnlineExam;
  attempt: ExamAttempt | null;
}

export interface ExamResultRow {
  attempt_id: string;
  student_id: string;
  student_name: string | null;
  roll_no: string | null;
  status: "in_progress" | "submitted";
  score: number;
  max_score: number;
  submitted_at: string | null;
  passed: boolean;
}

export interface OnlineExam {
  id: string;
  section_id: string;
  subject_id: string | null;
  teacher_id: string | null;
  title: string;
  exam_type: ExamType;
  scheduled_at: string | null;
  duration_mins: number;
  total_marks: number;
  pass_marks: number;
  num_questions: number;
  total_students: number;
  participants: number;
  instructions: string | null;
  status: ExamStatus;
}

export interface OnlineExamSummary {
  total: number;
  scheduled: number;
  live: number;
  completed: number;
  drafts: number;
  exams: number;
  quizzes: number;
  statuses: { status: ExamStatus; value: number }[];
}

// ---- Exams & Results (formal) ----
export type ExamKind = "unit_test" | "mid_term" | "quarterly" | "half_yearly" | "final" | "pre_board" | "practical" | "other";
export type MarksStatus = "scheduled" | "in_progress" | "pending" | "completed";
export type ResultStatus = "upcoming" | "draft" | "not_published" | "published";

export interface ExamRecord {
  id: string;
  /** Null when the exam belongs to a whole class-year rather than one section. */
  section_id: string | null;
  academic_year_id?: string | null;
  class_id?: string | null;
  class_year_detail_id?: string | null;
  exam_term?: string;
  description?: string;
  hall_plan?: string | null;
  /** Whether the marks roll up into the final result. */
  marks_include?: boolean;
  is_enabled?: boolean;
  created_at?: string | null;
  coordinator_id: string | null;
  name: string;
  exam_type: ExamKind;
  subject_scope: string;
  start_date: string | null;
  end_date: string | null;
  marks_status: MarksStatus;
  result_status: ResultStatus;
  pass_pct: number | null;
  total_students: number;
  grading_scheme_id?: string | null;
  published_at?: string | null;
  instructions?: string;
  /** How many papers are on this exam's datesheet. */
  paper_count?: number;
  /** When the datesheet was released to students and parents; null while it is a draft. */
  schedule_published_at?: string | null;
  /** Set: the exam's marks are locked — no mark can be entered or changed. */
  marks_locked_at?: string | null;
}

export interface ExamsSummary {
  total: number;
  results_published: number;
  pending_marks: number;
  avg_pass_rate: number | null;
  scheduled: number;
  ongoing: number;
  published: number;
  pending_review: number;
  results: { status: ResultStatus; value: number }[];
}

// ---- U-DISE+ readiness ----
export type UdiseBlockStatus = "available" | "partial" | "missing";
export type UdiseBlock = {
  key: string;
  label: string;
  status: UdiseBlockStatus;
  note: string;
};
export type UdiseReadiness = {
  school_id: string;
  can_file: boolean;
  blocks_total: number;
  blocks_available: number;
  blocks: UdiseBlock[];
  enrolment: {
    total_students: number;
    by_class: ({ class_name: string } & Record<string, string | number>)[];
    unassigned: { total: number } & Record<string, number>;
  };
  staff_total: number;
  /** Enrolment by social category, from the category on each student's record. */
  by_category?: Array<{ category: string; total: number; [gender: string]: string | number }>;
  /** Students with no social category recorded. */
  no_category?: number;
  disclaimer: string;
};

// ---- Teacher feedback ----
/** What a piece of feedback is about — the backend accepts exactly these. */
export type TeacherFeedbackCategory =
  | "general" | "teaching" | "communication" | "fairness" | "support";
export interface TeacherFeedback {
  id: string;
  teacher_id: string;
  submitted_by: string | null;
  submitter_role: string;
  rating: number;
  category: string;
  comment: string | null;
  status: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}
export interface TeacherRating { teacher_id: string; count: number; average: number }
export interface TeacherFeedbackSummary {
  total: number;
  new_count: number;
  reviewed_count: number;
  dismissed_count: number;
  average_rating: number;
  by_teacher: TeacherRating[];
}

export interface PtmMeeting {
  id: string;
  teacher_id: string | null;
  student_id: string | null;
  student_name: string | null;
  parent_name: string | null;
  title: string;
  meeting_type: string;
  scheduled_at: string;
  duration_mins: number;
  mode: string;
  location: string | null;
  meeting_url: string | null;
  topic: string | null;
  status: string;
  cancelled_reason?: string | null;
  outcome: string | null;
  notes: string | null;
  completed_at: string | null;
  created_at: string | null;
  /** Who the meeting is with, on the family's list. */
  teacher_name?: string | null;
}

/**
 * One stop on a route. `time` is the morning pickup (home to school);
 * `drop_time` is when the bus drops children here on the way home (school to
 * home), HH:MM (Principal BUG-353, TEST 2 BUG-036).
 */
export interface TransportStop { name: string; time?: string | null; drop_time?: string | null; lat?: number | null; lng?: number | null }

/** A family's request about a child's bus (Parent BUG-084). */
export interface TransportRequest {
  id: string;
  created_at: string | null;
  student_id: string;
  student_name: string;
  kind: "change_stop" | "stop_service";
  kind_label: string;
  route_name: string | null;
  current_stop: string | null;
  new_stop: string | null;
  from_date: string;
  reason: string;
  status: "pending" | "approved" | "declined";
  decision_note?: string | null;
}
export interface TransportRoute {
  id: string;
  name: string;
  vehicle_no: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  stops: TransportStop[];
  fare: number;
  is_active: boolean;
  /** The bus's tracker in Traccar (IMEI or Traccar Client id); null without one. */
  gps_device_id?: string | null;
  created_at?: string | null;
  /** On a save only: drop-off times not after the school day ends. Allowed, worth a look. */
  warnings?: string[];
}

export interface LibraryBook {
  id: string;
  title: string;
  author: string | null;
  isbn: string | null;
  category: string | null;
  total_copies: number;
  available_copies: number;
}
export interface LibraryLoan {
  id: string;
  book_id: string;
  student_id: string;
  student_name: string | null;
  issued_at: string;
  due_date: string | null;
  returned_at: string | null;
  fine_amount: number;
  status: string;
}


/** One entry of the school holiday calendar (GET /api/erp/holidays). */
export type Holiday = {
  id: string;
  date: string; // YYYY-MM-DD — the first day
  /** The last day, inclusive. Equals `date` for a single-day holiday. */
  end_date: string;
  name: string;
  type: string;
  description: string;
};

/** One dated thing the whole school shares: a holiday, or an event. */
export type CalendarEntry = Holiday & {
  /** "holiday" or "event" — which list it was written on. */
  source: string;
};
// ---- School website CMS ----
export interface SiteTemplate {
  key: string;
  name: string;
  description: string;
  preview_image: string;
  accent: string;
  /** Who the template is written for — answers "which is for a school like mine". */
  best_for: string;
  palette: { ink?: string; accent?: string; surface?: string };
  bilingual: boolean;
  section_count: number;
}

/** One template's full editing schema (GET /site/templates/{key}). */
export interface SiteTemplateField {
  key: string;
  label: string;
  type: "text" | "textarea" | "image" | "list" | "table" | "select";
  help?: string;
  item_fields?: SiteTemplateField[];
  columns?: string[];
  /** For `select`: the choices, in the order they should be offered. */
  options?: { value: string; label: string }[];
}
export interface SiteTemplateSection {
  key: string;
  label: string;
  fields: SiteTemplateField[];
  defaults?: Record<string, unknown>;
}
export interface SiteTemplateDetail extends SiteTemplate {
  sections: SiteTemplateSection[];
}
export interface SiteSettings {
  school_id: string;
  template_key: string;
  theme: Record<string, unknown>;
  content: Record<string, unknown>;
  /** The site-wide stylesheet and script every page uses. */
  custom_css: string | null;
  custom_js: string | null;
  status: "draft" | "published";
  published_at: string | null;
  has_unpublished_changes: boolean;
}
/** One block on a page. `id` is client-generated so the builder can reorder
 *  and re-render without a round trip per drag. */
export interface SiteSection {
  id: string;
  type: string;
  content: Record<string, unknown>;
  visible: boolean;
}

/** One variant of a block, offered as its own palette card. */
export interface SiteSectionPreset {
  key: string;
  name: string;
  description: string;
  defaults: Record<string, unknown>;
}

/** A palette entry — what the builder offers, and the fields it edits. */
export interface SiteSectionType {
  key: string;
  name: string;
  description: string;
  icon: string;
  group: string;
  fields: SiteTemplateField[];
  defaults: Record<string, unknown>;
  /**
   * A single-occupancy position on the page ("hero"): at most one block of this
   * slot per page, pinned to the top. Enforced in the backend too — the palette
   * and canvas can both be bypassed.
   */
  slot?: string | null;
  /** Variants shown as separate cards that all insert this same type. */
  presets?: SiteSectionPreset[];
}

export interface SitePage {
  id: string;
  parent_id: string | null;
  slug: string;
  title: string;
  nav_label: string | null;
  is_home: boolean;
  show_in_nav: boolean;
  sort_order: number;
  status: "draft" | "published";
  content: Record<string, unknown>;
  sections: SiteSection[];
  /** The page as a written HTML document — the markup inside <body>. When set
   *  it IS the page, and `sections` is ignored by the renderer.
   *
   *  Null in a `fields=meta` listing, which is what most callers should ask
   *  for: a written page runs to tens of kilobytes and few callers want it.
   *  `written`, `html_length` and `section_count` are filled in either way. */
  html: string | null;
  /** Whether the page has a written document at all. Present in every listing. */
  written: boolean;
  /** Its length in characters. Present in every listing. */
  html_length: number;
  /** Blocks on a legacy block-built page. Present in every listing. */
  section_count: number;
  seo: Record<string, unknown>;
  /** Full public path assembled from the tree — "" for the home page. */
  path: string;
  has_unpublished_changes: boolean;
  updated_at: string | null;
}
/** An image in a school's media library. */
export interface SiteMedia {
  id: string;
  /** Only set when the bytes live in a bucket; empty in local storage mode. */
  storage_key: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  alt_text: string | null;
  /** What an <img> points at — an https URL, or a data: URL in local mode. */
  url: string;
  created_at?: string | null;
}

export interface SiteMediaUpload {
  filename: string;
  content_type: string;
  /** Bare base64 or a whole data: URL — the backend accepts either. */
  data_b64: string;
  alt_text?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface SitePageCreate {
  slug: string;
  title: string;
  sections?: SiteSection[];
  parent_id?: string | null;
  nav_label?: string | null;
  is_home?: boolean;
  show_in_nav?: boolean;
  sort_order?: number;
  content?: Record<string, unknown>;
  seo?: Record<string, unknown>;
}

/** One section's report cards, released for one term. `published_at` is when. */
export interface ReportCardPublication {
  section_id: string;
  term: string;
  published_at: string | null;
}

export interface ReportCardPublications {
  items: ReportCardPublication[];
}

/** Issue a section's report cards for a term; the server works the cards out. */
export interface ReportCardIssueInput {
  section_id: string;
  term: string;
  /** Only these students; absent, everyone in the section with results. */
  student_ids?: string[] | null;
  /** Revoke the cards already issued for this term (with a reason) and number new ones. */
  reissue?: boolean;
  reason?: string | null;
  template_id?: string | null;
  verify_base_url?: string | null;
}

export interface ReportCardIssueResult {
  documents: IssuedDocument[];
  /** Every card as one printable file, a page each. */
  html: string;
  /** How many were already issued for this term and come back as the stored copy. */
  reprinted: number;
}

/** One subject line of a report card, summed over the term's released exams. */
export interface ReportCardSubject {
  subject_id: string | null;
  subject: string;
  obtained: number;
  max: number;
  pct: number | null;
  /** From the school's grading scheme. */
  grade: string | null;
  passed: boolean;
  papers: number;
  teacher: string | null;
}

/** One student's report card for a term, worked out on the server. */
export interface ReportCard {
  student_id: string;
  student_name: string;
  roll_no: string | null;
  admission_no: string | null;
  subjects: ReportCardSubject[];
  total_obtained: number;
  total_max: number;
  percentage: number | null;
  grade: string | null;
  /** "Pass" | "Fail" | "" when nothing is marked yet. */
  result: string;
  rank: number | null;
  class_size: number | null;
  attendance_present: number | null;
  attendance_total: number | null;
  attendance_pct: number | null;
  co_scholastic: { area: string; grade: string }[];
  remark: string | null;
}

/** A section's report cards for a term (GET /report-cards/section/{id}?term=). */
export interface SectionReportCards {
  section_id: string;
  class_label: string;
  term: string;
  class_teacher: string | null;
  scheme: string | null;
  /** The released exams of the term the cards are built from. */
  exams: string[];
  /** Exams of the term whose results are still held back. */
  held_back: string[];
  /** Released exams with no term set — on no card until they get one. */
  no_term: string[];
  published_at: string | null;
  cards: ReportCard[];
}

// ============================================================================
// The configuration engines (master spec §5, §15–17, §23–27)
// ============================================================================

/** One school's format for one numbered series (§27). */
export interface NumberingRule {
  doc_type: string;
  label: string;
  /** False while the school is still on the platform default. */
  configured: boolean;
  prefix: string;
  suffix: string;
  separator: string;
  include_year: boolean;
  include_session: boolean;
  include_campus: boolean;
  padding: number;
  next_seq: number;
  reset_rule: "never" | "yearly" | "monthly" | "session";
  active: boolean;
  /** What the next document would carry, from the same formatter that numbers one. */
  preview: string;
}

export interface NumberingRuleInput {
  prefix: string;
  suffix: string;
  separator: string;
  include_year: boolean;
  include_session: boolean;
  include_campus: boolean;
  padding: number;
  reset_rule: "never" | "yearly" | "monthly" | "session";
  /** Only ever forward — numbers below the current one are already issued. */
  next_seq?: number;
  active: boolean;
}

export type CustomFieldEntity = "student" | "staff" | "admission" | "guardian";
export type CustomFieldType =
  | "text" | "textarea" | "number" | "decimal" | "date" | "datetime" | "boolean"
  | "select" | "multiselect" | "file" | "image" | "email" | "phone" | "url";

/** A field a school added for itself (§5). */
export interface CustomField {
  id: string;
  entity: CustomFieldEntity;
  /** Immutable: it is what the answers already collected are filed under. */
  field_key: string;
  label: string;
  help_text: string | null;
  data_type: CustomFieldType;
  required: boolean;
  default_value: string | null;
  options: { value: string; label: string }[];
  validation: Record<string, unknown>;
  visibility: Record<string, unknown>;
  display_order: number;
  active: boolean;
}

export interface CustomFieldInput {
  entity: CustomFieldEntity;
  field_key: string;
  label: string;
  help_text?: string | null;
  data_type: CustomFieldType;
  required?: boolean;
  default_value?: string | null;
  options?: { value: string; label: string }[];
  validation?: Record<string, unknown>;
  visibility?: Record<string, unknown>;
  display_order?: number;
  active?: boolean;
}

/** Streams: the optional layer between a class and its sections (§10). */
export interface Stream {
  id: string;
  class_id: string;
  academic_year_id: string | null;
  name: string;
  code: string | null;
  description: string | null;
  display_order: number;
  is_enabled: boolean;
  sections: number;
}

export interface StreamInput {
  class_id: string;
  academic_year_id?: string | null;
  name: string;
  code?: string | null;
  description?: string | null;
  display_order?: number;
  is_enabled?: boolean;
}

/** A student's relationship with one session (§14). */
export interface Enrollment {
  id: string;
  student_id: string;
  student_name: string | null;
  academic_year_id: string;
  session_name: string | null;
  class_id: string | null;
  class_name: string | null;
  stream_id: string | null;
  stream_name: string | null;
  section_id: string | null;
  section_name: string | null;
  roll_no: string | null;
  admission_no: string | null;
  enrolled_on: string | null;
  left_on: string | null;
  status: "active" | "promoted" | "transferred" | "withdrawn" | "completed" | "cancelled";
  house_id: string | null;
  category: string | null;
  uses_transport: boolean;
  uses_hostel: boolean;
  is_current: boolean;
  notes: string | null;
}

export interface EnrollmentInput {
  student_id: string;
  academic_year_id: string;
  class_id?: string | null;
  stream_id?: string | null;
  section_id?: string | null;
  roll_no?: string | null;
  admission_no?: string | null;
  enrolled_on?: string | null;
  status?: Enrollment["status"];
  house_id?: string | null;
  category?: string | null;
  uses_transport?: boolean;
  uses_hostel?: boolean;
  notes?: string | null;
  make_current?: boolean;
}

export interface PromotionPlan {
  from_academic_year_id: string;
  to_academic_year_id: string;
  from_section_id?: string | null;
  to_class_id?: string | null;
  to_stream_id?: string | null;
  to_section_id?: string | null;
  student_ids?: string[];
  enrolled_on?: string | null;
  notes?: string | null;
  /** Show what would happen and write nothing. */
  dry_run?: boolean;
  /** Leave out students with fees past their due date. */
  hold_fee_due?: boolean;
}

export interface PromotionResult {
  promoted: number;
  skipped: number;
  dry_run: boolean;
  session_name: string;
  students: string[];
  skipped_students: { student_id: string; student_name: string; reason: string }[];
  /** Everyone in the batch who owes fees. */
  fee_due_students?: { student_id: string; student_name: string; outstanding: number; due_now: number; invoices: number }[];
}

// ---- Fees (§15–17) ----
export type FeeFrequency =
  | "ONE_TIME" | "MONTHLY" | "QUARTERLY" | "HALF_YEARLY" | "YEARLY" | "CUSTOM";
export type LateFeeType = "none" | "fixed" | "percent" | "per_day";

export interface FeeComponent {
  id: string;
  code: string;
  name: string;
  description: string | null;
  category: string | null;
  refundable: boolean;
  taxable: boolean;
  tax_rate: string;
  /** HSN / SAC code a taxable component is invoiced under. */
  hsn_sac?: string | null;
  display_order: number;
  is_active: boolean;
}

export interface FeeComponentInput {
  code: string;
  name: string;
  description?: string | null;
  category?: string | null;
  refundable?: boolean;
  taxable?: boolean;
  tax_rate?: number | string;
  display_order?: number;
  is_active?: boolean;
  hsn_sac?: string | null;
}

export interface FeeInstallment {
  id?: string;
  seq: number;
  label: string;
  amount: string | number;
  due_date: string | null;
}

export interface FeeStructure {
  id: string;
  component_id: string;
  component_name: string | null;
  academic_year_id: string | null;
  class_id: string | null;
  stream_id: string | null;
  section_id: string | null;
  student_category: string | null;
  frequency: FeeFrequency;
  /** Per OCCURRENCE: a monthly tuition of 2,000 is 2,000 a month. */
  amount: string;
  due_day: number | null;
  effective_from: string | null;
  effective_to: string | null;
  late_fee_type: LateFeeType;
  late_fee_value: string;
  late_fee_cap: string;
  grace_days: number;
  is_active: boolean;
  notes: string | null;
  installments: FeeInstallment[];
}

export interface FeeStructureInput {
  component_id: string;
  academic_year_id?: string | null;
  class_id?: string | null;
  stream_id?: string | null;
  section_id?: string | null;
  student_category?: string | null;
  frequency?: FeeFrequency;
  amount: number | string;
  due_day?: number | null;
  effective_from?: string | null;
  effective_to?: string | null;
  late_fee_type?: LateFeeType;
  late_fee_value?: number | string;
  late_fee_cap?: number | string;
  grace_days?: number;
  is_active?: boolean;
  notes?: string | null;
  installments?: FeeInstallment[];
}

export interface FeeConcession {
  id: string;
  code: string;
  name: string;
  kind: "discount" | "scholarship" | "sibling" | "staff_ward" | "waiver" | "other";
  value_type: "percent" | "fixed";
  value: string;
  max_amount: string;
  component_id: string | null;
  academic_year_id: string | null;
  class_id: string | null;
  student_category: string | null;
  needs_approval: boolean;
  is_active: boolean;
  notes: string | null;
}

export interface FeeConcessionInput {
  code: string;
  name: string;
  kind?: FeeConcession["kind"];
  value_type?: "percent" | "fixed";
  value?: number | string;
  max_amount?: number | string;
  component_id?: string | null;
  academic_year_id?: string | null;
  class_id?: string | null;
  student_category?: string | null;
  needs_approval?: boolean;
  is_active?: boolean;
  notes?: string | null;
}

export interface StudentConcession {
  id: string;
  student_id: string;
  concession_id: string;
  concession_name: string | null;
  academic_year_id: string | null;
  /** Only 'approved' reduces a bill. */
  status: "pending" | "approved" | "rejected" | "withdrawn";
  approved_on: string | null;
  reason: string | null;
  /** Filled by the school-wide register. */
  student_name?: string | null;
  admission_no?: string | null;
}

export interface GenerateInvoicesInput {
  academic_year_id: string;
  class_id?: string | null;
  section_id?: string | null;
  student_ids?: string[];
  component_ids?: string[];
  /** "YYYY-MM" for one month, a number for the nth installment, absent for the year. */
  period?: string | null;
  issue_date?: string | null;
  due_date?: string | null;
  notes?: string | null;
  terms?: string | null;
  dry_run?: boolean;
}

export interface GenerateInvoicesResult {
  created: number;
  skipped: number;
  dry_run: boolean;
  total_amount: string;
  invoices: Record<string, unknown>[];
  skipped_students: { student_id: string; student_name: string; reason: string }[];
}

export interface LateFeeRunResult {
  charged: number;
  skipped: number;
  total: string;
  dry_run: boolean;
  invoices: Record<string, unknown>[];
}

export interface FeeRefund {
  id: string;
  refund_no: string | null;
  invoice_id: string;
  payment_id: string | null;
  student_id: string | null;
  amount: string;
  reason: string;
  method: string;
  reference: string | null;
  status: "requested" | "approved" | "paid" | "rejected";
  approved_on: string | null;
  paid_on: string | null;
  notes: string | null;
  invoice_no?: string | null;
  student_name?: string | null;
}

export interface StudentFeeSummary {
  student_id: string;
  invoices: number;
  billed: string;
  paid: string;
  refunded: string;
  outstanding: string;
  overdue: string;
  concessions: string[];
  next_due: string | null;
}

// ---- Document templates (§23–26, §50–51) ----
export interface DocumentTypeInfo {
  key: string;
  label: string;
  has_builtin_default: boolean;
  numbering_series: string;
}

export interface DocumentVariable {
  path: string;
  label: string;
  example: string;
  /** True for a list a template repeats with {{#each}}. */
  repeated: boolean;
}

export interface DocumentTemplate {
  id: string;
  doc_type: string;
  type_label: string;
  name: string;
  description: string | null;
  is_default: boolean;
  is_active: boolean;
  current_version: number;
  versions: number;
}

export interface DocumentTemplateInput {
  doc_type: string;
  name: string;
  description?: string | null;
  is_default?: boolean;
  start_from_default?: boolean;
}

export interface DocumentVersion {
  id: string;
  template_id: string;
  version: number;
  page_size: "A4" | "A5" | "Letter" | "Legal";
  orientation: "portrait" | "landscape";
  margins: Record<string, number>;
  header: string;
  body: string;
  footer: string;
  watermark: string;
  styles: string;
  variables: string[];
  notes: string | null;
  /** Non-zero means the next save writes a new version rather than editing this one. */
  issued_count: number;
  created_at: string;
}

export interface DocumentVersionInput {
  page_size?: "A4" | "A5" | "Letter" | "Legal";
  orientation?: "portrait" | "landscape";
  margins?: Record<string, number>;
  header?: string;
  body?: string;
  footer?: string;
  watermark?: string;
  styles?: string;
  notes?: string | null;
}

export interface RenderPreview {
  html: string;
  used: string[];
  /** Asked for but not in the data — a misspelling, usually. */
  missing: string[];
  /** Not in the controlled schema for this document type. */
  unknown: string[];
  /** Block tags left unclosed or nested too deep; stripped from the output. */
  stray: string[];
}

export interface IssuedDocument {
  id: string;
  doc_type: string;
  type_label: string;
  document_no: string;
  template_id: string | null;
  template_version: number | null;
  subject_type: string;
  subject_id: string | null;
  subject_name: string | null;
  verify_token: string;
  issued_by_name: string | null;
  issued_on: string;
  revoked: boolean;
  revoke_reason: string | null;
  /** Present on issue and on a single read (the reprint), not in the register list. */
  html?: string | null;
}

export interface DocumentIssueInput {
  doc_type: string;
  template_id?: string | null;
  subject_type?: "student" | "staff" | "invoice" | "payment" | "admission";
  subject_id?: string | null;
  subject_name?: string | null;
  issue_date?: string | null;
  /** Values the resolver cannot know — a transfer reason, a result, a fee balance. */
  data?: Record<string, unknown>;
  verify_base_url?: string | null;
}

/** Global search results, grouped by entity (master spec §41). */
export interface SearchHit {
  kind: string;
  id: string;
  title: string;
  subtitle: string;
  href: string;
}

export interface SearchResults {
  query: string;
  /** Only groups the caller may see are present at all — an empty group would
   *  itself tell them records exist that they cannot reach. */
  groups: { kind: string; label: string; items: SearchHit[] }[];
  total: number;
}

/** One setup check, and what to do about it (master spec §44). */
export interface SetupCheck {
  key: string;
  label: string;
  /** False for something a small school can run without. Optional checks are
   *  reported but do not count toward the percentage. */
  required: boolean;
  count: number;
  done: boolean;
  hint: string;
  href: string | null;
}

export interface SetupCompleteness {
  percent: number;
  required_total: number;
  required_done: number;
  /** True when every required area is set up — the school can actually run. */
  ready: boolean;
  next_step: { key: string; label: string; hint: string; href: string | null } | null;
  areas: { key: string; label: string; checks: SetupCheck[] }[];
}

/** A school's own AI use over a window (GET /api/ai/usage). */
export interface SchoolAiUsage {
  window_days: number;
  prices_configured: boolean;
  totals: { calls: number; cost: number; cache_hit_rate: number };
  by_feature: Array<{ feature: string; calls: number; cached: number; cache_hit_rate: number; degraded: number; cost: number }>;
  refusals: Array<{ feature: string; reason: string; calls: number }>;
  active_users: number;
  /** Busiest first. Ids are auth user ids; the portal names them from its roster. */
  by_actor: Array<{ actor_id: string; calls: number; last_at: string | null; top_feature: string | null; features?: Array<{ feature: string; calls: number }> }>;
  note?: string;
}

/** What a school has sent on one outbound channel (GET /api/comm/outbound/usage). */
export interface ChannelUsage {
  channel: string;
  /** True only when this server can actually send on the channel. */
  configured: boolean;
  sender_id: string | null;
  provider: string | null;
  /** WhatsApp only: a written message goes out as an approved template (its one
   *  body parameter is the text) or as a plain text message. */
  message_mode?: "template" | "text" | null;
  template_name?: string | null;
  all_time: { messages: number; recipients: number; delivered: number };
  this_month: { messages: number; recipients: number; delivered: number };
  by_status: Record<string, number>;
}

/** A certificate as a student or parent sees it: the school's printed document. */
export interface CertificateCopy {
  html: string;
  document_no: string;
  revoked: boolean;
  /** The school's name as this certificate was issued under. */
  issued_school?: string | null;
  /** Today's name, only when the school has been renamed since (Parent BUG-105, BUG-109). */
  current_school?: string | null;
}

export type ApaarState = "ok" | "missing" | "invalid" | "duplicate";

/** A student's APAAR ID and what the UDISE+ portal needs to generate one. Aadhaar only ever as its last four digits. */
export type ApaarStudent = {
  id: string; name: string; admission_no: string | null; group: string | null; group_id: string | null; gender: string | null;
  date_of_birth: string | null; apaar: string | null; state: ApaarState; consent_on: string | null; pen: string | null;
  aadhaar_last4: string | null; father: string | null; mother: string | null; category: string | null;
};

export type ApaarCoverage = {
  summary: { students: number; ok: number; missing: number; problem: number; consent: number; coverage_pct: number | null };
  groups: Array<{ group_id: string | null; group: string; students: number; ok: number; missing: number; problem: number; consent: number }>;
  students: ApaarStudent[];
};

export type ApaarImportResult = {
  to_update: Array<{ student_id: string; admission_no: string; name: string; apaar: string; replaces: string | null }>;
  unchanged: number; problems: string[]; problem_count: number; committed: boolean;
};

/** One teacher on one subject in one section (teaching_assignments). */
export interface TeachingAssignment {
  id: string;
  section_id: string;
  subject_id: string;
  staff_id: string;
  staff_name: string | null;
  role: "primary" | "co-teacher" | "lab";
  periods_per_week: number | null;
  from_date: string | null;
  subject?: string;
}

/** A class's sections x subjects, with the current teachers of each cell. */
export interface TeachingGrid {
  class: { id: string; name: string };
  sections: Array<{ id: string; name: string; class_teacher_id: string | null; class_teacher: string | null }>;
  /** The school keeps one subject list for every class (not one per class). */
  school_wide_subjects: boolean;
  /** `taught`: the class takes it (its own subject, or one already assigned / timetabled here). */
  subjects: Array<{ id: string; name: string; code: string | null; taught: boolean }>;
  /** Keyed `${section_id}:${subject_id}`; primary first. */
  cells: Record<string, TeachingAssignment[]>;
  /** Cells with no subject teacher. */
  unassigned: number;
}

/** A teacher's own teaching, one row per section and subject. */
export interface MyTeachingAssignment {
  id: string;
  section_id: string;
  subject_id: string;
  role: string;
  periods_per_week: number | null;
  subject: string;
  section: string;
  class_id: string;
  class_name: string;
}

/** Old name-based subject-mapping rows that did not become assignments. */
export interface UnmatchedMapping {
  id: string;
  employee: string | null;
  class_name: string;
  section: string | null;
  subjects: string[];
  problems: string[];
}

/** A section's class teacher and every subject it is taught, with teachers. */
export interface SectionTeachers {
  section_id: string | null;
  class_label: string | null;
  class_teacher: { staff_id: string; name: string; user_id: string | null } | null;
  subjects: Array<{
    subject_id: string;
    subject: string;
    periods_per_week: number | null;
    teachers: Array<{ staff_id: string; name: string; role: string; user_id: string | null }>;
  }>;
}

/** The student roster's filters (GET /api/erp/students). */
export interface StudentListFilter {
  academic_year_id?: string;
  class_id?: string;
  section_id?: string;
  status?: string;
  gender?: string;
  q?: string;
}

/** The staff roster's filters (GET /api/erp/staff). */
export interface StaffListFilter {
  department?: string;
  designation?: string;
  category?: string;
  status?: string;
  q?: string;
}

export interface BulkDeleteResult {
  affected: number;
  skipped: number;
}
