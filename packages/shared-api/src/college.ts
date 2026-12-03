/** The college's academic structure: departments, programmes and branches, batches and semesters. */

export type ProgrammeLevel = "ug" | "pg" | "diploma" | "certificate" | "phd";

export interface CollegeDepartment {
  id: string;
  name: string;
  code: string;
  description: string | null;
  active: boolean;
  hod_staff_id: string | null;
  hod: string | null;
  programmes: number;
}

export interface CollegeBranch {
  id: string;
  name: string;
  code: string;
  intake: number | null;
  active: boolean;
}

export interface CollegeProgramme {
  id: string;
  name: string;
  code: string;
  level: ProgrammeLevel;
  degree: string | null;
  duration_years: number;
  total_semesters: number;
  intake: number | null;
  regulation: string | null;
  active: boolean;
  department_id: string | null;
  department: string | null;
  active_batches: number;
  students: number;
  branches: CollegeBranch[];
}

export interface CollegeBatch {
  id: string;
  programme_id: string;
  programme: string;
  programme_code: string;
  name: string;
  start_year: number;
  end_year: number;
  current_semester: number;
  total_semesters: number;
  status: "active" | "graduated" | "closed";
  students: number;
}

export interface CollegeOverview {
  departments: number;
  programmes: number;
  batches: number;
  students: number;
  unassigned: number;
}

export type CourseKind = "core" | "elective" | "lab" | "project" | "audit";

export interface CourseComponent {
  id: string;
  name: string;
  part: "internal" | "external";
  max_marks: number;
  /** Marks of the course this component is worth. */
  weightage: number;
  position: number;
}

export interface CollegeCourse {
  id: string;
  programme_id: string;
  programme: string;
  branch_id: string | null;
  branch: string | null;
  department_id: string | null;
  semester_no: number;
  code: string;
  title: string;
  kind: CourseKind;
  elective_group: string | null;
  credits: number;
  lecture_hours: number;
  tutorial_hours: number;
  practical_hours: number;
  internal_max: number;
  external_max: number;
  internal_pass: number;
  external_pass: number;
  total_pass_pct: number;
  active: boolean;
  components: CourseComponent[];
}

export type CollegeCourseInput = Omit<CollegeCourse, "id" | "programme" | "branch" | "components">;

export interface CollegeRegistrationGrid {
  batch: string;
  semester_no: number;
  courses: CollegeCourse[];
  students: Array<{
    student_id: string; name: string; admission_no: string | null; university_reg_no: string | null; branch: string | null;
    registrations: Record<string, { id: string; attempt: number; kind: "regular" | "backlog"; status: "registered" | "dropped"; has_marks: boolean }>;
  }>;
}

export interface CollegeMarkSheet {
  course: CollegeCourse;
  students: Array<{
    registration_id: string; student_id: string; name: string; admission_no: string | null; university_reg_no: string | null;
    attempt: number; kind: "regular" | "backlog"; marks: Record<string, { marks: number | null; absent: boolean }>;
    attendance: CourseAttendance | null;
    /** Set once this result is published: the marks are then locked. */
    result_published_at: string | null;
  }>;
}

export interface CourseResult {
  internal: number;
  external: number;
  total: number;
  percent: number;
  grade: string;
  grade_point: number;
  passed: boolean;
  reason: string | null;
  published: boolean;
}

export interface CourseAttempt {
  registration_id: string;
  course_id: string;
  code: string;
  title: string;
  credits: number;
  kind: CourseKind;
  attempt: number;
  attempt_kind: "regular" | "backlog";
  result: CourseResult | null;
}

export interface AcademicRecord {
  semesters: Array<{ semester_no: number; courses: CourseAttempt[]; sgpa: number | null; credits_registered: number; credits_earned: number }>;
  cgpa: number | null;
  credits_earned: number;
  backlogs: Array<{ course_id: string; code: string; title: string; semester_no: number; attempts: number }>;
}

export interface CollegeStudentHead {
  name: string;
  admission_no: string | null;
  university_reg_no: string | null;
  batch: string | null;
  programme: string | null;
  branch: string | null;
}

/** A student's record with whose it is, as the grade card shows it. */
export type StudentAcademicRecord = AcademicRecord & { student: CollegeStudentHead };

export interface BatchResults {
  batch: string;
  semester_no: number;
  processed: number;
  published: number;
  average_sgpa: number | null;
  all_clear: number;
  students: Array<{
    student_id: string; name: string; admission_no: string | null; university_reg_no: string | null; courses: CourseAttempt[];
    sgpa: number | null; cgpa: number | null; credits_registered: number; credits_earned: number; backlogs: AcademicRecord["backlogs"];
  }>;
}

/** Where a student stands against the minimum-attendance rule in one course. */
export type AttendanceStanding = "none" | "ok" | "condoned" | "condonable" | "detained" | "exempt";

export interface AttendanceRule {
  minimum: number;
  condonable_from: number;
  enforce: boolean;
}

export interface CourseAttendance {
  held: number;
  attended: number;
  percent: number | null;
  status: AttendanceStanding;
  condoned_reason?: string | null;
  /** True when the rule keeps the student from the end-semester exam. */
  blocked: boolean;
}

export type ClassMark = "present" | "absent" | "duty";

export interface CollegeClass {
  id: string;
  held_on: string;
  slot: number;
  hours: number;
  topic: string | null;
  present: number;
  absent: number;
  duty: number;
}

export interface CollegeClassRegister {
  course: { id: string; code: string; title: string };
  batch: string;
  class: { id: string; held_on: string; slot: number; hours: number; topic: string | null } | null;
  students: Array<{
    registration_id: string; student_id: string; name: string; admission_no: string | null; university_reg_no: string | null;
    kind: "regular" | "backlog"; status: ClassMark | null; attendance: CourseAttendance | null;
  }>;
}

export interface BatchAttendance {
  batch: string;
  semester_no: number;
  rule: AttendanceRule;
  courses: Array<{ id: string; code: string; title: string; classes: number; hours: number }>;
  students: Array<{
    student_id: string; name: string; admission_no: string | null; university_reg_no: string | null;
    courses: Record<string, CourseAttendance & { registration_id: string }>;
  }>;
  short: number;
}

export interface SemesterAttendance {
  semester_no: number | null;
  rule: AttendanceRule;
  courses: Array<CourseAttendance & { code: string; title: string }>;
}

/** One fee head's price in a semester; "batch" when the batch has its own price, else the programme's. */
export interface SemesterFeeLine {
  component_id: string;
  component: string;
  amount: number;
  source: "programme" | "batch";
}

export interface SemesterFeePlan {
  programme: { id: string; name: string; code: string; total_semesters: number };
  batch_id: string | null;
  components: Array<{ id: string; code: string; name: string }>;
  semesters: Array<{ semester_no: number; total: number; lines: SemesterFeeLine[] }>;
}

export interface SemesterFeeInvoice {
  invoice_no: string | null;
  amount: number;
  paid: number;
  status: string;
}

export interface SemesterBilling {
  batch: string;
  programme: string;
  semester_no: number;
  period: string;
  fee: SemesterFeeLine[];
  students: Array<{
    student_id: string; name: string; admission_no: string | null; university_reg_no: string | null;
    gross: number; concession: number; tax: number; net: number; invoice: SemesterFeeInvoice | null;
  }>;
  to_bill: number;
  total: number;
  already_billed: number;
}

export interface SemesterDues {
  batch: string;
  programme: string;
  current_semester: number;
  total_semesters: number;
  students: Array<{
    student_id: string; name: string; admission_no: string | null; university_reg_no: string | null;
    semesters: Record<string, { invoice_no: string | null; billed: number; paid: number; balance: number; status: string; due_date: string | null }>;
    billed: number; paid: number; balance: number;
  }>;
  outstanding: number;
  collected: number;
}

/** Who teaches a course to each running batch of its programme. */
export interface CourseTeachersByBatch {
  batch_id: string;
  batch: string;
  current_semester: number;
  teachers: Array<{ id: string; name: string }>;
}

/** A course a teacher teaches to a batch. */
export interface TeachingCourse {
  course_id: string;
  code: string;
  title: string;
  semester_no: number;
  credits: number;
  kind: CourseKind;
  batch_id: string;
  batch: string;
  programme: string;
  /** The batch is in this course's semester now. */
  current: boolean;
  students: number;
  classes: number;
}

export interface ProgressionRule {
  /** The most failed courses a student may carry into the next year (ATKT). */
  max_backlogs: number;
  /** Checked when the batch moves into a new year, or at every semester. */
  check: "year" | "semester";
}

export type ProgressionStatus = "clear" | "atkt" | "over_limit" | "detained";

export interface BatchProgression {
  batch: string;
  current_semester: number;
  total_semesters: number;
  rule: ProgressionRule;
  applies_now: boolean;
  students: Array<{
    student_id: string; name: string; admission_no: string | null; university_reg_no: string | null; status: ProgressionStatus;
    cgpa: number | null; backlogs: Array<{ code: string; title: string; semester_no: number }>;
  }>;
  counts: Record<ProgressionStatus, number>;
  /** Processed results of the batch not yet published; Detain waits for them. */
  unpublished: number;
}

export interface SupplementaryCandidate {
  course_id: string; code: string; title: string; semester_no: number; programme: string;
  /** Failed and not yet registered for another attempt. */
  outstanding: number;
  /** Registered for their next attempt, result still to come. */
  registered: number;
}

export interface SupplementaryExam {
  id: string; session: string; course_id: string; code: string; title: string; programme: string;
  exam_date: string; start_time: string | null; end_time: string | null; venue: string | null;
  registered?: number;
}

export type ExaminerRole = "paper_setter" | "internal_examiner" | "external_examiner" | "evaluator" | "moderator";
export type ExaminerStatus = "invited" | "accepted" | "declined" | "completed";

/** One exam appointment for a course in a session: a staff member, or an examiner from outside. */
export interface CollegeExaminer {
  id: string; session: string; course_id: string; code: string; title: string; semester_no: number; programme: string;
  role: ExaminerRole; role_label: string; staff_id: string | null; name: string; external: boolean;
  institution: string | null; email: string | null; phone: string | null; status: ExaminerStatus; fee: number | null; notes: string | null;
}

export interface ExaminerAppointmentInput {
  session: string; course_id: string; role: ExaminerRole; staff_id?: string | null;
  external?: { name: string; institution?: string | null; email?: string | null; phone?: string | null } | null;
  fee?: number | null; notes?: string | null;
}

export interface PlacementCompany {
  id: string; name: string; sector: string | null; website: string | null; contact_name: string | null; contact_email: string | null;
  contact_phone: string | null; notes: string | null; drives: number; hires: number;
}
export type PlacementCompanyInput = Omit<PlacementCompany, "id" | "drives" | "hires">;

export type DriveStatus = "open" | "closed" | "completed";
export interface PlacementDrive {
  id: string; company_id: string; company: string; sector: string | null; role: string; ctc_lpa: number | null; location: string | null;
  drive_date: string | null; apply_by: string | null; min_cgpa: number | null; max_backlogs: number | null; programme_ids: string[];
  description: string | null; status: DriveStatus; applicants: number; selected: number;
}
export interface PlacementDriveInput {
  company_id: string; role: string; ctc_lpa: number | null; location: string | null; drive_date: string | null; apply_by: string | null;
  min_cgpa: number | null; max_backlogs: number | null; programme_ids: string[]; description: string | null; status: DriveStatus;
}

export type ApplicationStatus = "applied" | "shortlisted" | "selected" | "rejected" | "withdrawn";
export interface PlacementApplication {
  id: string; student_id: string; name: string; admission_no: string | null; university_reg_no: string | null; batch: string | null; programme: string | null;
  cgpa: number | null; backlogs: number; status: ApplicationStatus; offer_ctc_lpa: number | null; remarks: string | null; applied_on: string;
}

export interface PlacementReport {
  batches: Array<{ batch_id: string; batch: string; programme: string; status: string; students: number; placed: number; placed_pct: number | null;
    offers: number; highest_lpa: number | null; average_lpa: number | null; median_lpa: number | null }>;
  companies: Array<{ company: string; offers: number }>;
}

export interface MyPlacements {
  me: { cgpa?: number | null; backlogs?: number; programme?: string; batch?: string };
  drives: Array<PlacementDrive & { eligible: boolean; reason: string | null;
    application: { id: string; status: ApplicationStatus; offer_ctc_lpa: number | null } | null }>;
}

export type GrievanceStatus = "submitted" | "under_review" | "resolved" | "rejected" | "appealed" | "closed";

export interface GrievanceUpdate {
  by: string | null;
  by_role: "student" | "committee";
  message: string | null;
  status: GrievanceStatus | null;
  at: string;
}

/** A student's grievance, with its conversation when read on its own. */
export interface CollegeGrievance {
  id: string; ref_no: string; student_id: string; student: string; admission_no: string | null; programme: string | null; batch: string | null;
  category: string; category_label: string; subject: string; description: string; status: GrievanceStatus;
  assigned_staff_id: string | null; assigned_to: string | null; due_on: string; overdue: boolean; resolution: string | null;
  appeal_reason: string | null; lodged_on: string; resolved_on: string | null; days_open: number; updates: GrievanceUpdate[] | null;
}

export interface GrievanceSettings {
  committee_staff_ids: string[];
  response_days: number;
  committee: Array<{ id: string; name: string }>;
  categories: Array<{ key: string; label: string }>;
}

export interface GrievanceReport {
  received: number; open: number; overdue: number; resolved: number; rejected: number; closed: number; appealed: number;
  average_days: number | null; by_category: Array<{ category: string; count: number }>;
}

export type GrievanceAction = "acknowledge" | "assign" | "resolve" | "reject";

export type AlumniOccupation = "employed" | "higher_studies" | "business" | "other";

export interface CollegeAlumnus {
  student_id: string; name: string; admission_no: string | null; university_reg_no: string | null; batch_id: string; batch: string;
  graduated: number; programme: string; email: string | null; phone: string | null; city: string | null; occupation: AlumniOccupation | null;
  occupation_label: string | null; organisation: string | null; designation: string | null; linkedin: string | null; consent: boolean;
  updated_by_self: boolean; can_sign_in: boolean; updated_on: string | null;
}

export interface AlumnusInput {
  email: string | null; phone: string | null; city: string | null; occupation: AlumniOccupation | null; organisation: string | null;
  designation: string | null; linkedin: string | null; consent: boolean;
}

export interface AlumniDirectory {
  alumni: CollegeAlumnus[];
  batches: Array<{ id: string; name: string }>;
  summary: { alumni: number; known: number; consent: number } & Record<AlumniOccupation, number>;
}

export type BloomLevel = "remember" | "understand" | "apply" | "analyse" | "evaluate" | "create";

export interface ProgrammeOutcome { id: string; kind: "PO" | "PSO"; code: string; statement: string }
export interface CourseOutcome { id: string; code: string; statement: string; bloom: BloomLevel | null }

export interface CourseObe {
  course: { id: string; code: string; title: string; programme_id: string; semester_no: number };
  outcomes: CourseOutcome[];
  programme_outcomes: ProgrammeOutcome[];
  matrix: Array<{ co_id: string; po_id: string; strength: 1 | 2 | 3 }>;
  components: Array<{ id: string; name: string; part: "internal" | "external"; max_marks: number; co_ids: string[] }>;
}

export interface ObeSettings { target_pct: number; levels: [number, number, number] }

export interface ObeAttainment {
  batch: string;
  semester_no: number | null;
  settings: ObeSettings;
  courses: Array<{
    course_id: string; code: string; title: string; semester_no: number; students: number; course_level: number | null;
    outcomes: Array<CourseOutcome & { assessed_by: string[]; students: number; achieved: number; percent: number | null; level: number | null }>;
  }>;
  programme_outcomes: Array<ProgrammeOutcome & { attainment: number | null; courses: number }>;
}

export interface NaacMetric {
  code: string; title: string; kind: "auto" | "manual"; unit: string; value: number | string | null;
  /** Where a worked-out figure came from. */
  source?: string;
  notes?: string | null; evidence_url?: string | null; updated_on?: string | null;
}

export interface NaacReport {
  year: string; from: string; to: string; years: string[];
  criteria: Array<{ criterion: string; title: string; metrics: NaacMetric[] }>;
  filled: number; total: number;
}

export interface IqacMeeting {
  id: string; held_on: string; title: string; agenda: string | null; minutes: string | null; actions: string | null; attendees: number | null;
}
export type IqacMeetingInput = Omit<IqacMeeting, "id">;

export interface AisheProfile {
  aishe_code: string | null; institution_type: string | null; management: string | null; affiliating_university: string | null;
  established_year: number | null; address: string | null; district: string | null; state: string | null; pin: string | null;
}

type GenderCount = { male: number; female: number; other: number; unspecified: number };

/** What the ERP holds for the AISHE return: a readiness view, not a submission. */
export interface AisheReadiness {
  year: string; from: string; to: string; profile: AisheProfile; missing_profile: string[];
  blocks: Array<{ key: string; label: string; status: "available" | "partial" | "missing"; note: string }>;
  blocks_available: number; blocks_total: number; students_on_roll: number;
  enrolment: Array<GenderCount & { programme: string; level: string; year_of_study: number; total: number }>;
  category: Array<GenderCount & { category: string }>;
  minority: Array<GenderCount & { group: string }>;
  foreign: Array<{ country: string; students: number }>;
  results: Array<{ programme: string; appeared: number; passed: number; passed_60: number; female_appeared: number; female_passed: number }>;
  teaching_staff: Array<GenderCount & { designation: string }>;
  non_teaching_staff: GenderCount;
  infrastructure: { hostel_rooms: number; library_titles: number; library_volumes: number };
  finance: { fees_billed: number; fees_collected: number; capital_works: number };
  disclaimer: string;
}

/** One campus in a trust's group fee view. */
export interface GroupCampus {
  school_id: string; name: string; city: string | null; kind: "school" | "college"; role: string; students: number;
  billed: number; collected: number; concession: number; outstanding: number; overdue: number; overdue_invoices: number;
  collection_rate: number | null; per_student_collected: number | null; by_month: number[];
}

export interface GroupFees {
  from: string; to: string; months: string[]; campuses: GroupCampus[]; by_month: number[];
  total: { billed: number; collected: number; concession: number; outstanding: number; overdue: number; students: number; collection_rate: number | null };
}
