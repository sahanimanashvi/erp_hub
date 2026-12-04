/** Typed endpoint wrappers over the gateway. */
import { apiBaseUrl, apiFetch, ApiClientError, getAccessToken } from "./client";
import { fetchAllPages } from "./paging";
import type { SchoolHours } from "./school-hours";
import type { ClassAttendee, ClassJoin, ClassRole, ClassroomConfig, OnlineClassInput, OnlineClassRow } from "./online-class";
import type { BatchResults, CollegeBatch, CollegeCourse, CollegeCourseInput, CollegeDepartment, CollegeMarkSheet, CollegeOverview, CollegeProgramme, CollegeRegistrationGrid, CourseComponent, ProgrammeLevel, StudentAcademicRecord, AttendanceRule, BatchAttendance, ClassMark, CollegeClass, CollegeClassRegister, CourseAttendance, SemesterAttendance, SemesterBilling, SemesterDues, SemesterFeePlan, CourseTeachersByBatch, TeachingCourse, BatchProgression, ProgressionRule, SupplementaryCandidate, SupplementaryExam, CollegeExaminer, ExaminerAppointmentInput, ExaminerStatus, PlacementCompany, PlacementCompanyInput, PlacementDrive, PlacementDriveInput, PlacementApplication, PlacementReport, MyPlacements, CollegeGrievance, GrievanceAction, GrievanceReport, GrievanceSettings, AlumniDirectory, AlumniOccupation, AlumnusInput, CollegeAlumnus, BloomLevel, CourseObe, ObeAttainment, ObeSettings, ProgrammeOutcome, IqacMeeting, IqacMeetingInput, NaacReport, AisheProfile, AisheReadiness, GroupFees } from "./college";
import type { BudgetReport, CapexInput, CapexItem, CapexPlan } from "./budget";
import type { StaffOfficeAccess } from "./privileges";
import type { SchoolNewsletter } from "./newsletters";
import type { DiaryEntry } from "./diary";
import type { BusAlert, DriverBoard, DriverPingResult, DriverRoute } from "./transport-driver";
import type { ChildAttendanceMonth, PeriodAttendanceReport, PeriodSheet, PeriodSlot, PeriodStatus, StudentSubjectAttendance } from "./period-attendance";
import type { ContentContext, ContentSuggestions, ContextSubject, LibraryAdminFile, LibraryBoard, LibraryChapterContent, LibrarySubject, LibrarySyllabus, SubjectMapping } from "./content-library";
import type { ExamAnalysis, ExamAwardsResult, MarksImportResult, MeritList } from "./exams-extra";
import type { ChildAssignmentGrades, StudentDocument, StudentDocumentInput, StudentDocumentRegister, StudentDocStatus, StudentFeeDues, StudentPortfolio } from "./students-extra";
import type { GatePass, GatePassInput, GatePassKind, GatePassList, HostelBillingPreview, HostelComplaint, HostelComplaintCategory, HostelComplaintPriority, HostelComplaintStatus, HostelDues, HostelMenuEntry, HostelMessDay, HostelRegistration, HostelRegistrationCandidate, HostelRegistrationInput, HostelRegistrationList, HostelResident, HostelRoomInput, HostelRooms, HostelSummary } from "./hostel";
import type { AdvanceDiscountOffer, ChequeRegister, FeeCheque, FeeDayBook, GstReport, ImprestAccount, ImprestStatement, InvoiceDocument, PayMethod, ReceiptDocument } from "./fees-extra";
import type { BalanceSheet, DayBook, IncomeExpenditure, JournalEntry, JournalEntryInput, LedgerAccount, LedgerAccountInput, LedgerStatement, OwnerClassStudents, OwnerDashboard, Reconciliation, TallyImportResult, TrialBalance, VoucherType } from "./ledger";
import type {
  AcademicYear,
  AdmissionAnalytics,
  AdmissionCampaign,
  AdmissionPayment,
  AdmissionPaymentKind,
  AdmissionPaymentList,
  AdmissionSeats,
  SettlementLine,
  StaffExit,
  StaffExitKind,
  StaffTransfer,
  IncrementDue,
  PayScale,
  SalaryComponents,
  SalaryRevision,
  ArrearsMonth,
  PayrollDetails,
  PayrollFile,
  PayrollLopRow,
  StructurePayPreview,
  PayrollPreviewIn,
  PayrollRegister,
  Catchment,
  FeeEstimate,
  CustomField,
  CustomFieldEntity,
  CustomFieldInput,
  DocumentIssueInput,
  DocumentTemplate,
  DocumentTemplateInput,
  DocumentTypeInfo,
  DocumentVariable,
  DocumentVersion,
  DocumentVersionInput,
  Enrollment,
  EnrollmentInput,
  FeeComponent,
  FeeComponentInput,
  FeeConcession,
  FeeConcessionInput,
  FeeRefund,
  FeeStructure,
  FeeStructureInput,
  GenerateInvoicesInput,
  GenerateInvoicesResult,
  IssuedDocument,
  LateFeeRunResult,
  NumberingRule,
  NumberingRuleInput,
  PromotionPlan,
  PromotionResult,
  RenderPreview,
  Stream,
  StreamInput,
  StudentConcession,
  StudentFeeSummary,
  SearchResults,
  SetupCompleteness,

  AiConversation,
  AiDocument,
  AiMessage,
  AiReport,
  AnalyticsAcademic,
  AnalyticsFinance,
  AnalyticsOverview,
  Announcement,
  AttendanceSummary,
  AuditEntry,
  GrantsResult,
  MemberCreateBody,
  ModuleAccess,
  PermissionLock,
  RbacCatalog,
  ReportAuditEntry,
  ReportCatalog,
  ReportJob,
  ReportResult,
  ReportSchedule,
  ReportScheduleCreate,
  ReportTemplate,
  SiteMedia,
  SiteMediaUpload,
  SitePage,
  SitePageCreate,
  SiteSettings,
  SiteSectionType,
  SiteTemplate,
  SiteTemplateDetail,
  RichMember,
  RoleMatrix,
  SchoolRole,
  Assignment,
  CollectionSummary,
  CommConversation,
  MessageReport,
  MessageReportReason,
  CommMessage,
  Course,
  Exam,
  ExamResult,
  FeeItem,
  AdmissionApplication,
  AdmissionSummary,
  Certificate,
  CertificateSummary,
  ExamRecord,
  ExamsSummary,
  ExamPaper,
  ExamPaperInput,
  ExamPaperMarks,
  GradeRow,
  RouteTracking,
  StudentLeaveRequest,
  RatingCategory,
  StudentRatingCard,
  TransportPing,
  ChildBusTracking,
  GpsStatus,
  ExamAttendanceSheet,
  GradingScheme,
  HallTicket,
  CertificateCopy,
  ChannelUsage,
  ReportCardIssueInput,
  SchoolAiUsage,
  ReportCardIssueResult,
  ReportCardPublications,
  SectionReportCards,
  StudentResult,
  HomeworkAnswer,
  HomeworkAttachment,
  HomeworkPublishStatus,
  HomeworkQuestion,
  HomeworkSubmission,
  HomeworkSummary,
  HomeworkTask,
  Invoice,
  MyHomeworkTask,
  StudentHomeworkRow,
  OnlineExam,
  OnlineExamSummary,
  ExamQuestion,
  ExamResultRow,
  StudentExamRow,
  TakeExam,
  ExamAttempt,
  ActivityLog,
  LeaveBalance,
  LeaveRequest,
  Lesson,
  Membership,
  PayrollRun,
  Payslip,
  PayrollPreview,
  StaffHrSummary,
  MigrationActivity,
  MigrationBatch,
  MigrationBatchImpact,
  MigrationRow,
  MigrationSummary,
  MyMembership,
  Notification,
  OutboundMessage,
  ParentLoginCreated,
  ParentLoginRow,
  StudentLoginCreated,
  House,
  HouseInput,
  Page,
  PaymentTxn,
  PaymentTransaction,
  Receipt,
  PaymentOrder,
  PtmMeeting,
  TransportRoute,
  LibraryBook,
  LibraryLoan,
  FeeSubmission,
  PlatformOverview,
  PlatformStats,
  ProviderInfo,
  AiPolicy,
  School,
  SchoolProfileSeed,
  SchoolSetting,
  ScopedToken,
  ImpersonationSession,
  GuardianRecord,
  SchoolClass,
  Section,
  SetupAuditEntry,
  StaffRecord,
  StudentRecord,
  StudentSelfProfile,
  StudentRecordEntry,
  StudentRecordAttachment,
  CourseMaterial,
  Subject,
  SubjectScore,
  Submission,
  TimetableSlot,
  TokenPair,
  TutorAnswer,
  TutorBooking,
  TutorProfile,
  TutorReview,
  UserOut,
  UdiseReadiness,
  ApaarCoverage,
  ApaarImportResult,
  ApaarStudent,
  TeacherFeedback,
  TeacherFeedbackCategory,
  TeacherFeedbackSummary,
  ClassYearDetail,
  CalendarEntry,
  Holiday,
  TrialQuota,
  AiGenerateRequest,
  AiGenerateResult,
  TeachingAssignment, TeachingGrid, MyTeachingAssignment, UnmatchedMapping, SectionTeachers,
  StudentListFilter,
  StaffListFilter,
  BulkDeleteResult,
  TransportRequest,
} from "./types";

export interface CourseInput {
  title: string;
  description?: string;
  section_id?: string;
  subject_id?: string;
  teacher_id?: string;
}
export interface LessonInput {
  title: string;
  content_type?: string;
  body?: string;
  content_url?: string;
  is_published?: boolean;
  position?: number;
}
export interface AssignmentInput {
  title: string;
  description?: string;
  due_date?: string;
  max_points?: number;
}
export interface ExamInput {
  title: string;
  course_id?: string;
  subject_id?: string;
  exam_type?: string;
  exam_date?: string;
  max_marks?: number;
  /** The cohort the sheet is for. Sending it is what makes the sheet findable
   *  again and what the API checks a result's student against. */
  section_id?: string;
  class_id?: string;
}
export interface ExamResultInput {
  student_id: string;
  /** Omitted for an absentee — a zero is a score, and a child who never sat the
   *  paper did not score nothing. Send exactly one of this and `is_absent`. */
  marks_obtained?: number | null;
  is_absent?: boolean;
  grade_letter?: string;
  remarks?: string;
}

// ---- Auth ----
/** A list filter as a query string: blank values left out, limit/offset defaulted. */
function listQuery(f: object): string {
  const qs = new URLSearchParams();
  const v = f as Record<string, string | number | null | undefined>;
  qs.set("limit", String(v.limit ?? 50));
  qs.set("offset", String(v.offset ?? 0));
  for (const [k2, val] of Object.entries(v)) {
    if (k2 === "limit" || k2 === "offset" || val === undefined || val === null || val === "") continue;
    qs.set(k2, String(val));
  }
  return qs.toString();
}

export const api = {
  login: (email: string, password: string) =>
    apiFetch<TokenPair>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  me: () => apiFetch<UserOut>("/api/auth/me"),

  /** Trade a refresh token for a fresh pair. The access token a portal holds
   *  lives 15 minutes; this is how a session outlives it without asking for the
   *  password again — the refresh token is good for a week and is rotated on
   *  every call, so the reply's `refresh_token` must replace the stored one.
   *
   *  `tokenOverride: null` deliberately: the current access token is expired by
   *  the time this runs, and sending it would only invite a 401 on the very call
   *  meant to cure one. The refresh token travels in the body instead, or is
   *  omitted entirely so auth-service reads it from the httpOnly cookie. */
  refreshTokens: (refresh_token?: string) =>
    apiFetch<TokenPair>("/api/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refresh_token }),
    }, null),

  /** Sign out. Pass the stored refresh token so the server revokes it — without
   *  it the token stays valid for its full week after the user has signed out.
   *  (auth-service also accepts it from the httpOnly cookie, which is the
   *  fallback when a portal has no copy of its own.) */
  logout: (refresh_token?: string) =>
    apiFetch<{ message: string }>("/api/auth/logout", {
      method: "POST",
      body: JSON.stringify({ refresh_token }),
    }),
  // Change your own password (must be signed in). Requires the current password.
  changePassword: (body: { current_password: string; new_password: string }) =>
    apiFetch<{ message: string }>("/api/auth/change-password", {
      method: "POST", body: JSON.stringify(body),
    }),

  // ---- Tenancy ----
  myMemberships: () => apiFetch<MyMembership[]>("/api/tenancy/memberships/me"),

  // Public (no auth): resolve a school from its subdomain slug (e.g. "green-valley")
  // so a per-school subdomain can brand + scope its login screen.
  schoolBySlug: (slug: string) =>
    apiFetch<{ name: string; slug: string; status: string }>(
      `/api/tenancy/schools/by-slug/${encodeURIComponent(slug)}`,
    ),

  /** `identityToken` re-scopes that token without installing it as the app's
   *  token first. A renewal that installed the fresh identity token and then
   *  failed to re-scope it left every later call holding a token with no school
   *  or role, which the API answers with "Insufficient permissions". */
  switchContext: (school_id: string, role?: string, identityToken?: string) =>
    apiFetch<ScopedToken>("/api/tenancy/context/switch", {
      method: "POST",
      // Pass the chosen membership's role so the backend mints a token for that
      // exact role when the user holds several memberships in the same school.
      body: JSON.stringify(role ? { school_id, role } : { school_id }),
    }, identityToken),
  /** "Log in as" (principal only): a 30-minute session as one of the school's
   *  staff (staff record) or students (student record; student portal) - the
   *  server finds the login behind the record - or by
   *  login id. Recorded in the access log. */
  impersonateStaff: (who: { staff_id: string } | { student_id: string } | { user_id: string }) =>
    apiFetch<ImpersonationSession>("/api/tenancy/context/impersonate", {
      method: "POST",
      body: JSON.stringify(who),
    }),

  // ---- Online classes ----
  // The Zoom meeting is booked server-side on create; the client never sees a
  // credential and never invents a link.
  onlineClasses: () => apiFetch<OnlineClassRow[]>("/api/erp/online-classes"),
  createOnlineClass: (body: OnlineClassInput) =>
    apiFetch<OnlineClassRow>("/api/erp/online-classes", { method: "POST", body: JSON.stringify(body) }),
  updateOnlineClass: (id: string, body: Partial<OnlineClassInput>) =>
    apiFetch<OnlineClassRow>(`/api/erp/online-classes/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteOnlineClass: (id: string) =>
    apiFetch<void>(`/api/erp/online-classes/${id}`, { method: "DELETE" }),
  // ---- The live classroom ----
  classroomConfig: () => apiFetch<ClassroomConfig>("/api/erp/online-classes/classroom-config"),
  /** Start a class now, from a timetable period or a section (+ subject). */
  goLive: (body: { timetable_slot_id?: string; section_id?: string; subject_id?: string | null; title?: string; minutes?: number; record?: boolean }) =>
    apiFetch<OnlineClassRow>("/api/erp/online-classes/go-live", { method: "POST", body: JSON.stringify(body) }),
  classPlace: (id: string) =>
    apiFetch<{ class: OnlineClassRow; role: ClassRole; live_configured: boolean; recording_configured: boolean }>(`/api/erp/online-classes/${id}/me`),
  startClass: (id: string) =>
    apiFetch<OnlineClassRow>(`/api/erp/online-classes/${id}/start`, { method: "POST" }),
  joinClass: (id: string) =>
    apiFetch<ClassJoin>(`/api/erp/online-classes/${id}/join`, { method: "POST" }),
  endClass: (id: string, body: { board_material_id?: string | null } = {}) =>
    apiFetch<OnlineClassRow>(`/api/erp/online-classes/${id}/end`, { method: "POST", body: JSON.stringify(body) }),
  moderateClass: (id: string, body: { action: "mute" | "remove" | "lock" | "unlock"; identity?: string; track_sid?: string }) =>
    apiFetch<void>(`/api/erp/online-classes/${id}/moderate`, { method: "POST", body: JSON.stringify(body) }),
  classRecording: (id: string, action: "start" | "stop") =>
    apiFetch<OnlineClassRow>(`/api/erp/online-classes/${id}/recording/${action}`, { method: "POST" }),
  classRecordingLink: (id: string) =>
    apiFetch<{ url: string; expires_in: number }>(`/api/erp/online-classes/${id}/recording-link`),
  saveClassBoard: (id: string, state: unknown) =>
    apiFetch<void>(`/api/erp/online-classes/${id}/board`, { method: "PUT", body: JSON.stringify(state) }),
  classBoard: (id: string) => apiFetch<Record<string, unknown>>(`/api/erp/online-classes/${id}/board`),
  classAttendance: (id: string) =>
    apiFetch<ClassAttendee[]>(`/api/erp/online-classes/${id}/attendance`),

  // ---- ERP ----
  myStudentRecord: () => apiFetch<StudentRecord>("/api/erp/students/me"),
  // The same record plus the labels that hang off it — class, section, academic
  // year, class teacher, email, guardians. Those live behind staff-only routes
  // (/classes, /sections, /staff, /guardians), which is why the Profile page
  // used to hardcode them to a person who does not exist.
  myStudentProfile: () => apiFetch<StudentSelfProfile>("/api/erp/students/me/profile"),
  // The logged-in student's own class timetable (self-service, enriched).
  myTimetable: () => apiFetch<Array<{ day_of_week: number; period_no: number; start_time: string | null; end_time: string | null; subject: string | null; teacher: string | null; is_break?: boolean; label?: string | null; section: string }>>("/api/erp/timetable/mine"),
  // The logged-in student's own attendance history (self-service), most recent first.
  myAttendance: () => apiFetch<Array<{ date: string; status: "present" | "absent" | "late" }>>("/api/erp/attendance/mine"),
  /** The signed-in employee's own marked days, and the late / early entries the office logged. */
  myStaffAttendance: () =>
    apiFetch<{
      days: Array<{ date: string; status: "present" | "absent" | "late" }>;
      late_early: Array<{ date: string; type: string; time: string; reason: string; marked: string }>;
    }>("/api/erp/attendance/staff/mine"),

  // Withdraw attendance. Marking is an upsert, so without these a mark made on
  // the wrong day or for the wrong pupil could not be taken back.
  deleteAttendanceRecord: (recordId: string) =>
    apiFetch<void>(`/api/erp/attendance/${recordId}`, { method: "DELETE" }),
  deleteAttendanceForDay: (date: string, sectionId?: string) => {
    const p = new URLSearchParams({ date });
    if (sectionId) p.set("section_id", sectionId);
    return apiFetch<{ message: string }>(`/api/erp/attendance?${p.toString()}`, { method: "DELETE" });
  },

  // Student records: achievements / behaviour / discipline / medical / healthcare / activity.
  studentRecords: (kind: string, studentId?: string) =>
    apiFetch<StudentRecordEntry[]>(`/api/erp/student-records?kind=${kind}${studentId ? `&student_id=${studentId}` : ""}`),
  createStudentRecord: (body: {
    student_id: string; kind: string; title: string;
    category?: string | null; points?: number | null; occurred_on: string; note?: string | null;
    attachments?: StudentRecordAttachment[];
  }) => apiFetch<StudentRecordEntry>("/api/erp/student-records", { method: "POST", body: JSON.stringify(body) }),
  updateStudentRecord: (id: string, body: {
    title?: string; category?: string | null; points?: number | null; occurred_on?: string; note?: string | null;
    attachments?: StudentRecordAttachment[];
  }) => apiFetch<StudentRecordEntry>(`/api/erp/student-records/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteStudentRecord: (id: string) =>
    apiFetch<void>(`/api/erp/student-records/${id}`, { method: "DELETE" }),

  // ---- Which of the bank this school and this caller may see (ERP side) ----
  // The bank holds no school data, so the ERP answers "who is this, what do
  // they study" and the portal then asks the bank for the syllabus and notes.
  contentContext: () => apiFetch<ContentContext>("/api/erp/content-context"),
  /** Set the board the school teaches — what connects it to the bank. */
  setSchoolBoard: (board: string | null) =>
    apiFetch<{ board: string | null }>("/api/erp/content-context/board",
      { method: "PUT", body: JSON.stringify({ board: board ?? "" }) }),
  /** Say which bank subject one of the school's subjects is. */
  mapSubjectOffering: (subjectId: string, offering: string | null, subject?: string | null) =>
    apiFetch<ContextSubject>(`/api/erp/content-context/subjects/${subjectId}`,
      { method: "PUT", body: JSON.stringify({ offering: offering ?? "", subject: subject ?? "" }) }),
  /** Every subject in the school with the offering it probably is, for the mapping screen. */
  contentSuggestions: () =>
    apiFetch<ContentSuggestions>("/api/erp/content-context/suggestions"),
  /** Save many mappings at once. All or nothing: a 422 lists what it refused and changed nothing. */
  mapSubjectOfferings: (mappings: SubjectMapping[]) =>
    apiFetch<{ mapped: number; unmapped: number; board: string | null }>(
      "/api/erp/content-context/subjects",
      { method: "PUT", body: JSON.stringify({ mappings }) }),

  // ---- The shared content library (platform content bank, /api/content) ----
  // One syllabus index and one set of notes for every school on a board, so a
  // school enters neither. A school's OWN uploads are course materials, below.
  /** The boards the bank covers. */
  libraryBoards: () => apiFetch<{ boards: LibraryBoard[] }>("/api/content/library/boards"),
  /** The classes this board has chapters for. */
  libraryClasses: (board: string) =>
    apiFetch<{ board: string; classes: number[] }>(`/api/content/library/boards/${board}/classes`),
  /** The subjects covered for one board and class. */
  librarySubjects: (board: string, classLevel: number, lang = "en") =>
    apiFetch<{ board: string; class_level: number; subjects: LibrarySubject[] }>(
      `/api/content/library/boards/${board}/classes/${classLevel}/subjects?lang=${lang}`),
  /** One subject's chapters and topics. */
  librarySyllabus: (offering: string, lang = "en") =>
    apiFetch<LibrarySyllabus>(`/api/content/library/syllabus/${offering}?lang=${lang}`),
  /** A chapter's written notes and uploaded files; without a chapter, the subject-wide files. */
  libraryNotes: (offering: string, chapterId?: string | null, lang = "en") =>
    apiFetch<LibraryChapterContent>(
      `/api/content/library/notes?offering=${encodeURIComponent(offering)}` +
      `${chapterId ? `&chapter_id=${chapterId}` : ""}&lang=${lang}`),
  /** A file's bytes. They come through the API, so the bucket is never public. */
  libraryFile: async (id: string): Promise<Blob> => {
    const token = getAccessToken();
    const res = await fetch(`${apiBaseUrl()}/api/content/library/resources/${id}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: "include",
    });
    if (!res.ok) throw new ApiClientError(res.status, { code: "download_failed", message: "The file could not be downloaded" });
    return res.blob();
  },

  // Operator only — one bank serves every school, so only the platform fills it.
  libraryAdminFiles: (offering?: string) =>
    apiFetch<{ resources: LibraryAdminFile[] }>(
      `/api/content/library/admin/resources${offering ? `?offering=${encodeURIComponent(offering)}` : ""}`),
  // Files run to 40 MB: the 20 s default cut a slow upload off mid-way.
  libraryUpload: (form: FormData) =>
    apiFetch<{ id: string; created_at: string; size_bytes: number; mime: string }>(
      "/api/content/library/admin/resources", { method: "POST", body: form, timeoutMs: 300_000 }),
  libraryRetireFile: (id: string) =>
    apiFetch<{ retired: boolean }>(`/api/content/library/admin/resources/${id}`, { method: "DELETE" }),

  // ---- Course materials (study files uploaded per section) ----
  /** Study material shared with the logged-in student's own class. */
  myCourseMaterials: (category?: string) =>
    apiFetch<CourseMaterial[]>(`/api/erp/course-materials/mine${category ? `?category=${category}` : ""}`),
  /** The same, for one of a guardian's children. */
  childCourseMaterials: (childId: string, category?: string) =>
    apiFetch<CourseMaterial[]>(`/api/erp/guardians/me/children/${childId}/materials${category ? `?category=${category}` : ""}`),
  // `mineOnly` asks for just the caller's own uploads — what the teacher's
  // Lesson Plans and Resources screens mean by "yours". It is opt-in because
  // the principal's Courses screen reads the same endpoint and wants the
  // school's whole library.
  courseMaterials: (opts?: { sectionId?: string; subjectId?: string; category?: string; mineOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (opts?.sectionId) q.set("section_id", opts.sectionId);
    if (opts?.subjectId) q.set("subject_id", opts.subjectId);
    if (opts?.category) q.set("category", opts.category);
    if (opts?.mineOnly) q.set("mine_only", "true");
    const qs = q.toString();
    return apiFetch<CourseMaterial[]>(`/api/erp/course-materials${qs ? `?${qs}` : ""}`);
  },
  createCourseMaterial: (body: {
    section_id?: string | null; subject_id?: string | null; title: string;
    file_name: string; file_type: string; file_size?: number; file_data: string; category?: string;
    /** Notes only: off keeps it for the teacher and the AI tools, out of the class's view. */
    visible_to_students?: boolean; description?: string | null;
  }) => apiFetch<CourseMaterial>("/api/erp/course-materials", { method: "POST", body: JSON.stringify(body) }),
  /** Send a note to the AI again (after a failed read, or for an older note). */
  reindexCourseMaterial: (id: string) =>
    apiFetch<CourseMaterial>(`/api/erp/course-materials/${id}/reindex`, { method: "POST" }),
  courseMaterialFile: (id: string) =>
    apiFetch<{ file_name: string; file_type: string; file_data: string }>(`/api/erp/course-materials/${id}/file`),
  deleteCourseMaterial: (id: string) =>
    apiFetch<void>(`/api/erp/course-materials/${id}`, { method: "DELETE" }),
  // Rename a file (and re-file it under a different class or category) without
  // re-uploading it. There was no PATCH at all, so a mistyped title on a lesson
  // plan or a resource was permanent — the row offered Download and Delete, and
  // the only fix was to delete the file and upload it again.
  updateCourseMaterial: (
    id: string,
    body: {
      title?: string; section_id?: string | null; subject_id?: string | null; category?: string;
      visible_to_students?: boolean; description?: string | null;
    },
  ) =>
    apiFetch<CourseMaterial>(`/api/erp/course-materials/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  // Self-service edit of the caller's own staff record. Narrow on purpose:
  // designation, employee number and status are the office's record OF an
  // employee, not the employee's to set. Before this existed the profile
  // screen's Save Changes fired no request at all and still said "Profile
  // updated".
  updateMyStaffRecord: (body: {
    phone?: string | null;
    emergency_contact?: string | null;
    emergency_relation?: string | null;
  }) =>
    apiFetch<StaffRecord>("/api/erp/staff/me", { method: "PATCH", body: JSON.stringify(body) }),

  myStaffRecord: () => apiFetch<StaffRecord>("/api/erp/staff/me"),
  // The principal-portal (office) modules this employee's Designation grant opens.
  myOfficeAccess: () => apiFetch<StaffOfficeAccess>("/api/erp/staff/me/office-access"),
  myChildren: () => apiFetch<StudentRecord[]>("/api/erp/guardians/me/children"),
  // Parent self-service: a guardian reads their OWN child's data (verified server-side).
  childAttendance: (childId: string) =>
    apiFetch<Array<{ date: string; status: "present" | "absent" | "late" }>>(`/api/erp/guardians/me/children/${childId}/attendance`),
  /** A month of the child's school days: marked, not marked or a holiday, with the periods of each. */
  childAttendanceDays: (childId: string, month?: string) =>
    apiFetch<ChildAttendanceMonth>(`/api/erp/guardians/me/children/${childId}/attendance/days${month ? `?month=${month}` : ""}`),
  /** Marked homework and LMS course assignments, with their own count and average (Parent BUG-028). */
  childAssignmentGrades: (childId: string) =>
    apiFetch<ChildAssignmentGrades>(`/api/erp/guardians/me/children/${childId}/assignment-grades`),
  childHomework: (childId: string) =>
    apiFetch<Array<{ id: string; title: string; task_type: string; subject: string | null; description: string; due_date: string | null; status: string; submitted_at: string | null; is_late: boolean; reviewed: boolean; grade: string | null; feedback: string | null; attachments?: HomeworkAttachment[]; submitted_attachments?: HomeworkAttachment[] }>>(`/api/erp/guardians/me/children/${childId}/homework`),
  childFees: (childId: string) =>
    apiFetch<{ billed: number; paid: number; outstanding: number; invoices: Array<{ title: string; amount: number; amount_paid: number; status: string; due_date: string | null }> }>(`/api/erp/guardians/me/children/${childId}/fees`),
  /** The child's week. `breaks` adds the break rows (is_break, label as subject). */
  childTimetableWithBreaks: (childId: string) =>
    apiFetch<Array<{ day_of_week: number; period_no: number; start_time: string | null; end_time: string | null; subject: string | null; teacher: string | null; is_break?: boolean }>>(`/api/erp/guardians/me/children/${childId}/timetable?breaks=true`),
  childTimetable: (childId: string) =>
    apiFetch<Array<{ day_of_week: number; period_no: number; start_time: string | null; end_time: string | null; subject: string | null; teacher: string | null }>>(`/api/erp/guardians/me/children/${childId}/timetable`),
  childExams: (childId: string) =>
    apiFetch<Array<{ id: string; name: string; exam_type: string; start_date: string | null; end_date: string | null; result_status: string; results_published: boolean; instructions: string; papers: Array<{ subject: string; paper_date: string | null; start_time: string | null; end_time: string | null; room: string | null; max_marks: number }> }>>(`/api/erp/guardians/me/children/${childId}/exams`),
  /** A child's marks for one exam — empty until the school publishes them. */
  childExamResult: (childId: string, examId: string) =>
    apiFetch<{ exam: string; published: boolean; subjects: Array<{ subject: string; max_marks: number; pass_marks: number; marks_obtained: number | null; is_absent: boolean; grade_letter: string | null; remarks: string | null }>; total_marks?: number; total_max?: number; percentage?: number | null; graded_papers?: number; awaiting_papers?: number }>(`/api/erp/guardians/me/children/${childId}/exam-results/${examId}`),
  /** The signed-in guardian's own record — name, relation, phone, children. */
  myGuardianProfile: () =>
    apiFetch<{
      id: string; first_name: string; last_name: string | null; relation: string;
      phone: string | null; email: string | null;
      children: Array<{ id: string; name: string; admission_no: string | null }>;
    }>("/api/erp/guardians/me"),
  childGrades: (childId: string) =>
    apiFetch<GradeRow[]>(`/api/erp/guardians/me/children/${childId}/grades`),
  // Student self-service: their own exam results / gradebook.
  /** Every result behind a student's grades: formal exam marks from the ERP
   *  store merged with the teacher gradebook. `source` says which, and
   *  `marks_obtained` is null for an absentee. */
  myGrades: () => apiFetch<GradeRow[]>("/api/lms/my-grades"),
  // Staff-side: any one student's results (same shape) — powers report-card generation.
  resultsByStudent: (studentId: string) =>
    apiFetch<GradeRow[]>(`/api/lms/results/by-student/${studentId}`),

  // One section (≤ 100 rows, a single page) or — with no section — the WHOLE
  // school, walked page by page. The API refuses limit > 100, so a single
  // `?limit=100` request silently truncated a 361-student school to its first
  // 100 rows: the roster KPI, CSV export, promote / bulk-update / elective /
  // ID-print / hostel / transport screens all saw a third of the school.
  students: async (sectionId?: string): Promise<Page<StudentRecord>> => {
    if (sectionId) {
      return apiFetch<Page<StudentRecord>>(`/api/erp/students?limit=100&section_id=${sectionId}`);
    }
    // Was its own sequential walk of the table. fetchAllPages asks for the
    // remaining pages together, which is the whole difference on a big roll.
    const all = await fetchAllPages<StudentRecord>((limit, offset) =>
      apiFetch<Page<StudentRecord>>(`/api/erp/students?limit=${limit}&offset=${offset}`),
    );
    const items = all.items;
    const meta = all.meta;
    const total = meta?.total ?? items.length;
    return {
      items,
      meta: { total, limit: total, offset: 0, page: 1, pages: 1, has_next: false, has_prev: false },
    };
  },
  // Every student in the given sections, as one flat list.
  //
  // `students()` caps at 100 because the API's MAX_LIMIT is 100, so a page that
  // fetched the whole school and filtered client-side silently saw only the
  // first 100 rows — a 389-student school rendered Nursery through Class 2 and
  // reported every later class as empty. Filtering server-side per section
  // keeps each response well inside the cap (a section holds ~40) and returns
  // the complete roster regardless of school size.
  studentsInSections: async (sectionIds: string[]) => {
    if (!sectionIds.length) return [] as StudentRecord[];
    const pages = await Promise.all(sectionIds.map((id) => api.students(id)));
    return pages.flatMap((p) => p.items);
  },
  // The whole school, for the views that genuinely need every student (an
  // "All classes" day sheet, a school-wide report). Walks the pages rather than
  // asking for one big one, since the API refuses limit > 100 — so this is
  // ceil(total / 100) requests, not one truncated at 100.
  allStudents: async () => {
    const out: StudentRecord[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await apiFetch<Page<StudentRecord>>(
        `/api/erp/students?limit=100&offset=${offset}`,
      );
      out.push(...page.items);
      // Stop on the server's own signal; the offset ceiling is a backstop so a
      // malformed meta can never spin this into an infinite request loop.
      if (!page.meta?.has_next || page.items.length === 0 || offset >= 50_000) break;
    }
    return out;
  },
  // Server-side name / admission-no search (picker), and a single record by id.
  searchStudents: (q: string, limit = 50) =>
    apiFetch<Page<StudentRecord>>(`/api/erp/students?limit=${limit}&q=${encodeURIComponent(q)}`),
  student: (id: string) => apiFetch<StudentRecord>(`/api/erp/students/${id}`),
  /** One page of the roster under the list filters (all server-side, teacher-scoped). */
  studentsFiltered: (f: StudentListFilter & { limit?: number; offset?: number }) =>
    apiFetch<Page<StudentRecord>>(`/api/erp/students?${listQuery(f)}`),
  /** Delete the ticked students, or every one matching the filter (each is made inactive, records kept). */
  bulkDeleteStudents: (body: { ids?: string[]; all_matching?: boolean; filter?: StudentListFilter }) =>
    apiFetch<BulkDeleteResult>("/api/erp/students/bulk-delete", { method: "POST", body: JSON.stringify(body) }),
  studentsPage: (limit = 100, offset = 0) =>
    apiFetch<Page<StudentRecord>>(`/api/erp/students?limit=${limit}&offset=${offset}`),
  studentGuardians: (studentId: string) =>
    apiFetch<Omit<GuardianRecord, "students">[]>(`/api/erp/students/${studentId}/guardians`),

  /** One page of the staff roster under the list filters. */
  /** `sort`: name (default), joined, employee_no or department; "-" in front reverses it. */
  staffFiltered: (f: StaffListFilter & { limit?: number; offset?: number; sort?: string }) =>
    apiFetch<Page<StaffRecord>>(`/api/erp/staff?${listQuery(f)}`),
  /** The departments (with their designations), designations and categories the school's staff have. */
  staffFacets: () =>
    apiFetch<{ departments: { name: string; designations: string[] }[]; designations: string[]; categories: string[] }>("/api/erp/staff/facets"),
  /** Erase the ticked employees, or every one matching the filter (never the signed-in person). */
  bulkDeleteStaff: (body: { ids?: string[]; all_matching?: boolean; filter?: StaffListFilter }) =>
    apiFetch<BulkDeleteResult>("/api/erp/staff/bulk-delete", { method: "POST", body: JSON.stringify(body) }),
  /** Every employee, for the same reason `students` reads every page. */
  staff: () =>
    fetchAllPages<StaffRecord>((limit, offset) =>
      apiFetch<Page<StaffRecord>>(`/api/erp/staff?limit=${limit}&offset=${offset}`),
    ),
  /**
   * One staff member, attachments included.
   *
   * The list no longer carries `profile.documents` — they were base64 files, and
   * 100 staff came to 215 KB of them. Anything that needs a document (the edit
   * form, a viewer) reads the record from here.
   */
  staffOne: (id: string) => apiFetch<StaffRecord>(`/api/erp/staff/${id}`),
  /** Headcounts without the roster: { total, teaching, active }. */
  staffSummary: () =>
    apiFetch<{ total: number; teaching: number; admins: number; active: number }>("/api/erp/staff/summary"),
  /** One page of employees, for a caller that deliberately wants only some. */
  staffPage: (limit = 100, offset = 0) =>
    apiFetch<Page<StaffRecord>>(`/api/erp/staff?limit=${limit}&offset=${offset}`),
  // Server-side name / employee-no / email / designation search, mirroring
  // `searchStudents`. Filtering the loaded page instead would only ever search
  // the first 100 employees, since the API refuses limit > 100.
  searchStaff: (q: string, limit = 50) =>
    apiFetch<Page<StaffRecord>>(`/api/erp/staff?limit=${limit}&q=${encodeURIComponent(q)}`),

  // ---- Attendance ----
  attendanceLatestDate: (personType: "student" | "staff" = "student") =>
    apiFetch<{ date: string | null }>(`/api/erp/attendance/latest-date?person_type=${personType}`),
  attendanceSummary: (date: string, personType: "student" | "staff" = "student") =>
    apiFetch<AttendanceSummary>(`/api/erp/attendance/summary?date=${date}&person_type=${personType}`),
  // Mark attendance for many people at once (teacher marks their class). Idempotent per person+date.
  markAttendanceBulk: (records: Array<{ person_type: "student" | "staff"; person_id: string; date: string; status: "present" | "absent" | "late"; section_id?: string | null }>) =>
    apiFetch<{ message: string }>("/api/erp/attendance/bulk", { method: "POST", body: JSON.stringify({ records }) }),
  // Every marked attendance record for a date (per person) — powers the bulk
  // mark/view tables. `sectionId` narrows it to one class, which is what a
  // register needs: the marking screen had no way to ask for the class in front
  // of it, so it asked for nothing, opened every register blank, and re-saving
  // one overwrote real absences with the all-present default.
  attendanceOn: (date: string, personType: "student" | "staff" = "student", sectionId?: string) =>
    apiFetch<Array<{ id: string; person_type: string; person_id: string; date: string; status: "present" | "absent" | "late"; section_id: string | null }>>(
      `/api/erp/attendance?date=${date}&person_type=${personType}${sectionId ? `&section_id=${sectionId}` : ""}`,
    ),
  // Every marked record between two dates (inclusive) — powers the view/report and monthly-grid pages.
  attendanceRange: (start: string, end: string, personType: "student" | "staff" = "student") =>
    apiFetch<Array<{ id: string; person_type: string; person_id: string; date: string; status: "present" | "absent" | "late"; section_id: string | null }>>(`/api/erp/attendance/range?start=${start}&end=${end}&person_type=${personType}`),
  // One student's register for a period: days marked and days attended (a late counts), for the Attendance Certificate (Principal BUG-022).
  studentAttendanceTotals: (studentId: string, start: string, end: string) =>
    apiFetch<{ student_id: string; start: string; end: string; working_days: number; present: number; late: number; absent: number }>(
      `/api/erp/attendance/student-totals?student_id=${encodeURIComponent(studentId)}&start=${start}&end=${end}`,
    ),

  // ---- HR & Payroll ----
  // Per-staff attendance %, leave balance, payroll status & net pay for a month
  // (defaults to the current month server-side), plus school-wide KPI totals.
  hrSummary: (month?: string) =>
    apiFetch<StaffHrSummary>(`/api/erp/hr/summary${month ? `?month=${month}` : ""}`),

  // Leave
  leaveRequests: (statusFilter?: string) =>
    apiFetch<LeaveRequest[]>(`/api/erp/hr/leave${statusFilter ? `?status=${statusFilter}` : ""}`),
  // Self-service (any staff member — no HR permission needed).
  myLeave: () => apiFetch<LeaveRequest[]>("/api/erp/hr/leave/mine"),
  /** The caller's own balance per type this year, from Leave Assign (sheet round 9, BUG-95). */
  myLeaveBalance: () => apiFetch<LeaveBalance[]>("/api/erp/hr/leave/mine/balance"),
  /** Every employee's balance this year, keyed by staff id (HR; sheet round 9, BUG-91). */
  leaveBalances: (staffIds?: string[]) =>
    apiFetch<Record<string, LeaveBalance[]>>(
      `/api/erp/hr/leave/balances${staffIds?.length ? `?${staffIds.map((id) => `staff_id=${encodeURIComponent(id)}`).join("&")}` : ""}`,
    ),
  applyLeave: (body: { leave_type?: string; from_date: string; to_date: string; reason?: string }) =>
    apiFetch<LeaveRequest>("/api/erp/hr/leave/mine", { method: "POST", body: JSON.stringify(body) }),
  createLeave: (body: {
    staff_id: string;
    from_date: string;
    to_date: string;
    leave_type?: string;
    reason?: string;
    /** "Record past leave" on Add Employee Leave: lets from_date be a past day (sheet round 10, BUG-98). */
    backdated?: boolean;
  }) => apiFetch<LeaveRequest>("/api/erp/hr/leave", { method: "POST", body: JSON.stringify(body) }),
  decideLeave: (leaveId: string, status: "approved" | "rejected") =>
    apiFetch<LeaveRequest>(`/api/erp/hr/leave/${leaveId}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  deleteLeave: (leaveId: string) =>
    apiFetch<void>(`/api/erp/hr/leave/${leaveId}`, { method: "DELETE" }),

  // Payroll
  payrollRuns: () => apiFetch<PayrollRun[]>("/api/erp/hr/payroll/runs"),
  // `staff_id` generates for one employee instead of every active one;
  // `replace` regenerates a month that already has payslips (refused with 409
  // otherwise, so the same salary is never created twice). `staff_ids`: the
  // employees ticked on Create Employee Salary, topped up like "everyone".
  runPayroll: (month?: string, opts?: { staff_id?: string; staff_ids?: string[]; replace?: boolean }) =>
    apiFetch<PayrollRun>("/api/erp/hr/payroll/runs", {
      method: "POST",
      body: JSON.stringify({ ...(month ? { month } : {}), ...(opts ?? {}) }),
    }),
  // Payroll under the school's rules: each employee's statutory and bank details, unpaid days, the register and files.
  payrollDetails: () => apiFetch<PayrollDetails[]>("/api/erp/hr/payroll/details"),
  savePayrollDetails: (staffId: string, body: { statutory?: Partial<PayrollDetails["statutory"]>; bank?: Partial<PayrollDetails["bank"]> }) =>
    apiFetch<PayrollDetails>(`/api/erp/hr/payroll/details/${staffId}`, { method: "PATCH", body: JSON.stringify(body) }),
  structurePayPreview: (body: PayrollPreviewIn) =>
    apiFetch<StructurePayPreview>("/api/erp/hr/payroll/preview", { method: "POST", body: JSON.stringify(body) }),
  payrollLop: (month: string) => apiFetch<PayrollLopRow[]>(`/api/erp/hr/payroll/lop?month=${month}`),
  payrollRegister: (month: string) => apiFetch<PayrollRegister>(`/api/erp/hr/payroll/register?month=${month}`),
  payrollFile: (kind: "bank" | "pf_ecr" | "esi", month: string, onlyPending = false) =>
    apiFetch<PayrollFile>(`/api/erp/hr/payroll/files/${kind}?month=${month}${onlyPending ? "&only_pending=true" : ""}`),
  payScales: () => apiFetch<PayScale[]>("/api/erp/hr/pay/scales"),
  savePayScale: (body: Omit<PayScale, "id" | "employees">, id?: string) =>
    apiFetch<PayScale>(id ? `/api/erp/hr/pay/scales/${id}` : "/api/erp/hr/pay/scales", { method: id ? "PUT" : "POST", body: JSON.stringify(body) }),
  deletePayScale: (id: string) => apiFetch<void>(`/api/erp/hr/pay/scales/${id}`, { method: "DELETE" }),
  salaryRevisions: (staffId?: string) => apiFetch<SalaryRevision[]>(`/api/erp/hr/pay/revisions${staffId ? `?staff_id=${staffId}` : ""}`),
  previewRevision: (body: { staff_id: string; kind: string; effective_from: string; components: SalaryComponents; pay_scale_id?: string | null }) =>
    apiFetch<{ old: SalaryComponents; new: SalaryComponents; old_gross: number; new_gross: number; arrears: ArrearsMonth[]; arrears_total: number; pending_months?: string[] }>(
      "/api/erp/hr/pay/revisions/preview", { method: "POST", body: JSON.stringify(body) }),
  createRevision: (body: { staff_id: string; kind: string; effective_from: string; components: SalaryComponents; pay_scale_id?: string | null; reason?: string; order_no?: string }) =>
    apiFetch<{ id: string; staff_id: string; arrears_total: number; pending_months?: string[]; regenerated?: string[]; arrears_paid_in?: string | null }>("/api/erp/hr/pay/revisions", { method: "POST", body: JSON.stringify(body) }),
  // Take back an employee's latest revision (refused once a salary at the new pay is paid).
  undoRevision: (id: string) =>
    apiFetch<{ id: string; staff_id: string; gross: number; regenerated: string[] }>(`/api/erp/hr/pay/revisions/${id}/undo`, { method: "POST" }),
  incrementsDue: (month: string) => apiFetch<IncrementDue[]>(`/api/erp/hr/pay/increments?month=${month}`),
  applyIncrements: (body: { month: string; staff_ids: string[]; scale_allowances?: boolean; order_no?: string }) =>
    apiFetch<{ applied: Array<{ staff_id: string; old_gross: number; new_gross: number; arrears_total: number; pending_months?: string[]; regenerated?: string[] }>; skipped: Array<{ staff_id: string; why: string }>; arrears_total: number }>(
      "/api/erp/hr/pay/increments", { method: "POST", body: JSON.stringify(body) }),
  staffTransfers: (staffId?: string) => apiFetch<StaffTransfer[]>(`/api/erp/hr/moves/transfers${staffId ? `?staff_id=${staffId}` : ""}`),
  createStaffTransfer: (body: { staff_id: string; effective_from: string; to_department?: string; to_designation?: string; to_campus?: string; order_no?: string; reason?: string }) =>
    apiFetch<{ id: string; changes: Record<string, string> }>("/api/erp/hr/moves/transfers", { method: "POST", body: JSON.stringify(body) }),
  staffExits: (status?: "open" | "submitted" | "accepted" | "withdrawn" | "completed") =>
    apiFetch<StaffExit[]>(`/api/erp/hr/moves/exits${status ? `?status=${status}` : ""}`),
  createStaffExit: (body: { staff_id: string; kind: StaffExitKind; submitted_on: string; last_working_day: string; notice_days: number; reason?: string }) =>
    apiFetch<StaffExit>("/api/erp/hr/moves/exits", { method: "POST", body: JSON.stringify(body) }),
  updateStaffExit: (id: string, body: { status?: "accepted" | "withdrawn"; last_working_day?: string; notice_days?: number; notes?: string }) =>
    apiFetch<StaffExit>(`/api/erp/hr/moves/exits/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  updateExitClearance: (id: string, items: Array<{ key: string; done: boolean; notes?: string | null }>) =>
    apiFetch<StaffExit>(`/api/erp/hr/moves/exits/${id}/clearance`, { method: "PATCH", body: JSON.stringify({ items }) }),
  exitSettlement: (id: string) =>
    apiFetch<{ suggested: { lines: SettlementLine[]; payable: number; recoverable: number; net: number }; saved: StaffExit["settlement"] | null; service: { joined: string | null; years: number; months: number } }>(
      `/api/erp/hr/moves/exits/${id}/settlement`),
  saveExitSettlement: (id: string, lines: SettlementLine[]) =>
    apiFetch<StaffExit>(`/api/erp/hr/moves/exits/${id}/settlement`, { method: "PATCH", body: JSON.stringify({ lines }) }),
  completeStaffExit: (id: string) => apiFetch<StaffExit & { login_suspended: boolean }>(`/api/erp/hr/moves/exits/${id}/complete`, { method: "POST" }),
  payslips: (month: string) =>
    apiFetch<Payslip[]>(`/api/erp/hr/payroll/payslips?month=${month}`),
  // What generating a month's salary would put on each payslip, before Submit
  // (Create Salary Payment preview, sheet round 9 BUG-103/104). Writes nothing.
  payrollPreview: (month: string, staffId?: string) =>
    apiFetch<PayrollPreview>(`/api/erp/hr/payroll/preview?month=${month}${staffId ? `&staff_id=${encodeURIComponent(staffId)}` : ""}`),
  // One employee's payslips for every month, newest first (employee profile > Salary Payments).
  staffPayslips: (staffId: string) =>
    apiFetch<Payslip[]>(`/api/erp/hr/payroll/payslips?staff_id=${encodeURIComponent(staffId)}`),
  // Salary Payment Process — release a whole month, one employee's slip, or the ticked ones.
  processPayslipPayment: (body: { month: string; staff_id?: string; staff_ids?: string[] }) =>
    apiFetch<{ month: string; updated: number; skipped_zero: number; run_status: string | null }>(
      "/api/erp/hr/payroll/payslips/pay",
      { method: "POST", body: JSON.stringify(body) },
    ),
  // Delete Pending Salary — a payslip already processed is refused with 409.
  deletePayslip: (payslipId: string) =>
    apiFetch<void>(`/api/erp/hr/payroll/payslips/${payslipId}`, { method: "DELETE" }),

  // ---- Staff loans ----
  staffLoans: (status?: string) =>
    apiFetch<Array<{ id: string; staff_id: string; staff_name: string; employee_no: string | null; amount: number; reason: string | null; installments: number; monthly_emi: number; status: string; requested_at: string | null; approved_at: string | null; notes: string | null; recovered?: number; outstanding?: number | null }>>(`/api/erp/hr/loans${status ? `?status_filter=${status}` : ""}`),
  createStaffLoan: (body: { staff_id: string; amount: number; reason?: string; installments?: number }) =>
    apiFetch<{ id: string }>("/api/erp/hr/loans", { method: "POST", body: JSON.stringify(body) }),
  updateStaffLoan: (id: string, body: { status?: string; notes?: string }) =>
    apiFetch<{ id: string }>(`/api/erp/hr/loans/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  myStaffLoans: () =>
    apiFetch<Array<{ id: string; amount: number; reason: string | null; installments: number; monthly_emi: number; status: string; requested_at: string | null; approved_at: string | null; recovered?: number; outstanding?: number | null }>>("/api/erp/hr/loans/mine"),
  // The logged-in staff member's own payslips (self-service, any month).
  myPayslips: () => apiFetch<Payslip[]>("/api/erp/hr/payroll/payslips/mine"),
  markPayslipPaid: (payslipId: string) =>
    apiFetch<Payslip>(`/api/erp/hr/payroll/payslips/${payslipId}/pay`, { method: "PATCH" }),

  // ---- Admissions ----
  /**
   * Every enquiry and application, not the first hundred.
   *
   * This asked for one page and the pages presented it as the whole list:
   * "100 of 100" beside a summary card reading 884. The 784 nobody could see
   * were the oldest, which is exactly where a follow-up is overdue. A stage or
   * a year narrows the list; it does not make it short.
   *
   * `limit` is still honoured for the callers that genuinely want a peek (a
   * "latest five" panel), in which case one page is the whole request.
   */
  admissions: (params?: {
    academic_year?: string;
    stage?: string;
    source?: string;
    class_applied?: string;
    q?: string;
    limit?: number;
  }) => {
    const qs = (limit: number, offset: number) => {
      const p = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (params?.academic_year) p.set("academic_year", params.academic_year);
      if (params?.stage) p.set("stage", params.stage);
      if (params?.source) p.set("source", params.source);
      if (params?.class_applied) p.set("class_applied", params.class_applied);
      if (params?.q) p.set("q", params.q);
      return p.toString();
    };
    const page = (limit: number, offset: number) =>
      apiFetch<Page<AdmissionApplication>>(`/api/erp/admissions?${qs(limit, offset)}`);
    return params?.limit !== undefined ? page(params.limit, 0) : fetchAllPages(page);
  },
  // U-DISE+ readiness. Deliberately not a "generate return" call: the endpoint
  // reports what could be filed and what is absent, never a submission.
  udiseReadiness: () => apiFetch<UdiseReadiness>("/api/erp/udise/readiness"),
  apaarCoverage: (f: { groupId?: string; state?: string } = {}) =>
    apiFetch<ApaarCoverage>(`/api/erp/apaar?${f.groupId ? `group_id=${f.groupId}&` : ""}${f.state ? `state=${f.state}` : ""}`),
  setApaar: (studentId: string, body: { apaar?: string | null; consent_on?: string | null }) =>
    apiFetch<ApaarStudent>(`/api/erp/apaar/students/${studentId}`, { method: "PUT", body: JSON.stringify(body) }),
  importApaar: (rows: Array<{ admission_no: string; apaar: string }>, commit = false) =>
    apiFetch<ApaarImportResult>("/api/erp/apaar/import", { method: "POST", body: JSON.stringify({ rows, commit }) }),

  admissionsSummary: (academicYear?: string) =>
    apiFetch<AdmissionSummary>(
      `/api/erp/admissions/summary${academicYear ? `?academic_year=${academicYear}` : ""}`,
    ),
  /** Where an Indian pincode is (India Post, looked up by the server). 404 = no such pincode, 503 = directory unreachable. */
  pincode: (pin: string) =>
    apiFetch<{ pincode: string; city: string; state: string; country: string; areas: string[] }>(`/api/erp/pincode/${encodeURIComponent(pin)}`),
  createAdmission: (body: {
    applicant_name: string;
    academic_year?: string;
    class_applied?: string;
    parent_name?: string;
    phone?: string;
    email?: string;
    source?: string;
    stage?: string;
    notes?: string;
    /** A direct admission is mirrored already enrolled and already invoiced. */
    fee_status?: string;
    enrolled_student_id?: string;
    /** Following the enquiry up: status, the next thing to do and its date (YYYY-MM-DD). */
    follow_status?: "new" | "contacted" | "follow_up" | "not_interested";
    next_action?: string;
    next_action_on?: string;
    /** Who follows it up, how the family wants to be reached, and the campaign it came from. */
    assigned_to?: string;
    contact_mode?: "call" | "whatsapp" | "sms" | "email" | "any";
    campaign_id?: string;
  }) => apiFetch<AdmissionApplication>("/api/erp/admissions", { method: "POST", body: JSON.stringify(body) }),
  admission: (id: string) => apiFetch<AdmissionApplication>(`/api/erp/admissions/${id}`),
  updateAdmission: (id: string, body: Record<string, unknown>) =>
    apiFetch<AdmissionApplication>(`/api/erp/admissions/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  // Public (no auth): a prospective parent submits an enquiry for a school (by slug).
  /** `company` is the form's honeypot: send what the hidden box holds (empty from a person). */
  publicEnquiry: (body: { school_slug: string; applicant_name: string; academic_year?: string; class_applied?: string; parent_name?: string; phone?: string; email?: string; source?: string; company?: string }) =>
    apiFetch<{ message: string; school: string }>("/api/erp/admissions/public/enquiry", { method: "POST", body: JSON.stringify(body) }),
  deleteAdmission: (id: string) =>
    apiFetch<void>(`/api/erp/admissions/${id}`, { method: "DELETE" }),
  // Admit an applicant → creates the real Student record and links it back, so the
  // student then appears in the Students roster, attendance, fees and parent tools.
  // `details` carries what an enquiry never held — date of birth, gender, roll
  // number, the section to place them in. Without them the student this creates
  // was a name and a phone number, and the ID card printed blanks.
  enrollAdmission: (
    id: string,
    details: { gender?: string; date_of_birth?: string; roll_no?: string; section_id?: string } = {},
  ) =>
    apiFetch<{ student_id: string; admission_id: string; admission_no?: string; section_id: string | null; student_name?: string; stage: string; already_enrolled: boolean }>(
      `/api/erp/admissions/${id}/enroll`, { method: "POST", body: JSON.stringify(details) }),

  // ---- Teacher feedback ----
  // The submit side, used by the parent and student portals' My Teachers page.
  // `teacher_id` is the staff id the roster shows: the principal's review screen
  // pairs feedback with api.staff() by that id. Anyone who can message (so every
  // parent and student) may submit; only staff may read, so there is no list
  // call from those portals.
  submitTeacherFeedback: (body: {
    teacher_id: string;
    rating: number;
    submitter_role: "parent" | "student";
    category?: TeacherFeedbackCategory;
    comment?: string | null;
  }) =>
    apiFetch<TeacherFeedback>("/api/comm/teacher-feedback", {
      method: "POST", body: JSON.stringify(body),
    }),
  /** The caller's own ratings, latest per teacher (a parent's or student's own only). */
  myTeacherFeedback: () =>
    apiFetch<Array<{ teacher_id: string; rating: number; category: string; created_at: string | null }>>("/api/comm/teacher-feedback/mine"),
  teacherFeedback: (params?: { teacher_id?: string; status?: string; limit?: number }) => {
    const p = new URLSearchParams({ limit: String(params?.limit ?? 100) });
    if (params?.teacher_id) p.set("teacher_id", params.teacher_id);
    if (params?.status) p.set("status", params.status);
    return apiFetch<Page<TeacherFeedback>>(`/api/comm/teacher-feedback?${p.toString()}`);
  },
  teacherFeedbackSummary: () =>
    apiFetch<TeacherFeedbackSummary>("/api/comm/teacher-feedback/summary"),
  reviewTeacherFeedback: (id: string, status: "new" | "reviewed" | "dismissed") =>
    apiFetch<TeacherFeedback>(`/api/comm/teacher-feedback/${id}`, {
      method: "PATCH", body: JSON.stringify({ status }),
    }),

  // ---- Certificates ----
  certificates: (params?: { cert_type?: string; status?: string; class_section?: string; q?: string; limit?: number }) => {
    const p = new URLSearchParams({ limit: String(params?.limit ?? 100) });
    if (params?.cert_type) p.set("cert_type", params.cert_type);
    if (params?.status) p.set("status", params.status);
    if (params?.class_section) p.set("class_section", params.class_section);
    if (params?.q) p.set("q", params.q);
    return apiFetch<Page<Certificate>>(`/api/erp/certificates?${p.toString()}`);
  },
  certificatesSummary: () => apiFetch<CertificateSummary>("/api/erp/certificates/summary"),
  /** A student's own certificates. The staff register needs STUDENT_READ, which
   *  students don't hold — this resolves them from their token instead. */
  myCertificates: () => apiFetch<Certificate[]>("/api/erp/certificates/mine"),
  /** A guardian's view of one child's certificates, ownership-verified. */
  /** `requests`: also the family's own requests still waiting or turned down. */
  childCertificates: (childId: string, requests = false) =>
    apiFetch<Certificate[]>(`/api/erp/guardians/me/children/${childId}/certificates${requests ? "?requests=true" : ""}`),
  /** Ask the office for a certificate (bonafide, character, study, fee, attendance, conduct). */
  requestChildCertificate: (childId: string, body: { cert_type: string; purpose: string }) =>
    apiFetch<Certificate>(`/api/erp/guardians/me/children/${childId}/certificates/request`, { method: "POST", body: JSON.stringify(body) }),
  /** The student's own certificate, rendered from the school's template (§22). */
  myCertificateDocument: (id: string) =>
    apiFetch<CertificateCopy>(`/api/erp/certificates/mine/${id}/document`),
  /** One of a guardian's child's certificates, rendered from the school's template. */
  childCertificateDocument: (childId: string, id: string) =>
    apiFetch<CertificateCopy>(`/api/erp/guardians/me/children/${childId}/certificates/${id}/document`),
  createCertificate: (body: {
    student_id?: string;
    student_name: string;
    adm_no?: string;
    class_section?: string;
    cert_type: string;
    status?: string;
    approved_by?: string;
    /** Where the printed "Verify at …" line should point, e.g.
     *  "https://skolarbot.com/app/verify". An issued certificate's document is
     *  rendered here and then kept as signed, so this is the only moment the
     *  address can reach it (CERT-048). */
    verify_base_url?: string;
    /** For an Attendance Certificate: the attendance the office typed. The
     *  default template's body prints `attendance.present/total/percentage`,
     *  and nothing resolved them for a certificate, so the stored copy read
     *  "attended school on  of  working days … an attendance of %" (CERT-028).
     *  They reach the document as it is issued, which is the only moment they
     *  can: the rendered copy is then kept as signed. With `start`/`end` the
     *  API counts them from the register for that period and ignores typed
     *  numbers (Principal BUG-022). */
    attendance?: { present?: number; total?: number; percentage?: string; start?: string; end?: string };
    /** A transfer / migration certificate's leaving details; the API refuses one
     *  for a student still marked active, or without a reason (Parent BUG-110, 112). */
    transfer?: { reason: string; last_date?: string; conduct?: string; qualified?: "Yes" | "No" };
    /** The certificate's date of issue (YYYY-MM-DD). Required by the API for a
     *  certificate issued now, not in the future (Principal BUG-125). */
    issued_date?: string;
  }) => apiFetch<Certificate>("/api/erp/certificates", { method: "POST", body: JSON.stringify(body) }),
  updateCertificate: (id: string, body: Record<string, unknown>) =>
    apiFetch<Certificate>(`/api/erp/certificates/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  /** Withdraw an issued certificate: it leaves the family's lists and its QR code reads revoked (Parent BUG-110). */
  revokeCertificate: (id: string, reason: string) =>
    apiFetch<Certificate>(`/api/erp/certificates/${id}/revoke`, { method: "POST", body: JSON.stringify({ reason }) }),
  /** The printable certificate, rendered from the school's own template (§22–26).
   *  A reprint returns the stored copy, so what is handed over years later matches
   *  what was signed. The first call for a certificate issued before the builder
   *  existed issues its document, which is why this is a GET that can create. */
  certificateDocument: (id: string, verifyBaseUrl?: string) =>
    apiFetch<IssuedDocument>(
      `/api/erp/certificates/${id}/document${verifyBaseUrl ? `?verify_base_url=${encodeURIComponent(verifyBaseUrl)}` : ""}`,
    ),

  // ---- Homework & Assignments ----
  homework: (params?: { section_id?: string; task_type?: string; subject_id?: string; publish_status?: string; academic_year_id?: string; q?: string; limit?: number }) => {
    const p = new URLSearchParams({ limit: String(params?.limit ?? 100) });
    if (params?.section_id) p.set("section_id", params.section_id);
    if (params?.task_type) p.set("task_type", params.task_type);
    if (params?.subject_id) p.set("subject_id", params.subject_id);
    if (params?.publish_status) p.set("publish_status", params.publish_status);
    if (params?.academic_year_id) p.set("academic_year_id", params.academic_year_id);
    if (params?.q) p.set("q", params.q);
    return apiFetch<Page<HomeworkTask>>(`/api/erp/homework?${p.toString()}`);
  },
  homeworkSummary: (sectionId?: string) =>
    apiFetch<HomeworkSummary>(`/api/erp/homework/summary${sectionId ? `?section_id=${sectionId}` : ""}`),
  // The logged-in student's own assignments/homework (self-service), newest first,
  // each carrying that student's own submission when they have handed one in.
  myHomework: () => apiFetch<MyHomeworkTask[]>("/api/erp/homework/mine"),
  // ---- Daily Diary (one per section per day; principal any section, teacher their own) ----
  diaryEntries: (sectionId?: string) =>
    apiFetch<DiaryEntry[]>(`/api/erp/diary${sectionId ? `?section_id=${encodeURIComponent(sectionId)}` : ""}`),
  /** The caller's own class (student) or their children's classes (parent). */
  myDiary: (studentId?: string) =>
    apiFetch<DiaryEntry[]>(`/api/erp/diary/mine${studentId ? `?student_id=${encodeURIComponent(studentId)}` : ""}`),
  /** 409 with details.existing_id when that section already has a diary that day. */
  createDiary: (body: { section_id: string; date: string; diary: string; session?: string }) =>
    apiFetch<DiaryEntry>("/api/erp/diary", { method: "POST", body: JSON.stringify(body) }),
  updateDiary: (id: string, body: { date?: string; diary?: string }) =>
    apiFetch<DiaryEntry>(`/api/erp/diary/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteDiary: (id: string) => apiFetch<void>(`/api/erp/diary/${id}`, { method: "DELETE" }),
  /** Staff: every assignment set for one student's class, with that student's hand-in. */
  studentHomework: (studentId: string) => apiFetch<StudentHomeworkRow[]>(`/api/erp/homework/by-student/${studentId}`),

  // ---- Audit trail (who changed what) ----
  auditEvents: (action?: string) =>
    apiFetch<Array<{ id: string; action: string; entity_type: string | null; entity_id: string | null; summary: string | null; actor_email: string | null; created_at: string | null }>>(`/api/erp/audit${action ? `?action=${action}` : ""}`),

  // ---- Library (relational: books + issue/return loans) ----
  // Money taken during admission (form, registration, seat confirmation) and the seats it holds.
  admissionPayments: (p: { application_id?: string; from?: string; to?: string; kind?: AdmissionPaymentKind } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(p)) if (v) q.set(k, String(v));
    return apiFetch<AdmissionPaymentList>(`/api/erp/admission-payments?${q.toString()}`);
  },
  admissionPayment: (id: string) => apiFetch<AdmissionPayment>(`/api/erp/admission-payments/${id}`),
  collectAdmissionPayment: (body: { application_id: string; kind: AdmissionPaymentKind; amount: number; method: string; reference?: string | null; paid_on?: string; payer_name?: string | null; notes?: string | null }) =>
    apiFetch<AdmissionPayment>("/api/erp/admission-payments", { method: "POST", body: JSON.stringify(body) }),
  cancelAdmissionPayment: (id: string, reason: string) =>
    apiFetch<AdmissionPayment>(`/api/erp/admission-payments/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) }),
  setAdmissionSeat: (applicationId: string, status: "reserved" | "released" | "none") =>
    apiFetch<Record<string, unknown>>(`/api/erp/admission-payments/applications/${applicationId}/seat`, { method: "PATCH", body: JSON.stringify({ status }) }),
  setAdmissionFormReturned: (applicationId: string, returnedOn: string | null) =>
    apiFetch<Record<string, unknown>>(`/api/erp/admission-payments/applications/${applicationId}/form`, { method: "PATCH", body: JSON.stringify({ returned_on: returnedOn }) }),
  admissionCampaigns: () => apiFetch<AdmissionCampaign[]>("/api/erp/admission-campaigns"),
  saveAdmissionCampaign: (body: Omit<AdmissionCampaign, "id" | "leads" | "enrolled" | "cost_per_lead" | "cost_per_admission">, id?: string) =>
    apiFetch<AdmissionCampaign>(id ? `/api/erp/admission-campaigns/${id}` : "/api/erp/admission-campaigns", { method: id ? "PUT" : "POST", body: JSON.stringify(body) }),
  admissionAnalytics: (from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    return apiFetch<AdmissionAnalytics>(`/api/erp/admission-analytics?${q.toString()}`);
  },
  invoiceDocument: (id: string) => apiFetch<InvoiceDocument>(`/api/payments/invoices/${id}/document`),
  /** One payment as its own receipt, for the family that made it or the office. */
  receiptDocument: (paymentId: string) => apiFetch<ReceiptDocument>(`/api/payments/receipts/${paymentId}/document`),
  /** How this server checks a UPI ID: `available` = through Razorpay (with keys); a format check always. */
  vpaCheckAvailable: () => apiFetch<{ available: boolean; format_check?: boolean }>("/api/payments/vpa/check-available"),
  /**
   * Verify VPA (Principal BUG-71). `checked: "razorpay"`: Razorpay said whether
   * the ID is `active` and whose it is. `checked: "format"`: only its shape and
   * that its handle is a UPI app's or bank's (`provider`) were checked.
   */
  validateVpa: (vpa: string) =>
    apiFetch<{
      vpa: string; valid: boolean; customer_name: string | null;
      checked: "razorpay" | "format"; active?: boolean; handle: string; provider: string | null; problem: string | null;
    }>("/api/payments/vpa/validate", { method: "POST", body: JSON.stringify({ vpa }) }),
  feeDayBook: (from: string, to?: string) => apiFetch<FeeDayBook>(`/api/payments/day-book?from=${from}${to ? `&to=${to}` : ""}`),
  gstReport: (from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    return apiFetch<GstReport>(`/api/payments/gst-report?${q.toString()}`);
  },
  cheques: (p: { status?: string; from?: string; to?: string; q?: string } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(p)) if (v) q.set(k, v);
    return apiFetch<ChequeRegister>(`/api/payments/cheques?${q.toString()}`);
  },
  receiveCheque: (body: { invoice_id: string; cheque_no: string; bank_name: string; branch?: string; amount: number; cheque_date: string; received_on?: string; notes?: string }) =>
    apiFetch<FeeCheque>("/api/payments/cheques", { method: "POST", body: JSON.stringify(body) }),
  depositCheque: (id: string, body: { deposited_on?: string; deposit_account?: string } = {}) =>
    apiFetch<FeeCheque>(`/api/payments/cheques/${id}/deposit`, { method: "POST", body: JSON.stringify(body) }),
  clearCheque: (id: string, clearedOn?: string) =>
    apiFetch<FeeCheque>(`/api/payments/cheques/${id}/clear`, { method: "POST", body: JSON.stringify({ cleared_on: clearedOn ?? null }) }),
  bounceCheque: (id: string, body: { reason: string; charge?: number; bounced_on?: string }) =>
    apiFetch<FeeCheque>(`/api/payments/cheques/${id}/bounce`, { method: "POST", body: JSON.stringify(body) }),
  returnCheque: (id: string, reason: string) =>
    apiFetch<FeeCheque>(`/api/payments/cheques/${id}/return`, { method: "POST", body: JSON.stringify({ reason }) }),
  advanceDiscount: (studentId: string) => apiFetch<AdvanceDiscountOffer>(`/api/payments/students/${studentId}/advance-discount`),
  payInAdvance: (studentId: string, body: { invoice_ids: string[]; method: PayMethod; reference?: string }) =>
    apiFetch<{ receipts: Array<{ invoice_id: string; receipt_no: string; paid: number; discount: number }>; discount: number; paid: number }>(
      `/api/payments/students/${studentId}/advance-discount`, { method: "POST", body: JSON.stringify(body) }),
  imprestAccounts: (q?: string) => apiFetch<ImprestAccount[]>(`/api/payments/imprest${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  imprestStatement: (studentId: string) => apiFetch<ImprestStatement>(`/api/payments/imprest/${studentId}`),
  addImprestEntry: (studentId: string, body: { kind: "deposit" | "charge" | "refund"; amount: number; method?: PayMethod; reference?: string; description?: string; entry_date?: string }) =>
    apiFetch<ImprestStatement & { receipt_no: string | null }>(`/api/payments/imprest/${studentId}`, { method: "POST", body: JSON.stringify(body) }),
  cancelImprestEntry: (entryId: string, reason: string) =>
    apiFetch<ImprestStatement>(`/api/payments/imprest/entries/${entryId}/cancel`, { method: "POST", body: JSON.stringify({ reason }) }),

  // College structure
  collegeOverview: () => apiFetch<CollegeOverview>("/api/erp/college/overview"),
  collegeDepartments: () => apiFetch<CollegeDepartment[]>("/api/erp/college/departments"),
  saveCollegeDepartment: (body: { name: string; code: string; hod_staff_id?: string | null; description?: string | null; active: boolean }, id?: string) =>
    apiFetch<{ id: string }>(id ? `/api/erp/college/departments/${id}` : "/api/erp/college/departments", { method: id ? "PUT" : "POST", body: JSON.stringify(body) }),
  collegeProgrammes: () => apiFetch<CollegeProgramme[]>("/api/erp/college/programmes"),
  saveCollegeProgramme: (body: { name: string; code: string; department_id?: string | null; level: ProgrammeLevel; degree?: string | null; duration_years: number;
    total_semesters?: number | null; intake?: number | null; regulation?: string | null; active: boolean }, id?: string) =>
    apiFetch<{ id: string }>(id ? `/api/erp/college/programmes/${id}` : "/api/erp/college/programmes", { method: id ? "PUT" : "POST", body: JSON.stringify(body) }),
  saveCollegeBranch: (body: { name: string; code: string; intake?: number | null; active: boolean }, programmeId: string, id?: string) =>
    apiFetch<{ id: string }>(id ? `/api/erp/college/branches/${id}` : `/api/erp/college/programmes/${programmeId}/branches`, { method: id ? "PUT" : "POST", body: JSON.stringify(body) }),
  collegeBatches: (opts: { programmeId?: string; includeClosed?: boolean } = {}) =>
    apiFetch<CollegeBatch[]>(`/api/erp/college/batches?${opts.programmeId ? `programme_id=${opts.programmeId}&` : ""}${opts.includeClosed ? "include_closed=true" : ""}`),
  createCollegeBatch: (body: { programme_id: string; start_year: number; name?: string | null }) =>
    apiFetch<{ id: string }>("/api/erp/college/batches", { method: "POST", body: JSON.stringify(body) }),
  collegeBatch: (id: string) => apiFetch<CollegeBatch & {
    semesters: Array<{ id: string; number: number; term: "odd" | "even"; start_date: string | null; end_date: string | null; status: "upcoming" | "current" | "completed" }>;
    students: Array<{ student_id: string; name: string; admission_no: string | null; university_reg_no: string | null; branch_id: string | null; branch: string | null; status: string }>;
  }>(`/api/erp/college/batches/${id}`),
  /** Promote a batch from `fromSemester`; refused if it has already moved on. */
  advanceCollegeBatch: (id: string, fromSemester?: number) =>
    apiFetch<{ id: string; message: string }>(`/api/erp/college/batches/${id}/advance`, {
      method: "POST", body: JSON.stringify(fromSemester ? { from_semester: fromSemester } : {}),
    }),
  saveCollegeSemester: (id: string, body: { start_date: string; end_date: string }) =>
    apiFetch<{ id: string }>(`/api/erp/college/semesters/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  assignToCollegeBatch: (batchId: string, body: { student_ids: string[]; branch_id?: string | null }) =>
    apiFetch<{ assigned: number; moved_from_another_batch: number }>(`/api/erp/college/batches/${batchId}/students`, { method: "POST", body: JSON.stringify(body) }),
  updateCollegeStudent: (studentId: string, body: { university_reg_no?: string | null; branch_id?: string | null; status?: "studying" | "left" | "detained" }) =>
    apiFetch<{ student_id: string }>(`/api/erp/college/students/${studentId}`, { method: "PATCH", body: JSON.stringify(body) }),
  removeFromCollegeBatch: (studentId: string) => apiFetch<void>(`/api/erp/college/students/${studentId}`, { method: "DELETE" }),
  collegeUnassignedStudents: (q?: string) => apiFetch<Array<{ id: string; name: string; admission_no: string | null }>>(`/api/erp/college/students/unassigned${q ? `?q=${encodeURIComponent(q)}` : ""}`),

  // College courses, registration, marks and results
  collegeCourses: (programmeId?: string, semesterNo?: number) =>
    apiFetch<CollegeCourse[]>(`/api/erp/college/courses?${programmeId ? `programme_id=${programmeId}&` : ""}${semesterNo ? `semester_no=${semesterNo}` : ""}`),
  saveCollegeCourse: (body: CollegeCourseInput, id?: string) =>
    apiFetch<{ id: string }>(id ? `/api/erp/college/courses/${id}` : "/api/erp/college/courses", { method: id ? "PUT" : "POST", body: JSON.stringify(body) }),
  saveCourseComponents: (courseId: string, components: Array<Pick<CourseComponent, "name" | "part" | "max_marks" | "weightage"> & { id?: string }>) =>
    apiFetch<CourseComponent[]>(`/api/erp/college/courses/${courseId}/components`, { method: "PUT", body: JSON.stringify({ components }) }),
  registerCollegeSemester: (batchId: string, semesterNo?: number) =>
    apiFetch<{ semester_no: number; students: number; registrations: number }>(`/api/erp/college/batches/${batchId}/register`, { method: "POST", body: JSON.stringify({ semester_no: semesterNo ?? null }) }),
  collegeRegistrations: (batchId: string, semesterNo?: number) =>
    apiFetch<CollegeRegistrationGrid>(`/api/erp/college/batches/${batchId}/registrations${semesterNo ? `?semester_no=${semesterNo}` : ""}`),
  chooseCollegeElective: (studentId: string, courseId: string) =>
    apiFetch<{ id: string }>("/api/erp/college/registrations", { method: "POST", body: JSON.stringify({ student_id: studentId, course_id: courseId }) }),
  dropCollegeRegistration: (id: string) => apiFetch<{ id: string }>(`/api/erp/college/registrations/${id}/drop`, { method: "POST", body: "{}" }),
  registerCollegeBacklog: (studentId: string, courseId: string) =>
    apiFetch<{ id: string; attempt: number }>("/api/erp/college/registrations/backlog", { method: "POST", body: JSON.stringify({ student_id: studentId, course_id: courseId }) }),
  collegeMarkSheet: (courseId: string, batchId: string) => apiFetch<CollegeMarkSheet>(`/api/erp/college/courses/${courseId}/marks?batch_id=${batchId}`),
  saveCollegeMarks: (courseId: string, entries: Array<{ registration_id: string; component_id: string; marks: number | null; absent: boolean }>) =>
    apiFetch<{ saved: number; cleared: number }>(`/api/erp/college/courses/${courseId}/marks`, { method: "PUT", body: JSON.stringify({ entries }) }),
  processCollegeResults: (batchId: string, semesterNo: number) =>
    apiFetch<{ processed: number; failed: number; missing_marks: Array<{ registration_id: string; student_id: string; course: string; missing: string[] }> }>(
      `/api/erp/college/batches/${batchId}/results/process`, { method: "POST", body: JSON.stringify({ semester_no: semesterNo }) }),
  publishCollegeResults: (batchId: string, semesterNo: number) =>
    apiFetch<{ published: number }>(`/api/erp/college/batches/${batchId}/results/publish`, { method: "POST", body: JSON.stringify({ semester_no: semesterNo }) }),
  collegeBatchResults: (batchId: string, semesterNo: number) => apiFetch<BatchResults>(`/api/erp/college/batches/${batchId}/results?semester_no=${semesterNo}`),
  collegeStudentRecord: (studentId: string, publishedOnly = false) =>
    apiFetch<StudentAcademicRecord>(`/api/erp/college/students/${studentId}/record${publishedOnly ? "?published_only=true" : ""}`),
  myCollegeRecord: () => apiFetch<StudentAcademicRecord>("/api/erp/college/results/mine"),
  childCollegeRecord: (childId: string) => apiFetch<StudentAcademicRecord>(`/api/erp/college/results/child/${childId}`),
  collegeAttendanceRule: () => apiFetch<AttendanceRule>("/api/erp/college/attendance/rule"),
  saveCollegeAttendanceRule: (rule: AttendanceRule) =>
    apiFetch<AttendanceRule>("/api/erp/college/attendance/rule", { method: "PUT", body: JSON.stringify(rule) }),
  collegeClasses: (courseId: string, batchId: string) => apiFetch<CollegeClass[]>(`/api/erp/college/courses/${courseId}/classes?batch_id=${batchId}`),
  collegeClassRegister: (courseId: string, batchId: string, classId?: string) =>
    apiFetch<CollegeClassRegister>(`/api/erp/college/courses/${courseId}/register?batch_id=${batchId}${classId ? `&class_id=${classId}` : ""}`),
  saveCollegeClass: (courseId: string, body: { batch_id: string; held_on: string; slot: number; hours: number; topic: string | null; marks: Array<{ registration_id: string; status: ClassMark }> }) =>
    apiFetch<{ id: string; present: number; absent: number; duty: number }>(`/api/erp/college/courses/${courseId}/classes`, { method: "PUT", body: JSON.stringify(body) }),
  deleteCollegeClass: (classId: string) => apiFetch<void>(`/api/erp/college/classes/${classId}`, { method: "DELETE" }),
  collegeBatchAttendance: (batchId: string, semesterNo: number) => apiFetch<BatchAttendance>(`/api/erp/college/batches/${batchId}/attendance?semester_no=${semesterNo}`),
  condoneCollegeShortage: (registrationId: string, reason: string) =>
    apiFetch<CourseAttendance>(`/api/erp/college/registrations/${registrationId}/condone`, { method: "POST", body: JSON.stringify({ reason }) }),
  revokeCollegeCondonation: (registrationId: string) => apiFetch<CourseAttendance>(`/api/erp/college/registrations/${registrationId}/condone`, { method: "DELETE" }),
  myCollegeAttendance: () => apiFetch<SemesterAttendance>("/api/erp/college/attendance/mine"),
  childCollegeAttendance: (childId: string) => apiFetch<SemesterAttendance>(`/api/erp/college/attendance/child/${childId}`),
  semesterFeePlan: (programmeId: string, batchId?: string) =>
    apiFetch<SemesterFeePlan>(`/api/payments/college-fees/plan?programme_id=${programmeId}${batchId ? `&batch_id=${batchId}` : ""}`),
  saveSemesterFee: (body: { programme_id: string; batch_id: string | null; semester_no: number; lines: Array<{ component_id: string; amount: number }> }) =>
    apiFetch<SemesterFeePlan>("/api/payments/college-fees/plan", { method: "PUT", body: JSON.stringify(body) }),
  semesterBilling: (batchId: string, semesterNo: number) => apiFetch<SemesterBilling>(`/api/payments/college-fees/billing?batch_id=${batchId}&semester_no=${semesterNo}`),
  raiseSemesterFees: (body: { batch_id: string; semester_no: number; due_date?: string | null }) =>
    apiFetch<{ period: string; due_date: string; invoices: Array<{ student_id: string; invoice_no: string; amount: number }>; total: number }>(
      "/api/payments/college-fees/billing", { method: "POST", body: JSON.stringify(body) }),
  semesterDues: (batchId: string) => apiFetch<SemesterDues>(`/api/payments/college-fees/dues?batch_id=${batchId}`),
  collegeCourseTeachers: (courseId: string) => apiFetch<CourseTeachersByBatch[]>(`/api/erp/college/courses/${courseId}/teachers`),
  setCollegeCourseTeachers: (courseId: string, batchId: string, staffIds: string[]) =>
    apiFetch<CourseTeachersByBatch[]>(`/api/erp/college/courses/${courseId}/teachers`, { method: "PUT", body: JSON.stringify({ batch_id: batchId, staff_ids: staffIds }) }),
  myCollegeTeaching: () => apiFetch<TeachingCourse[]>("/api/erp/college/teaching/mine"),
  progressionRule: () => apiFetch<ProgressionRule>("/api/erp/college/progression/rule"),
  saveProgressionRule: (rule: ProgressionRule) => apiFetch<ProgressionRule>("/api/erp/college/progression/rule", { method: "PUT", body: JSON.stringify(rule) }),
  batchProgression: (batchId: string) => apiFetch<BatchProgression>(`/api/erp/college/batches/${batchId}/progression`),
  applyProgression: (batchId: string) => apiFetch<{ detained: number; students: string[] }>(`/api/erp/college/batches/${batchId}/progression/apply`, { method: "POST" }),
  reinstateCollegeStudent: (studentId: string) => apiFetch<{ status: string }>(`/api/erp/college/students/${studentId}/reinstate`, { method: "POST" }),
  supplementaryCandidates: () => apiFetch<SupplementaryCandidate[]>("/api/erp/college/supplementary/candidates"),
  supplementaryExams: () => apiFetch<SupplementaryExam[]>("/api/erp/college/supplementary"),
  scheduleSupplementary: (body: { session: string; course_id: string; exam_date: string; start_time?: string | null; end_time?: string | null; venue?: string | null }) =>
    apiFetch<{ id: string; registered: number }>("/api/erp/college/supplementary", { method: "POST", body: JSON.stringify(body) }),
  registerSupplementary: (examId: string) => apiFetch<{ registered: number }>(`/api/erp/college/supplementary/${examId}/register`, { method: "POST" }),
  removeSupplementary: (examId: string) => apiFetch<void>(`/api/erp/college/supplementary/${examId}`, { method: "DELETE" }),
  mySupplementary: () => apiFetch<SupplementaryExam[]>("/api/erp/college/supplementary/mine"),
  childSupplementary: (childId: string) => apiFetch<SupplementaryExam[]>(`/api/erp/college/supplementary/child/${childId}`),
  examinerSessions: () => apiFetch<Array<{ session: string; appointments: number; courses: number }>>("/api/erp/college/examiners/sessions"),
  examiners: (session: string) => apiFetch<CollegeExaminer[]>(`/api/erp/college/examiners?session=${encodeURIComponent(session)}`),
  appointExaminer: (body: ExaminerAppointmentInput) => apiFetch<CollegeExaminer>("/api/erp/college/examiners", { method: "POST", body: JSON.stringify(body) }),
  updateExaminer: (id: string, body: { status?: ExaminerStatus; fee?: number | null; notes?: string | null }) =>
    apiFetch<CollegeExaminer>(`/api/erp/college/examiners/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  removeExaminer: (id: string) => apiFetch<void>(`/api/erp/college/examiners/${id}`, { method: "DELETE" }),
  myExamDuties: () => apiFetch<CollegeExaminer[]>("/api/erp/college/examiners/mine"),
  respondExamDuty: (id: string, accept: boolean) => apiFetch<CollegeExaminer>(`/api/erp/college/examiners/${id}/respond`, { method: "POST", body: JSON.stringify({ accept }) }),
  placementCompanies: () => apiFetch<PlacementCompany[]>("/api/erp/college/placement/companies"),
  savePlacementCompany: (body: PlacementCompanyInput, id?: string) =>
    apiFetch<PlacementCompany>(`/api/erp/college/placement/companies${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", body: JSON.stringify(body) }),
  placementDrives: () => apiFetch<PlacementDrive[]>("/api/erp/college/placement/drives"),
  savePlacementDrive: (body: PlacementDriveInput, id?: string) =>
    apiFetch<PlacementDrive & { notified?: number }>(`/api/erp/college/placement/drives${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", body: JSON.stringify(body) }),
  placementDrive: (id: string) => apiFetch<PlacementDrive & { applications: PlacementApplication[] }>(`/api/erp/college/placement/drives/${id}`),
  updatePlacementApplication: (id: string, body: { status: Exclude<PlacementApplication["status"], "withdrawn">; offer_ctc_lpa?: number | null; remarks?: string | null }) =>
    apiFetch<{ id: string; status: string; offer_ctc_lpa: number | null }>(`/api/erp/college/placement/applications/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  placementReport: () => apiFetch<PlacementReport>("/api/erp/college/placement/report"),
  myPlacements: () => apiFetch<MyPlacements>("/api/erp/college/placement/mine"),
  applyToDrive: (driveId: string) => apiFetch<{ id: string; status: string }>(`/api/erp/college/placement/drives/${driveId}/apply`, { method: "POST" }),
  withdrawFromDrive: (driveId: string) => apiFetch<{ status: string }>(`/api/erp/college/placement/drives/${driveId}/withdraw`, { method: "POST" }),
  grievanceRole: () => apiFetch<{ manager: boolean }>("/api/erp/college/grievances/role"),
  grievanceSettings: () => apiFetch<GrievanceSettings>("/api/erp/college/grievances/settings"),
  saveGrievanceSettings: (body: { committee_staff_ids: string[]; response_days: number }) =>
    apiFetch<GrievanceSettings>("/api/erp/college/grievances/settings", { method: "PUT", body: JSON.stringify(body) }),
  grievances: (status?: string) => apiFetch<CollegeGrievance[]>(`/api/erp/college/grievances${status ? `?status=${status}` : ""}`),
  grievanceReport: () => apiFetch<GrievanceReport>("/api/erp/college/grievances/report"),
  grievance: (id: string) => apiFetch<CollegeGrievance>(`/api/erp/college/grievances/${id}`),
  grievanceAction: (id: string, body: { action: GrievanceAction; staff_id?: string | null; message?: string | null }) =>
    apiFetch<CollegeGrievance>(`/api/erp/college/grievances/${id}/action`, { method: "POST", body: JSON.stringify(body) }),
  grievanceReply: (id: string, message: string) => apiFetch<CollegeGrievance>(`/api/erp/college/grievances/${id}/reply`, { method: "POST", body: JSON.stringify({ message }) }),
  myGrievances: () => apiFetch<{ response_days: number; categories: Array<{ key: string; label: string }>; grievances: CollegeGrievance[] }>("/api/erp/college/grievances/mine"),
  lodgeGrievance: (body: { category: string; subject: string; description: string }) =>
    apiFetch<CollegeGrievance>("/api/erp/college/grievances", { method: "POST", body: JSON.stringify(body) }),
  appealGrievance: (id: string, reason: string) => apiFetch<CollegeGrievance>(`/api/erp/college/grievances/${id}/appeal`, { method: "POST", body: JSON.stringify({ reason }) }),
  acceptGrievanceOutcome: (id: string) => apiFetch<CollegeGrievance>(`/api/erp/college/grievances/${id}/accept`, { method: "POST" }),
  alumni: (f: { batchId?: string; occupation?: string; q?: string } = {}) => {
    const p = new URLSearchParams();
    if (f.batchId) p.set("batch_id", f.batchId);
    if (f.occupation) p.set("occupation", f.occupation);
    if (f.q) p.set("q", f.q);
    return apiFetch<AlumniDirectory>(`/api/erp/college/alumni${p.toString() ? `?${p}` : ""}`);
  },
  saveAlumnus: (studentId: string, body: AlumnusInput) => apiFetch<CollegeAlumnus>(`/api/erp/college/alumni/records/${studentId}`, { method: "PUT", body: JSON.stringify(body) }),
  messageAlumni: (body: { title: string; body: string; batch_id?: string | null }) =>
    apiFetch<{ in_app: number; by_email: Array<{ name: string; email: string }>; unreachable: number }>("/api/erp/college/alumni/message", { method: "POST", body: JSON.stringify(body) }),
  myAlumniRecord: () => apiFetch<{ graduated: boolean; record: CollegeAlumnus | null; occupations: Array<{ key: AlumniOccupation; label: string }> }>("/api/erp/college/alumni/me"),
  saveMyAlumniRecord: (body: AlumnusInput) => apiFetch<CollegeAlumnus>("/api/erp/college/alumni/me", { method: "PUT", body: JSON.stringify(body) }),
  obeSettings: () => apiFetch<ObeSettings>("/api/erp/college/obe/settings"),
  saveObeSettings: (body: ObeSettings) => apiFetch<ObeSettings>("/api/erp/college/obe/settings", { method: "PUT", body: JSON.stringify(body) }),
  programmeOutcomes: (programmeId: string) => apiFetch<ProgrammeOutcome[]>(`/api/erp/college/obe/programmes/${programmeId}/outcomes`),
  saveProgrammeOutcomes: (programmeId: string, outcomes: Array<{ id?: string; kind: "PO" | "PSO"; code: string; statement: string }>) =>
    apiFetch<ProgrammeOutcome[]>(`/api/erp/college/obe/programmes/${programmeId}/outcomes`, { method: "PUT", body: JSON.stringify({ outcomes }) }),
  courseObe: (courseId: string) => apiFetch<CourseObe>(`/api/erp/college/obe/courses/${courseId}`),
  saveCourseOutcomes: (courseId: string, outcomes: Array<{ id?: string; code: string; statement: string; bloom: BloomLevel | null }>) =>
    apiFetch<CourseObe>(`/api/erp/college/obe/courses/${courseId}/outcomes`, { method: "PUT", body: JSON.stringify({ outcomes }) }),
  saveCourseMapping: (courseId: string, body: { matrix: Array<{ co_id: string; po_id: string; strength: number }>; components: Array<{ component_id: string; co_ids: string[] }> }) =>
    apiFetch<CourseObe>(`/api/erp/college/obe/courses/${courseId}/mapping`, { method: "PUT", body: JSON.stringify(body) }),
  obeAttainment: (batchId: string, semesterNo?: number | null) =>
    apiFetch<ObeAttainment>(`/api/erp/college/obe/attainment?batch_id=${batchId}${semesterNo ? `&semester_no=${semesterNo}` : ""}`),
  naacReport: (year?: string) => apiFetch<NaacReport>(`/api/erp/college/naac${year ? `?year=${year}` : ""}`),
  saveNaacEntry: (body: { metric_code: string; year: string; value: string | null; notes: string | null; evidence_url: string | null }) =>
    apiFetch<{ metric_code: string; year: string; value: string | null }>("/api/erp/college/naac/entries", { method: "PUT", body: JSON.stringify(body) }),
  iqacMeetings: () => apiFetch<IqacMeeting[]>("/api/erp/college/iqac/meetings"),
  saveIqacMeeting: (body: IqacMeetingInput, id?: string) =>
    apiFetch<IqacMeeting>(`/api/erp/college/iqac/meetings${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", body: JSON.stringify(body) }),
  deleteIqacMeeting: (id: string) => apiFetch<void>(`/api/erp/college/iqac/meetings/${id}`, { method: "DELETE" }),
  aisheReadiness: (year?: string) => apiFetch<AisheReadiness>(`/api/erp/college/aishe${year ? `?year=${year}` : ""}`),
  saveAisheProfile: (body: AisheProfile) => apiFetch<AisheProfile>("/api/erp/college/aishe/profile", { method: "PUT", body: JSON.stringify(body) }),
  groupFees: (from?: string, to?: string) => apiFetch<GroupFees>(`/api/payments/group/fees?${from ? `from=${from}&` : ""}${to ? `to=${to}` : ""}`),
  collegeGrading: () => apiFetch<Array<{ min_percent: number; grade: string; points: number }>>("/api/erp/college/grading"),

  // Budget and capex
  budgetReport: (fy?: string) => apiFetch<BudgetReport>(`/api/erp/budget${fy ? `?fy=${fy}` : ""}`),
  saveBudget: (body: { fy_start: string; notes?: string | null; lines: Array<{ account_id: string; months: number[]; note?: string | null }> }) =>
    apiFetch<{ id: string; lines: number }>("/api/erp/budget", { method: "PUT", body: JSON.stringify(body) }),
  approveBudget: (id: string) => apiFetch<{ id: string; status: string }>(`/api/erp/budget/${id}/approve`, { method: "POST", body: "{}" }),
  reopenBudget: (id: string, reason: string) => apiFetch<{ id: string; status: string }>(`/api/erp/budget/${id}/reopen`, { method: "POST", body: JSON.stringify({ reason }) }),
  suggestBudget: (fy: string, basis: "actuals" | "budget", upliftPct: number) =>
    apiFetch<Array<{ account_id: string; months: number[] }>>(`/api/erp/budget/suggest?fy=${fy}&basis=${basis}&uplift_pct=${upliftPct}`),
  capexPlan: (fy?: string) => apiFetch<CapexPlan>(`/api/erp/capex${fy ? `?fy=${fy}` : ""}`),
  proposeCapex: (body: CapexInput) => apiFetch<CapexItem>("/api/erp/capex", { method: "POST", body: JSON.stringify(body) }),
  editCapex: (id: string, body: CapexInput) => apiFetch<CapexItem>(`/api/erp/capex/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  decideCapex: (id: string, decision: "approve" | "reject" | "defer", note?: string) =>
    apiFetch<CapexItem>(`/api/erp/capex/${id}/decide`, { method: "POST", body: JSON.stringify({ decision, note: note ?? null }) }),
  progressCapex: (id: string, body: { status: "ordered" | "completed"; vendor?: string | null; actual_cost?: number | null; completed_on?: string | null }) =>
    apiFetch<CapexItem>(`/api/erp/capex/${id}/progress`, { method: "POST", body: JSON.stringify(body) }),

  // Transport drivers and bus-near alerts
  transportDrivers: () => apiFetch<DriverBoard>("/api/erp/transport/drivers"),
  setRouteDriver: (routeId: string, staffId: string | null) =>
    apiFetch<{ route_id: string; driver_staff_id: string | null }>(`/api/erp/transport/routes/${routeId}/driver`, { method: "PUT", body: JSON.stringify({ staff_id: staffId }) }),
  busAlerts: (days = 7) => apiFetch<BusAlert[]>(`/api/erp/transport/alerts?days=${days}`),
  myDriverRoutes: () => apiFetch<DriverRoute[]>("/api/erp/transport/driver/me"),
  startTrip: (routeId: string, direction: "pickup" | "drop") =>
    apiFetch<{ id: string; direction: string }>("/api/erp/transport/driver/trips", { method: "POST", body: JSON.stringify({ route_id: routeId, direction }) }),
  endTrip: (tripId: string) => apiFetch<{ id: string; ended: boolean; alerts_sent: number }>(`/api/erp/transport/driver/trips/${tripId}/end`, { method: "POST", body: "{}" }),
  driverPing: (body: { trip_id: string; lat: number; lng: number; speed_kmph?: number | null; heading_deg?: number | null; accuracy_m?: number | null }) =>
    apiFetch<DriverPingResult>("/api/erp/transport/driver/ping", { method: "POST", body: JSON.stringify(body) }),

  // Period (subject-wise) attendance
  attendancePeriods: (date: string, opts: { sectionId?: string; mine?: boolean }) =>
    apiFetch<PeriodSlot[]>(`/api/erp/period-attendance/periods?date=${date}${opts.sectionId ? `&section_id=${opts.sectionId}` : ""}${opts.mine ? "&mine=true" : ""}`),
  periodSheet: (sectionId: string, periodNo: number, date: string) =>
    apiFetch<PeriodSheet>(`/api/erp/period-attendance/sheet?section_id=${sectionId}&period_no=${periodNo}&date=${date}`),
  savePeriodSheet: (body: { section_id: string; date: string; period_no: number; subject_id?: string | null; records: Array<{ student_id: string; status: PeriodStatus }> }) =>
    apiFetch<{ saved: number; subject: string; present: number; absent: number; late: number }>("/api/erp/period-attendance/sheet", { method: "PUT", body: JSON.stringify(body) }),
  periodAttendanceReport: (sectionId: string, from?: string, to?: string, below = 75) =>
    apiFetch<PeriodAttendanceReport>(`/api/erp/period-attendance/report?section_id=${sectionId}${from ? `&from=${from}` : ""}${to ? `&to=${to}` : ""}&below=${below}`),
  studentSubjectAttendance: (studentId: string, from?: string, to?: string) =>
    apiFetch<StudentSubjectAttendance>(`/api/erp/period-attendance/students/${studentId}?${from ? `from=${from}&` : ""}${to ? `to=${to}` : ""}`),
  mySubjectAttendance: (from?: string, to?: string) =>
    apiFetch<StudentSubjectAttendance>(`/api/erp/period-attendance/mine?${from ? `from=${from}&` : ""}${to ? `to=${to}` : ""}`),
  childSubjectAttendance: (childId: string, from?: string, to?: string) =>
    apiFetch<StudentSubjectAttendance>(`/api/erp/period-attendance/child/${childId}?${from ? `from=${from}&` : ""}${to ? `to=${to}` : ""}`),

  // Exam tools
  importExamMarks: (examId: string, rows: Array<{ key: string; marks: Record<string, string> }>, dryRun: boolean) =>
    apiFetch<MarksImportResult>(`/api/erp/exams/${examId}/marks-import`, { method: "POST", body: JSON.stringify({ rows, dry_run: dryRun }) }),
  meritList: (examId: string) => apiFetch<MeritList>(`/api/erp/exams/merit-list?exam_id=${examId}`),
  examAnalysis: (examId: string) => apiFetch<ExamAnalysis>(`/api/erp/exams/analysis?exam_id=${examId}`),
  examAwards: (body: { exam_id: string; top_n: number; subject_toppers: boolean; distinction_pct?: number | null; dry_run: boolean }) =>
    apiFetch<ExamAwardsResult>("/api/erp/exams/awards", { method: "POST", body: JSON.stringify(body) }),

  // Student documents and portfolio
  studentDocTypes: () => apiFetch<Array<{ key: string; label: string }>>("/api/erp/student-documents/types"),
  studentDocuments: (studentId: string, archived = false) => apiFetch<StudentDocument[]>(`/api/erp/students/${studentId}/documents${archived ? "?archived=true" : ""}`),
  uploadStudentDocument: (studentId: string, body: StudentDocumentInput) =>
    apiFetch<StudentDocument>(`/api/erp/students/${studentId}/documents`, { method: "POST", body: JSON.stringify(body) }),
  updateStudentDocument: (docId: string, body: { status?: StudentDocStatus; note?: string | null; title?: string; doc_type?: string; expires_on?: string | null }) =>
    apiFetch<StudentDocument>(`/api/erp/student-documents/${docId}`, { method: "PATCH", body: JSON.stringify(body) }),
  studentDocumentFile: (docId: string) => apiFetch<{ file_name: string; file_type: string; file_data: string }>(`/api/erp/student-documents/${docId}/file`),
  studentDocumentRegister: (docType: string, sectionId?: string) =>
    apiFetch<StudentDocumentRegister>(`/api/erp/student-documents/register?doc_type=${encodeURIComponent(docType)}${sectionId ? `&section_id=${sectionId}` : ""}`),
  childDocuments: (childId: string) => apiFetch<StudentDocument[]>(`/api/erp/guardians/me/children/${childId}/documents`),
  childDocumentFile: (childId: string, docId: string) =>
    apiFetch<{ file_name: string; file_type: string; file_data: string }>(`/api/erp/guardians/me/children/${childId}/documents/${docId}/file`),
  studentPortfolio: (studentId: string) => apiFetch<StudentPortfolio>(`/api/erp/students/${studentId}/portfolio`),
  childPortfolio: (childId: string) => apiFetch<StudentPortfolio>(`/api/erp/guardians/me/children/${childId}/portfolio`),
  studentFeeDues: (academicYearId: string, sectionId?: string) =>
    apiFetch<StudentFeeDues>(`/api/erp/students/fee-dues?academic_year_id=${academicYearId}${sectionId ? `&section_id=${sectionId}` : ""}`),

  // Hostel
  hostelRooms: () => apiFetch<HostelRooms>("/api/erp/hostel/rooms"),
  createHostelRoom: (body: HostelRoomInput) => apiFetch<{ id: string }>("/api/erp/hostel/rooms", { method: "POST", body: JSON.stringify(body) }),
  updateHostelRoom: (id: string, body: HostelRoomInput) => apiFetch<{ id: string }>(`/api/erp/hostel/rooms/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  /** Refused for a room anyone sleeps in, or slept in (close it instead). */
  deleteHostelRoom: (id: string) => apiFetch<void>(`/api/erp/hostel/rooms/${id}`, { method: "DELETE" }),
  hostelResidents: () => apiFetch<HostelResident[]>("/api/erp/hostel/residents"),
  /** room_fee + mess_fee = monthly_fee (sheet round 11, BUG-133); the server checks the sum. */
  allocateHostelBed: (body: { student_id: string; room_id: string; bed_no?: number | null; from_date?: string | null; meal_plan?: string | null; monthly_fee?: number; room_fee?: number | null; mess_fee?: number | null }) =>
    apiFetch<{ allocation_id: string; block: string; room_no: string; bed_no: number; name: string }>("/api/erp/hostel/allocations", { method: "POST", body: JSON.stringify(body) }),
  vacateHostelBed: (allocationId: string, body: { reason: string; to_date?: string | null }) =>
    apiFetch<unknown>(`/api/erp/hostel/allocations/${allocationId}/end`, { method: "POST", body: JSON.stringify(body) }),
  /** A transfer may set the new room's charges (sheet round 11, BUG-134 step 13); meal_plan "" is no mess. */
  shiftHostelBed: (allocationId: string, body: { room_id: string; bed_no?: number | null; on_date?: string | null; room_fee?: number | null; mess_fee?: number | null; meal_plan?: string | null }) =>
    apiFetch<{ allocation_id: string; block: string; room_no: string; bed_no: number; name: string }>(`/api/erp/hostel/allocations/${allocationId}/shift`, { method: "POST", body: JSON.stringify(body) }),
  gatePasses: (view: "open" | "requested" | "out" | "today" | "history" | "all" = "open", kind?: GatePassKind) =>
    apiFetch<GatePassList>(`/api/erp/hostel/passes?view=${view}${kind ? `&kind=${kind}` : ""}`),
  requestGatePass: (body: GatePassInput) => apiFetch<GatePass>("/api/erp/hostel/passes", { method: "POST", body: JSON.stringify(body) }),
  decideGatePass: (id: string, approve: boolean, reason?: string) =>
    apiFetch<GatePass>(`/api/erp/hostel/passes/${id}/decide`, { method: "POST", body: JSON.stringify({ approve, reason: reason ?? null }) }),
  gatePassOut: (id: string) => apiFetch<GatePass>(`/api/erp/hostel/passes/${id}/out`, { method: "POST", body: "{}" }),
  gatePassIn: (id: string) => apiFetch<GatePass>(`/api/erp/hostel/passes/${id}/in`, { method: "POST", body: "{}" }),
  cancelGatePass: (id: string) => apiFetch<GatePass>(`/api/erp/hostel/passes/${id}/cancel`, { method: "POST", body: "{}" }),
  hostelComplaints: (view: "open" | "resolved" | "all" = "open") => apiFetch<HostelComplaint[]>(`/api/erp/hostel/complaints?view=${view}`),
  raiseHostelComplaint: (body: { room_id?: string | null; student_id?: string | null; category: HostelComplaintCategory; description: string; priority: HostelComplaintPriority; assigned_to?: string | null }) =>
    apiFetch<{ id: string }>("/api/erp/hostel/complaints", { method: "POST", body: JSON.stringify(body) }),
  updateHostelComplaint: (id: string, body: { status?: HostelComplaintStatus; priority?: HostelComplaintPriority; assigned_to?: string | null; resolution?: string | null }) =>
    apiFetch<{ id: string }>(`/api/erp/hostel/complaints/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  hostelMenu: () => apiFetch<HostelMenuEntry[]>("/api/erp/hostel/menu"),
  saveHostelMenu: (entries: HostelMenuEntry[]) => apiFetch<HostelMenuEntry[]>("/api/erp/hostel/menu", { method: "PUT", body: JSON.stringify({ entries }) }),
  hostelMess: (on?: string) => apiFetch<HostelMessDay>(`/api/erp/hostel/mess${on ? `?on=${on}` : ""}`),
  hostelSummary: () => apiFetch<HostelSummary>("/api/erp/hostel/summary"),
  hostelBillingPreview: (month: string, prorate = true) => apiFetch<HostelBillingPreview>(`/api/payments/hostel-billing?month=${month}&prorate=${prorate}`),
  raiseHostelBills: (body: { month: string; prorate: boolean; due_date?: string | null }) =>
    apiFetch<{ month: string; invoices: Array<{ student_id: string; invoice_no: string | null; amount: number }>; total: number }>("/api/payments/hostel-billing", { method: "POST", body: JSON.stringify(body) }),
  // Sheet round 11, BUG-134: hostel fee dues (step 12) and student hostel registration (step 8).
  hostelDues: (view: "due" | "overdue" | "paid" | "all" = "due", studentId?: string) =>
    apiFetch<HostelDues>(`/api/payments/hostel-billing/dues?view=${view}${studentId ? `&student_id=${studentId}` : ""}`),
  hostelRegistrations: (view: "open" | "applied" | "allotted" | "closed" | "all" = "open") =>
    apiFetch<HostelRegistrationList>(`/api/erp/hostel/registrations?view=${view}`),
  hostelRegistrationCandidates: () => apiFetch<HostelRegistrationCandidate[]>("/api/erp/hostel/registrations/candidates"),
  registerForHostel: (body: HostelRegistrationInput) =>
    apiFetch<HostelRegistration>("/api/erp/hostel/registrations", { method: "POST", body: JSON.stringify(body) }),
  cancelHostelRegistration: (id: string, reason: string) =>
    apiFetch<{ id: string; status: string }>(`/api/erp/hostel/registrations/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) }),
  feeEstimate: (p: { class_id: string; academic_year_id?: string; student_category?: string; include?: string[] }) => {
    const q = new URLSearchParams({ class_id: p.class_id });
    if (p.academic_year_id) q.set("academic_year_id", p.academic_year_id);
    if (p.student_category) q.set("student_category", p.student_category);
    if (p.include?.length) q.set("include", p.include.join(","));
    return apiFetch<FeeEstimate>(`/api/payments/fee-estimate?${q.toString()}`);
  },
  catchment: (from?: string, to?: string, group?: "pincode" | "town") => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (group) q.set("group", group);
    return apiFetch<Catchment>(`/api/erp/admission-analytics/catchment?${q.toString()}`);
  },
  /** Look a few pending places up on the map; call again while `remaining` > 0. */
  geocodeCatchment: (keys: string[]) =>
    apiFetch<{ looked_up: number; failed: number; remaining: number }>("/api/erp/admission-analytics/catchment/geocode", { method: "POST", body: JSON.stringify({ keys }) }),
  admissionSeats: () => apiFetch<AdmissionSeats[]>("/api/erp/admission-payments/seats/by-class"),

  // Double-entry ledger (Finance). Every read first posts what fee payments,
  // refunds, payslips and the Finance screens have recorded since the last one.
  ledgerAccounts: (asOf?: string) =>
    apiFetch<LedgerAccount[]>(`/api/erp/ledger/accounts${asOf ? `?as_of=${asOf}` : ""}`),
  createLedgerAccount: (body: LedgerAccountInput) =>
    apiFetch<LedgerAccount>("/api/erp/ledger/accounts", { method: "POST", body: JSON.stringify(body) }),
  updateLedgerAccount: (id: string, body: Partial<LedgerAccountInput & { active: boolean }>) =>
    apiFetch<LedgerAccount>(`/api/erp/ledger/accounts/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  journalEntries: (p: { from?: string; to?: string; voucher_type?: VoucherType; account_id?: string; source?: "manual" | "automatic"; q?: string; limit?: number; offset?: number } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== "") q.set(k, String(v));
    return apiFetch<{ total: number; items: JournalEntry[] }>(`/api/erp/ledger/entries?${q.toString()}`);
  },
  createJournalEntry: (body: JournalEntryInput) =>
    apiFetch<JournalEntry>("/api/erp/ledger/entries", { method: "POST", body: JSON.stringify(body) }),
  reverseJournalEntry: (id: string, on?: string) =>
    apiFetch<JournalEntry>(`/api/erp/ledger/entries/${id}/reverse${on ? `?on=${on}` : ""}`, { method: "POST" }),
  accountLedger: (id: string, from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    return apiFetch<LedgerStatement>(`/api/erp/ledger/accounts/${id}/ledger?${q.toString()}`);
  },
  trialBalance: (asOf?: string) => apiFetch<TrialBalance>(`/api/erp/ledger/trial-balance${asOf ? `?as_of=${asOf}` : ""}`),
  balanceSheet: (asOf?: string) => apiFetch<BalanceSheet>(`/api/erp/ledger/balance-sheet${asOf ? `?as_of=${asOf}` : ""}`),
  incomeExpenditure: (from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    return apiFetch<IncomeExpenditure>(`/api/erp/ledger/income-expenditure?${q.toString()}`);
  },
  dayBook: (from: string, to?: string) => apiFetch<DayBook>(`/api/erp/ledger/day-book?from=${from}${to ? `&to=${to}` : ""}`),
  reconciliation: (accountId: string, asOf?: string) =>
    apiFetch<Reconciliation>(`/api/erp/ledger/accounts/${accountId}/reconciliation${asOf ? `?as_of=${asOf}` : ""}`),
  ownerDashboard: (from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    return apiFetch<OwnerDashboard>(`/api/erp/ledger/owner?${q.toString()}`);
  },
  ownerClassStudents: (classId: string, from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    return apiFetch<OwnerClassStudents>(`/api/erp/ledger/owner/class/${classId}?${q.toString()}`);
  },
  /** Without `commit` only previews; `types` sets the account type for ledgers Tally's group does not type. */
  importTally: (xml: string, commit = false, types: Record<string, string> = {}) =>
    apiFetch<TallyImportResult>("/api/erp/ledger/import/tally", { method: "POST", body: JSON.stringify({ xml, commit, types }) }),
  exportTally: (from: string, to: string, company?: string, includeTally = false) =>
    apiFetch<{ from: string; to: string; ledgers: number; vouchers: number; total: number; masters_file: string; masters_xml: string; vouchers_file: string; vouchers_xml: string }>(
      `/api/erp/ledger/export/tally?from=${from}&to=${to}${company ? `&company=${encodeURIComponent(company)}` : ""}${includeTally ? "&include_tally=true" : ""}`),
  clearLedgerLine: (lineId: string, body: { cleared_on: string | null; bank_ref?: string | null }) =>
    apiFetch<{ id: string; cleared_on: string | null; bank_ref: string | null }>(`/api/erp/ledger/lines/${lineId}/clear`, { method: "PATCH", body: JSON.stringify(body) }),
  libBooks: () => apiFetch<LibraryBook[]>("/api/erp/lib/books"),
  // The same catalogue, on the route a student is allowed to call. `libBooks`
  // needs ERP_READ (staff only), so the student portal's Library page 403'd on
  // every load and showed an empty catalogue for a library that has books.
  libCatalogue: () => apiFetch<LibraryBook[]>("/api/erp/lib/catalogue"),
  createLibBook: (body: { title: string; author?: string; isbn?: string; category?: string; total_copies?: number }) =>
    apiFetch<LibraryBook>("/api/erp/lib/books", { method: "POST", body: JSON.stringify(body) }),
  updateLibBook: (id: string, body: Partial<{ title: string; author: string; isbn: string; category: string; total_copies: number }>) =>
    apiFetch<LibraryBook>(`/api/erp/lib/books/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteLibBook: (id: string) => apiFetch<void>(`/api/erp/lib/books/${id}`, { method: "DELETE" }),
  issueBook: (body: { book_id: string; student_id: string; due_date?: string }) =>
    apiFetch<LibraryLoan>("/api/erp/lib/issue", { method: "POST", body: JSON.stringify(body) }),
  returnBook: (loanId: string) => apiFetch<LibraryLoan>(`/api/erp/lib/return/${loanId}`, { method: "POST", body: "{}" }),
  // Bell (and e-mail/SMS where on) to the student and their parents about an overdue loan.
  remindOverdueLoan: (loanId: string) =>
    apiFetch<{ sent: number; student: number; parents: number }>(`/api/erp/lib/loans/${loanId}/remind`, { method: "POST", body: "{}" }),
  libLoans: (active = false) =>
    apiFetch<Array<{ id: string; book_id: string; student_id: string; student_name: string | null; class_label?: string | null; book_title: string; author: string | null; issued_at: string | null; due_date: string | null; returned_at: string | null; fine_amount: number; status: string }>>(`/api/erp/lib/loans${active ? "?active=true" : ""}`),
  myLibraryLoans: () =>
    apiFetch<Array<{ id: string; book_title: string; author: string | null; issued_at: string | null; due_date: string | null; returned_at: string | null; fine_amount: number; status: string }>>("/api/erp/lib/mine"),

  // ---- Generic module records (visitors/inventory/hostel/events/notices/...) ----
  // School holiday calendar — readable by EVERY role (comm:read), unlike the
  // /records store it is written through, which needs erp:read. Students have no
  // erp:read, so this is the only way the calendar can reach their portal.
  holidays: () => apiFetch<Holiday[]>("/api/erp/holidays"),
  /** The school's newsletters, newest first: readable by every role (comm:read). */
  newsletters: () => apiFetch<SchoolNewsletter[]>("/api/erp/newsletters"),
  /**
   * The academic calendar: holidays and events as one dated list.
   *
   * Same permission as `holidays` — every role in a school may read it — and
   * the same shape plus `source`, which says which list an entry came from so
   * a calendar can colour and filter the two apart.
   */
  academicCalendar: async (): Promise<CalendarEntry[]> => {
    try {
      return await apiFetch<CalendarEntry[]>("/api/erp/academic-calendar");
    } catch (e) {
      // A backend older than this endpoint answers 404, and the whole calendar
      // then renders as "Couldn't load" — a blank screen for a school whose
      // holidays are sitting right there behind the older route. Fall back to
      // those: fewer entries, and honest about it, rather than nothing. Any
      // other failure is a real failure and is rethrown.
      const status = (e as { status?: number } | null)?.status;
      if (status !== 404) throw e;
      const holidays = await apiFetch<Holiday[]>("/api/erp/holidays");
      return holidays.map((h) => ({ ...h, source: "holiday" }));
    }
  },
  // Writes go through /api/erp/holidays rather than the raw record store so a
  // holiday is validated as a holiday: forward-running dates and no second
  // entry laid over a day the school is already closed (409, naming it).
  createHoliday: (body: { name: string; date: string; end_date?: string; type?: string; description?: string }) =>
    apiFetch<Holiday>("/api/erp/holidays", { method: "POST", body: JSON.stringify(body) }),
  updateHoliday: (id: string, body: Partial<{ name: string; date: string; end_date: string; type: string; description: string }>) =>
    apiFetch<Holiday>(`/api/erp/holidays/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteHoliday: (id: string) =>
    apiFetch<void>(`/api/erp/holidays/${id}`, { method: "DELETE" }),

  moduleRecords: (module: string) =>
    apiFetch<Array<{ id: string; module: string; data: Record<string, unknown>; created_at: string | null }>>(`/api/erp/records/${module}`),
  createModuleRecord: (module: string, data: Record<string, unknown>) =>
    apiFetch<{ id: string; data: Record<string, unknown> }>(`/api/erp/records/${module}`, { method: "POST", body: JSON.stringify({ data }) }),
  updateModuleRecord: (module: string, id: string, data: Record<string, unknown>) =>
    apiFetch<{ id: string; data: Record<string, unknown> }>(`/api/erp/records/${module}/${id}`, { method: "PATCH", body: JSON.stringify({ data }) }),
  deleteModuleRecord: (module: string, id: string) =>
    apiFetch<void>(`/api/erp/records/${module}/${id}`, { method: "DELETE" }),
  /** Delete many records of one module at once (the single delete's ownership rules apply). */
  bulkDeleteModuleRecords: (module: string, ids: string[]) =>
    apiFetch<BulkDeleteResult>(`/api/erp/records/${module}/bulk-delete`, { method: "POST", body: JSON.stringify({ ids }) }),

  // ---- Transport ----
  transportRoutes: () => apiFetch<TransportRoute[]>("/api/erp/transport/routes"),
  createTransportRoute: (body: Partial<TransportRoute> & { name: string }) =>
    apiFetch<TransportRoute>("/api/erp/transport/routes", { method: "POST", body: JSON.stringify(body) }),
  updateTransportRoute: (id: string, body: Partial<TransportRoute>) =>
    apiFetch<TransportRoute>(`/api/erp/transport/routes/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  renameTransportDriver: (old_name: string, new_name: string) =>
    apiFetch<{ message: string }>("/api/erp/transport/drivers/rename", { method: "POST", body: JSON.stringify({ old_name, new_name }) }),
  deleteTransportRoute: (id: string) =>
    apiFetch<void>(`/api/erp/transport/routes/${id}`, { method: "DELETE" }),
  transportAssignments: (routeId?: string) =>
    apiFetch<Array<{ id: string; student_id: string; route_id: string; stop_name: string | null; drop_stop_name?: string | null; student_name: string; admission_no: string | null }>>(`/api/erp/transport/assignments${routeId ? `?route_id=${routeId}` : ""}`),
  /** `drop_stop_name`: where the student gets off on the way back, when not where they board. */
  assignTransport: (body: { student_id: string; route_id: string; stop_name?: string; drop_stop_name?: string }) =>
    apiFetch<{ id: string }>("/api/erp/transport/assignments", { method: "POST", body: JSON.stringify(body) }),
  unassignTransport: (studentId: string) =>
    apiFetch<void>(`/api/erp/transport/assignments/${studentId}`, { method: "DELETE" }),
  /** Families' stop-change / stop-transport requests: the parent files and lists theirs, the office decides. */
  requestTransportChange: (body: { student_id: string; kind: "change_stop" | "stop_service"; new_stop?: string; from_date: string; reason: string }) =>
    apiFetch<TransportRequest>("/api/erp/transport/requests/mine", { method: "POST", body: JSON.stringify(body) }),
  myTransportRequests: () => apiFetch<TransportRequest[]>("/api/erp/transport/requests/mine"),
  transportRequests: (status?: string) =>
    apiFetch<TransportRequest[]>(`/api/erp/transport/requests${status ? `?status=${status}` : ""}`),
  decideTransportRequest: (id: string, body: { status: "approved" | "declined"; note?: string }) =>
    apiFetch<TransportRequest>(`/api/erp/transport/requests/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  myTransport: () =>
    apiFetch<Array<{ student_id: string; student_name: string | null; stop_name: string | null; drop_stop_name?: string | null; attendant_name?: string | null; attendant_phone?: string | null; route: TransportRoute | null }>>("/api/erp/transport/mine"),

  // ---- Parent-Teacher Meetings (PTM) ----
  ptmMeetings: () => apiFetch<PtmMeeting[]>("/api/erp/ptm/meetings"),
  myPtmMeetings: () => apiFetch<PtmMeeting[]>("/api/erp/ptm/meetings/mine"),
  /** A parent asks one of their child's teachers for a meeting; it waits as "requested". */
  requestPtmMeeting: (body: { student_id: string; teacher_id: string; preferred_at: string; mode: string; topic: string }) =>
    apiFetch<PtmMeeting>("/api/erp/ptm/meetings/request", { method: "POST", body: JSON.stringify(body) }),
  createPtmMeeting: (body: {
    title: string; scheduled_at: string; student_id?: string; mode?: string;
    duration_mins?: number; topic?: string; meeting_type?: string; location?: string; meeting_url?: string;
  }) => apiFetch<PtmMeeting>("/api/erp/ptm/meetings", { method: "POST", body: JSON.stringify(body) }),
  /** Partial edit — only the keys sent are applied, so marking a meeting done
   *  never disturbs its time and rescheduling never disturbs its outcome. */
  updatePtmMeeting: (id: string, body: {
    status?: string; outcome?: string; notes?: string; cancelled_reason?: string;
    title?: string; scheduled_at?: string; student_id?: string | null;
    meeting_type?: string; duration_mins?: number; mode?: string;
    location?: string | null; meeting_url?: string | null; topic?: string | null;
  }) =>
    apiFetch<PtmMeeting>(`/api/erp/ptm/meetings/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  createHomework: (body: {
    section_id: string;
    title: string;
    /** Marks the work is out of. Omit and the AI grader assumes 100. */
    max_marks?: number | null;
    description?: string;
    task_type?: string;
    publish_status?: HomeworkPublishStatus;
    allow_upload?: boolean;
    notify?: boolean;
    academic_year_id?: string;
    subject_id?: string;
    teacher_id?: string;
    assigned_date?: string;
    due_date?: string;
    last_submission_date?: string;
    total_students?: number;
    submissions_count?: number;
    attachments?: HomeworkAttachment[];
    /** Teacher-only answer key the AI marker checks against; never shown to students. */
    marking_guide?: string | null;
    /** Set it question by question; the total becomes the questions' sum. */
    questions?: HomeworkQuestion[];
  }) => apiFetch<HomeworkTask>("/api/erp/homework", { method: "POST", body: JSON.stringify(body) }),
  // Partial edit — only the keys sent are applied. section_id is not editable:
  // the task's notifications already went out to that section.
  updateHomework: (id: string, body: {
    title?: string;
    max_marks?: number | null;
    description?: string;
    task_type?: string;
    publish_status?: HomeworkPublishStatus;
    allow_upload?: boolean;
    notify?: boolean;
    academic_year_id?: string | null;
    subject_id?: string | null;
    teacher_id?: string | null;
    assigned_date?: string | null;
    due_date?: string | null;
    last_submission_date?: string | null;
    total_students?: number;
    submissions_count?: number;
    late_count?: number;
    reviewed_count?: number;
    // Replaces the stored list — send every file you want to keep.
    attachments?: Array<{ name: string; type: string; url: string }>;
    marking_guide?: string | null;
    /** Replaces the list. Keep each question's id so answers stay attached. */
    questions?: HomeworkQuestion[];
  }) => apiFetch<HomeworkTask>(`/api/erp/homework/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteHomework: (id: string) =>
    apiFetch<void>(`/api/erp/homework/${id}`, { method: "DELETE" }),
  // ---- Homework submissions (the student's hand-in, and marking it) ----
  /** Everyone who has handed this task in — the teacher's marking pile. */
  homeworkSubmissions: (taskId: string) =>
    apiFetch<HomeworkSubmission[]>(`/api/erp/homework/${taskId}/submissions`),
  /** The logged-in student hands their own work in; re-submitting replaces it. */
  submitHomework: (taskId: string, body: { content?: string; attachments?: HomeworkAttachment[]; answers?: HomeworkAnswer[] }) =>
    apiFetch<HomeworkSubmission>(`/api/erp/homework/${taskId}/submissions`, { method: "POST", body: JSON.stringify(body) }),
  /** Staff records a hand-in for a student — the paper-register path. `submitted:
   *  false` removes the record, which is how "not submitted" is stored. */
  recordHomeworkSubmission: (taskId: string, studentId: string, body: { submitted?: boolean; content?: string; is_late?: boolean; grade?: string; feedback?: string }) =>
    apiFetch<HomeworkSubmission>(`/api/erp/homework/${taskId}/submissions/${studentId}`, { method: "POST", body: JSON.stringify(body) }),
  /** Mark a hand-in reviewed, with an optional grade and feedback. */
  reviewHomeworkSubmission: (submissionId: string, body: { grade?: string; feedback?: string }) =>
    apiFetch<HomeworkSubmission>(`/api/erp/homework/submissions/${submissionId}/review`, { method: "POST", body: JSON.stringify(body) }),
  /** Check the whole assignment: the AI reads and marks every hand-in as a
   *  suggestion for the teacher, and the principal gets one line on the class.
   *  Students and guardians hear of a mark when the teacher approves it. Answers
   *  with how many were queued — the marks land on the submissions afterwards,
   *  so poll `homeworkSubmissions` for them. */
  aiCheckHomework: (taskId: string) =>
    apiFetch<{ queued: number; task_id: string }>(`/api/erp/homework/${taskId}/ai-check`, { method: "POST" }),
  /** Put a hand-in back in front of the AI marker — for a run that failed, one
   *  that never finished, or work that was never queued for marking at all.
   *  Returns straight away with `ai_status: "pending"`; poll for the result. */
  aiGradeHomeworkSubmission: (submissionId: string) =>
    apiFetch<HomeworkSubmission>(`/api/erp/homework/submissions/${submissionId}/ai-grade`, { method: "POST" }),
  /** The teacher's marks for a question-by-question hand-in. Each replaces the
   *  AI's mark for that question; the total is recomputed, the hand-in is marked
   *  reviewed and the student is told the new score. */
  setHomeworkQuestionMarks: (submissionId: string, body: {
    questions: Array<{ question_id: string; marks: number; feedback?: string | null }>;
    feedback?: string | null;
  }) =>
    apiFetch<HomeworkSubmission>(`/api/erp/homework/submissions/${submissionId}/marks`, { method: "POST", body: JSON.stringify(body) }),

  // ---- Online Exams & Quizzes ----
  onlineExams: (params?: { section_id?: string; exam_type?: string; q?: string; limit?: number; mine_only?: boolean }) => {
    const p = new URLSearchParams({ limit: String(params?.limit ?? 100) });
    if (params?.section_id) p.set("section_id", params.section_id);
    if (params?.mine_only) p.set("mine_only", "true");
    if (params?.exam_type) p.set("exam_type", params.exam_type);
    if (params?.q) p.set("q", params.q);
    return apiFetch<Page<OnlineExam>>(`/api/erp/online-exams?${p.toString()}`);
  },
  onlineExamsSummary: (sectionId?: string) =>
    apiFetch<OnlineExamSummary>(`/api/erp/online-exams/summary${sectionId ? `?section_id=${sectionId}` : ""}`),
  scheduleOnlineExam: (body: {
    section_id: string;
    title: string;
    exam_type?: string;
    subject_id?: string;
    teacher_id?: string;
    scheduled_at?: string;
    duration_mins?: number;
    total_marks?: number;
    pass_marks?: number;
    num_questions?: number;
    total_students?: number;
    instructions?: string;
    status?: string;
  }) => apiFetch<OnlineExam>("/api/erp/online-exams", { method: "POST", body: JSON.stringify(body) }),
  updateOnlineExam: (id: string, body: Record<string, unknown>) =>
    apiFetch<OnlineExam>(`/api/erp/online-exams/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteOnlineExam: (id: string) =>
    apiFetch<void>(`/api/erp/online-exams/${id}`, { method: "DELETE" }),

  // ---- Quiz engine: questions (teacher/principal) ----
  examQuestions: (examId: string) =>
    apiFetch<ExamQuestion[]>(`/api/erp/online-exams/${examId}/questions`),
  addExamQuestion: (examId: string, body: { text: string; options: string[]; correct_index: number; marks?: number; position?: number }) =>
    apiFetch<ExamQuestion>(`/api/erp/online-exams/${examId}/questions`, { method: "POST", body: JSON.stringify(body) }),
  /** A whole paper in one all-or-nothing request (the AI Quiz Builder's save).
   *  `replace` swaps out the existing questions. */
  addExamQuestionsBulk: (
    examId: string,
    body: { questions: Array<{ text: string; options: string[]; correct_index: number; marks?: number; position?: number }>; replace?: boolean },
  ) =>
    apiFetch<ExamQuestion[]>(`/api/erp/online-exams/${examId}/questions/bulk`, { method: "POST", body: JSON.stringify(body) }),
  updateExamQuestion: (questionId: string, body: Record<string, unknown>) =>
    apiFetch<ExamQuestion>(`/api/erp/online-exams/questions/${questionId}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteExamQuestion: (questionId: string) =>
    apiFetch<void>(`/api/erp/online-exams/questions/${questionId}`, { method: "DELETE" }),
  onlineExamResults: (examId: string) =>
    apiFetch<ExamResultRow[]>(`/api/erp/online-exams/${examId}/results`),
  // ---- Quiz engine: taking (student) ----
  myExams: () => apiFetch<StudentExamRow[]>("/api/erp/online-exams/mine"),
  takeExam: (examId: string) => apiFetch<TakeExam>(`/api/erp/online-exams/${examId}/take`),
  startAttempt: (examId: string) =>
    apiFetch<ExamAttempt>(`/api/erp/online-exams/${examId}/attempts`, { method: "POST" }),
  // Save-as-you-go for an in-progress attempt. Without this, answers lived only
  // in browser state until the final submit, so a refresh or a stray navigation
  // wiped the student's work while the exam clock kept running.
  saveAttemptAnswers: (attemptId: string, answers: Record<string, number>) =>
    apiFetch<ExamAttempt>(`/api/erp/online-exams/attempts/${attemptId}/answers`, { method: "PATCH", body: JSON.stringify({ answers }) }),
  submitAttempt: (attemptId: string, answers: Record<string, number>) =>
    apiFetch<ExamAttempt>(`/api/erp/online-exams/attempts/${attemptId}/submit`, { method: "POST", body: JSON.stringify({ answers }) }),

  // ---- Exams & Results (formal, ERP) ----
  formalExams: (params?: { section_id?: string; class_id?: string; class_year_detail_id?: string; academic_year_id?: string; exam_type?: string; exam_term?: string; result_status?: string; q?: string; limit?: number }) => {
    const p = new URLSearchParams({ limit: String(params?.limit ?? 100) });
    if (params?.section_id) p.set("section_id", params.section_id);
    if (params?.class_id) p.set("class_id", params.class_id);
    if (params?.class_year_detail_id) p.set("class_year_detail_id", params.class_year_detail_id);
    if (params?.academic_year_id) p.set("academic_year_id", params.academic_year_id);
    if (params?.exam_type) p.set("exam_type", params.exam_type);
    if (params?.exam_term) p.set("exam_term", params.exam_term);
    if (params?.result_status) p.set("result_status", params.result_status);
    if (params?.q) p.set("q", params.q);
    return apiFetch<Page<ExamRecord>>(`/api/erp/exams?${p.toString()}`);
  },
  examsSummary: (sectionId?: string) =>
    apiFetch<ExamsSummary>(`/api/erp/exams/summary${sectionId ? `?section_id=${sectionId}` : ""}`),
  /** An exam belongs either to one section, or to a whole class-year (the shape
   *  the Manage Exam screen uses — every section of the class sits it). */
  createFormalExam: (body: {
    name: string;
    section_id?: string;
    class_id?: string;
    class_year_detail_id?: string;
    academic_year_id?: string;
    exam_type?: string;
    exam_term?: string;
    subject_scope?: string;
    description?: string;
    hall_plan?: string;
    marks_include?: boolean;
    is_enabled?: boolean;
    coordinator_id?: string;
    grading_scheme_id?: string;
    instructions?: string;
    start_date?: string;
    end_date?: string;
    total_students?: number;
    papers?: ExamPaperInput[];
  }) => apiFetch<ExamRecord>("/api/erp/exams", { method: "POST", body: JSON.stringify(body) }),
  updateFormalExam: (id: string, body: Record<string, unknown>) =>
    apiFetch<ExamRecord>(`/api/erp/exams/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteFormalExam: (id: string) =>
    apiFetch<void>(`/api/erp/exams/${id}`, { method: "DELETE" }),
  /** Release an exam's datesheet to students and parents (sets `schedule_published_at`). */
  publishExamSchedule: (id: string) =>
    apiFetch<ExamRecord>(`/api/erp/exams/${id}/schedule/publish`, { method: "POST" }),
  /** Take the datesheet back into draft — refused once results are out. */
  unpublishExamSchedule: (id: string) =>
    apiFetch<ExamRecord>(`/api/erp/exams/${id}/schedule/unpublish`, { method: "POST" }),
  /** The logged-in student's own exam schedule, with the datesheet for each. */
  myFormalExams: () =>
    apiFetch<Array<{ id: string; name: string; exam_type: string; subject_scope: string; coordinator: string | null; start_date: string | null; end_date: string | null; result_status: string; results_published: boolean; instructions: string; papers: Array<{ id: string; subject: string; paper_date: string | null; start_time: string | null; end_time: string | null; room: string | null; max_marks: number }> }>>("/api/erp/exams/mine"),

  // ---- Exam datesheet, marks, results, hall tickets ----
  /** The datesheet: one row per subject sat. */
  examPapers: (examId: string) => apiFetch<ExamPaper[]>(`/api/erp/exams/${examId}/papers`),
  /** Replaces the whole datesheet — papers dropped from the list are deleted. */
  saveExamPapers: (examId: string, papers: ExamPaperInput[]) =>
    apiFetch<ExamPaper[]>(`/api/erp/exams/${examId}/papers`, { method: "PUT", body: JSON.stringify(papers) }),
  /** One paper's mark sheet: every student on the roster, marked or not. */
  paperMarks: (paperId: string) => apiFetch<ExamPaperMarks>(`/api/erp/exams/papers/${paperId}/marks`),
  savePaperMarks: (paperId: string, marks: Array<{ student_id: string; marks_obtained?: number | null; is_absent?: boolean; remarks?: string | null }>) =>
    apiFetch<ExamPaperMarks>(`/api/erp/exams/papers/${paperId}/marks`, { method: "PUT", body: JSON.stringify({ marks }) }),
  /** Lock an exam's marks (principal); refused writes until unlocked. */
  lockExamMarks: (examId: string) =>
    apiFetch<{ id: string; marks_locked_at: string }>(`/api/erp/exams/${examId}/marks-lock`, { method: "POST" }),
  /** Unlock for a correction — refused while results are published. */
  unlockExamMarks: (examId: string) =>
    apiFetch<{ id: string; marks_locked_at: null }>(`/api/erp/exams/${examId}/marks-lock`, { method: "DELETE" }),
  /** Who sat which paper: the exam roster crossed with its datesheet. */
  examAttendance: (examId: string) => apiFetch<ExamAttendanceSheet>(`/api/erp/exams/${examId}/attendance`),
  /** Records presence for the entries sent — papers left out are untouched. */
  saveExamAttendance: (examId: string, entries: Array<{ paper_id: string; student_id: string; status: "present" | "absent" }>) =>
    apiFetch<ExamAttendanceSheet>(`/api/erp/exams/${examId}/attendance`, { method: "PUT", body: JSON.stringify({ entries }) }),
  /** Staff view of the section's whole result — the report-card source. */
  formalExamResults: (examId: string) => apiFetch<StudentResult[]>(`/api/erp/exams/${examId}/results`),
  /** The logged-in student's own result. 400s until the school publishes it. */
  myExamResult: (examId: string) => apiFetch<StudentResult | null>(`/api/erp/exams/${examId}/results/mine`),
  /** Admit cards for the whole section, for the office to print in one run. */
  hallTickets: (examId: string) => apiFetch<HallTicket[]>(`/api/erp/exams/${examId}/hall-tickets`),
  myHallTicket: (examId: string) => apiFetch<HallTicket>(`/api/erp/exams/${examId}/hall-ticket/mine`),

  // ---- Report-card release (separate from publishing an exam's results) ----
  /** Which section/term report cards the school has released. Staff-only. */
  reportCardPublications: (sectionId?: string) =>
    apiFetch<ReportCardPublications>(`/api/erp/report-cards${sectionId ? `?section_id=${sectionId}` : ""}`),
  /** Release (or withdraw) one section's cards for one term. */
  setReportCardPublication: (sectionId: string, term: string, published: boolean) =>
    apiFetch<ReportCardPublications>(`/api/erp/report-cards/${sectionId}`, {
      method: "PUT",
      body: JSON.stringify({ term, published }),
    }),
  /** The logged-in student's own released cards. */
  myReportCards: () => apiFetch<ReportCardPublications>("/api/erp/report-cards/mine"),
  /** One guarded child's released cards. */
  childReportCards: (childId: string) =>
    apiFetch<ReportCardPublications>(`/api/erp/report-cards/child/${childId}`),
  /** A section's report cards for a term, worked out on the server (staff). */
  /** `examTypes` is "Include exams": leave it out for every kind of the term's released exams. */
  sectionReportCards: (sectionId: string, term: string, examTypes?: string[]) =>
    apiFetch<SectionReportCards>(
      `/api/erp/report-cards/section/${sectionId}?term=${encodeURIComponent(term)}` +
        (examTypes?.length ? `&exam_types=${encodeURIComponent(examTypes.join(","))}` : ""),
    ),
  /** The signed-in student's released card for a term. */
  myReportCard: (term: string) =>
    apiFetch<SectionReportCards>(`/api/erp/report-cards/mine/card?term=${encodeURIComponent(term)}`),
  /** A guarded child's released card for a term. */
  childReportCard: (childId: string, term: string) =>
    apiFetch<SectionReportCards>(`/api/erp/report-cards/child/${childId}/card?term=${encodeURIComponent(term)}`),
  /** Issue a section's cards from the school's report-card template (§22): each
   *  gets a number and a verification code, and the pages come back as one file. */
  issueReportCards: (body: ReportCardIssueInput) =>
    apiFetch<ReportCardIssueResult>("/api/erp/report-cards/issue", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // ---- Grading schemes (percentage bands → grade letters) ----
  gradingSchemes: () => apiFetch<GradingScheme[]>("/api/erp/grading-schemes"),
  createGradingScheme: (body: Omit<GradingScheme, "id">) =>
    apiFetch<GradingScheme>("/api/erp/grading-schemes", { method: "POST", body: JSON.stringify(body) }),
  updateGradingScheme: (id: string, body: Partial<Omit<GradingScheme, "id">>) =>
    apiFetch<GradingScheme>(`/api/erp/grading-schemes/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteGradingScheme: (id: string) =>
    apiFetch<void>(`/api/erp/grading-schemes/${id}`, { method: "DELETE" }),
  /** Publishes every held-back result. Exams with no marks entered are skipped
   *  rather than released blank, and named back so the screen can say which. */
  publishExamResults: (sectionId?: string) =>
    apiFetch<{ published: number; skipped: number; skipped_names: string[] }>(
      `/api/erp/exams/publish${sectionId ? `?section_id=${sectionId}` : ""}`,
      { method: "POST" },
    ),

  // ---- Student ratings (overall behaviour) ----
  /** One child's card, for staff. */
  studentRatings: (studentId: string) =>
    apiFetch<StudentRatingCard>(`/api/erp/student-ratings?student_id=${studentId}`),
  /** Record this teacher's ratings for one child; re-saving revises their own. */
  /** A null rating takes the caller's own rating for that area and term off the card. */
  saveStudentRatings: (ratings: Array<{ student_id: string; category: RatingCategory; rating: number | null; term?: string | null; remark?: string | null }>) =>
    apiFetch<StudentRatingCard>("/api/erp/student-ratings", { method: "PUT", body: JSON.stringify({ ratings }) }),
  /** Every child in a section with their standing — the principal's overview. */
  sectionRatings: (sectionId: string) =>
    apiFetch<StudentRatingCard[]>(`/api/erp/student-ratings/section/${sectionId}`),
  /** The logged-in student's own card. */
  myRatings: () => apiFetch<StudentRatingCard>("/api/erp/student-ratings/mine"),
  /** A guardian's view of their child's card. */
  childRatings: (childId: string) =>
    apiFetch<StudentRatingCard>(`/api/erp/guardians/me/children/${childId}/ratings`),

  // ---- Student leave (guardian-filed) ----
  /** Every request this guardian has filed, for any of their children. */
  myStudentLeave: () => apiFetch<StudentLeaveRequest[]>("/api/erp/student-leave/mine"),
  /** File leave for one of this guardian's own children. */
  applyStudentLeave: (body: { student_id: string; leave_type?: string; from_date: string; to_date: string; reason?: string; requested_by_name?: string }) =>
    apiFetch<StudentLeaveRequest>("/api/erp/student-leave/mine", { method: "POST", body: JSON.stringify(body) }),
  /** Staff view of the whole school's requests. */
  studentLeaveRequests: (status?: string) =>
    apiFetch<StudentLeaveRequest[]>(`/api/erp/student-leave${status ? `?status=${status}` : ""}`),
  /** Approve or reject one. Staff only. */
  decideStudentLeave: (id: string, status: "approved" | "rejected" | "pending") =>
    apiFetch<StudentLeaveRequest>(`/api/erp/student-leave/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }),

  // ---- Transport tracking ----
  /** Every route with its bus's latest position — the principal's fleet board. */
  fleetTracking: () => apiFetch<RouteTracking[]>("/api/erp/transport/tracking"),
  /** Record where a vehicle is. Append-only. */
  recordBusPing: (routeId: string, body: { lat: number; lng: number; speed_kmph?: number; heading_deg?: number; last_stop?: string; occupancy?: number }) =>
    apiFetch<TransportPing>(`/api/erp/transport/routes/${routeId}/ping`, { method: "POST", body: JSON.stringify(body) }),
  /** Which GPS provider feeds the buses (Traccar or Fleettrack) and whether it is connected. */
  gpsStatus: () => apiFetch<GpsStatus>("/api/erp/transport/gps-status"),
  /** The logged-in student's own bus. */
  myBus: () => apiFetch<ChildBusTracking[]>("/api/erp/transport/tracking/mine"),
  /** A guardian's Bus Tracker for one child; null when they don't use transport. */
  childBus: (childId: string) =>
    apiFetch<ChildBusTracking | null>(`/api/erp/guardians/me/children/${childId}/bus`),

  // Classes belong to a session. Pass one and the list is that session's only —
  // a school in its second year has two of every name, and an unscoped picker
  // showed "Class 1" twice with nothing to tell last year's from this year's.
  classes: (academicYearId?: string) =>
    apiFetch<Page<SchoolClass>>(
      `/api/erp/classes?limit=100${academicYearId ? `&academic_year_id=${academicYearId}` : ""}`,
    ),

  // Scope filters are applied server-side: the list is school-wide, so a class's
  // handful of subjects would otherwise sit behind pages of everyone else's.
  subjects: (scope?: { academic_year_id?: string; class_id?: string; class_year_detail_id?: string }) => {
    // Across all pages: a school that sets subjects up per class passes the API's
    // ceiling of 100, and the screens that name a slot's subject from this list
    // would then show the last classes' subjects blank.
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(scope ?? {})) if (v) qs.set(k, v);
    return fetchAllPages<Subject>((limit, offset) => {
      qs.set("limit", String(limit));
      qs.set("offset", String(offset));
      return apiFetch<Page<Subject>>(`/api/erp/subjects?${qs}`);
    });
  },

  /**
   * Sections — one class's, or every one in the school, across all pages.
   *
   * The whole-school form was capped at a single page, so a school past a
   * hundred sections lost the rest: the forms that fetch them all and filter by
   * class in the browser then showed "No sections — create one" over classes
   * that plainly have them, and Section is required, so nothing could be saved.
   * Pass `classId` wherever the question is really "which sections does THIS
   * class have" — the answer is small and does not depend on the rest of the
   * school.
   */
  sections: (classId?: string) =>
    fetchAllPages<Section>((limit, offset) =>
      apiFetch<Page<Section>>(
        `/api/erp/sections?limit=${limit}&offset=${offset}${classId ? `&class_id=${classId}` : ""}`,
      ),
    ),
  // Enrolled students per section (exact — the students list is capped at 100/page).
  sectionStudentCounts: () =>
    apiFetch<Array<{ section_id: string; count: number }>>("/api/erp/sections/student-counts"),

  /**
   * A week, whole — both of these are drawn as a complete grid, so a short
   * answer is worse than an error: a missing period looks like a free period.
   *
   * `?limit=100` is the largest page the API will serve and it is not enough.
   * `period_no` allows up to 15, so one section's week reaches 7 x 15 = 105
   * rows before any break row is counted, and a teacher's own week spans every
   * section she teaches. Past 100 the grid quietly lost its last periods —
   * Saturday first, since the rows come back ordered by day.
   */
  timetable: (section_id: string) =>
    fetchAllPages<TimetableSlot>((limit, offset) =>
      apiFetch<Page<TimetableSlot>>(
        `/api/erp/timetable?section_id=${section_id}&limit=${limit}&offset=${offset}`,
      ),
    ),
  // Every period a teacher teaches (Staff-portal "my timetable" view).
  timetableByTeacher: (teacher_id: string) =>
    fetchAllPages<TimetableSlot>((limit, offset) =>
      apiFetch<Page<TimetableSlot>>(
        `/api/erp/timetable?teacher_id=${teacher_id}&limit=${limit}&offset=${offset}`,
      ),
    ),

  // ---- LMS (read) ----
  courses: (params?: { section_id?: string; teacher_id?: string }) => {
    const q = new URLSearchParams({ limit: "100" });
    if (params?.section_id) q.set("section_id", params.section_id);
    if (params?.teacher_id) q.set("teacher_id", params.teacher_id);
    return apiFetch<Page<Course>>(`/api/lms/courses?${q.toString()}`);
  },

  course: (id: string) => apiFetch<Course>(`/api/lms/courses/${id}`),

  lessons: (courseId: string) =>
    apiFetch<Page<Lesson>>(`/api/lms/courses/${courseId}/lessons?limit=100`),

  assignments: (courseId: string) =>
    apiFetch<Page<Assignment>>(`/api/lms/courses/${courseId}/assignments?limit=100`),

  submitAssignment: (assignmentId: string, student_id: string, content: string) =>
    apiFetch<Submission>(`/api/lms/assignments/${assignmentId}/submissions`, {
      method: "POST",
      body: JSON.stringify({ student_id, content }),
    }),

  submissions: (assignmentId: string) =>
    apiFetch<Page<Submission>>(`/api/lms/assignments/${assignmentId}/submissions?limit=100`),

  // Mark sheets. `sectionId` asks for one class's, which is how the Gradebook
  // finds a sheet again — every save used to create a brand-new one, so a
  // partly entered register could not be resumed and a wrong mark could only be
  // duplicated. The server scopes this to the caller either way.
  exams: (sectionId?: string) =>
    apiFetch<Page<Exam>>(`/api/lms/exams?limit=100${sectionId ? `&section_id=${sectionId}` : ""}`),

  exam: (examId: string) => apiFetch<Exam>(`/api/lms/exams/${examId}`),

  updateExam: (examId: string, body: Partial<ExamInput>) =>
    apiFetch<Exam>(`/api/lms/exams/${examId}`, { method: "PATCH", body: JSON.stringify(body) }),

  examResults: (examId: string) =>
    apiFetch<Page<ExamResult>>(`/api/lms/exams/${examId}/results?limit=100`),

  // ---- LMS (write — teacher/admin) ----
  createCourse: (body: CourseInput) =>
    apiFetch<Course>("/api/lms/courses", { method: "POST", body: JSON.stringify(body) }),

  // Editing and removal both existed only as gaps: the PATCH worked and nothing
  // called it, and DELETE answered 405, so a course created by mistake could
  // never be removed by anybody. The API refuses to delete one that pupils have
  // already submitted work against — archive that instead.
  updateCourse: (id: string, body: Partial<CourseInput> & { status?: string }) =>
    apiFetch<Course>(`/api/lms/courses/${id}`, { method: "PATCH", body: JSON.stringify(body) }),

  deleteCourse: (id: string) =>
    apiFetch<void>(`/api/lms/courses/${id}`, { method: "DELETE" }),

  createLesson: (courseId: string, body: LessonInput) =>
    apiFetch<Lesson>(`/api/lms/courses/${courseId}/lessons`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  createAssignment: (courseId: string, body: AssignmentInput) =>
    apiFetch<Assignment>(`/api/lms/courses/${courseId}/assignments`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  gradeSubmission: (submissionId: string, points: number, feedback?: string) =>
    apiFetch<{ id: string; points: string }>(`/api/lms/submissions/${submissionId}/grade`, {
      method: "POST",
      body: JSON.stringify({ points, feedback }),
    }),

  createExam: (body: ExamInput) =>
    apiFetch<Exam>("/api/lms/exams", { method: "POST", body: JSON.stringify(body) }),

  recordResult: (examId: string, body: ExamResultInput) =>
    apiFetch<ExamResult>(`/api/lms/exams/${examId}/results`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // ---- ERP writes (admin) ----
  academicYears: () => apiFetch<Page<AcademicYear>>("/api/erp/academic-years?limit=100"),
  createAcademicYear: (body: Record<string, unknown>) =>
    apiFetch<AcademicYear>("/api/erp/academic-years", { method: "POST", body: JSON.stringify(body) }),
  deleteAcademicYear: (id: string) =>
    apiFetch<void>(`/api/erp/academic-years/${id}`, { method: "DELETE" }),
  updateAcademicYear: (id: string, body: Record<string, unknown>) =>
    apiFetch<AcademicYear>(`/api/erp/academic-years/${id}`, { method: "PATCH", body: JSON.stringify(body) }),

  // Beyond name/level the Add Class screen also sends session, department,
  // class type, code, description and the enabled flag — see ClassCreate.
  createClass: (body: { name: string } & Record<string, unknown>) =>
    apiFetch<SchoolClass>("/api/erp/classes", { method: "POST", body: JSON.stringify(body) }),
  deleteClass: (id: string) =>
    apiFetch<void>(`/api/erp/classes/${id}`, { method: "DELETE" }),
  updateClass: (id: string, body: Record<string, unknown>) =>
    apiFetch<SchoolClass>(`/api/erp/classes/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  // Per-year class configuration (Add Class Details). Saved as a whole form —
  // the PUT upserts every year at once, keyed on class + session + year_no.
  classDetails: (classId: string, academicYearId?: string) =>
    apiFetch<ClassYearDetail[]>(
      `/api/erp/class-details?class_id=${classId}${academicYearId ? `&academic_year_id=${academicYearId}` : ""}`,
    ),
  saveClassDetails: (body: {
    class_id: string;
    academic_year_id?: string | null;
    years: Array<{
      year_no: number; name?: string | null; code?: string | null;
      max_internal_exam?: number | null; best_internal_count?: number | null;
      elective_subject_count?: number | null; is_enabled?: boolean;
    }>;
  }) =>
    apiFetch<ClassYearDetail[]>("/api/erp/class-details", { method: "PUT", body: JSON.stringify(body) }),
  createSection: (body: { class_id: string; name: string; capacity?: number; class_teacher_id?: string | null }) =>
    apiFetch<Section>("/api/erp/sections", { method: "POST", body: JSON.stringify(body) }),
  updateSection: (id: string, body: { name?: string; capacity?: number; class_teacher_id?: string | null; assistant_teacher_id?: string | null }) =>
    apiFetch<Section>(`/api/erp/sections/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSection: (id: string) =>
    apiFetch<void>(`/api/erp/sections/${id}`, { method: "DELETE" }),
  createSubject: (body: { name: string; code: string } & Record<string, unknown>) =>
    apiFetch<Subject>("/api/erp/subjects", { method: "POST", body: JSON.stringify(body) }),
  deleteSubject: (id: string) =>
    apiFetch<void>(`/api/erp/subjects/${id}`, { method: "DELETE" }),
  updateSubject: (id: string, body: Record<string, unknown>) =>
    apiFetch<Subject>(`/api/erp/subjects/${id}`, { method: "PATCH", body: JSON.stringify(body) }),

  // ---- Teaching assignments: who teaches which subject to which section ----
  teachingGrid: (classId: string) =>
    apiFetch<TeachingGrid>(`/api/erp/teaching-assignments/grid?class_id=${encodeURIComponent(classId)}`),
  /** Make `staffId` the subject teacher of a section's subject (null clears it). */
  setTeachingCell: (body: { section_id: string; subject_id: string; staff_id: string | null; periods_per_week?: number | null }) =>
    apiFetch<TeachingAssignment | { staff_id: null }>("/api/erp/teaching-assignments/cell", { method: "PUT", body: JSON.stringify(body) }),
  addTeachingAssignment: (body: { section_id: string; subject_id: string; staff_id: string; role: "co-teacher" | "lab" }) =>
    apiFetch<TeachingAssignment>("/api/erp/teaching-assignments", { method: "POST", body: JSON.stringify(body) }),
  endTeachingAssignment: (id: string) =>
    apiFetch<void>(`/api/erp/teaching-assignments/${id}`, { method: "DELETE" }),
  teachingAssignments: (opts: { section_id?: string; staff_id?: string } = {}) =>
    apiFetch<TeachingAssignment[]>(`/api/erp/teaching-assignments?${new URLSearchParams(opts as Record<string, string>).toString()}`),
  myTeachingAssignments: () => apiFetch<MyTeachingAssignment[]>("/api/erp/teaching-assignments/mine"),
  unmatchedSubjectMappings: () => apiFetch<UnmatchedMapping[]>("/api/erp/teaching-assignments/unmatched"),
  /** The signed-in student's class teacher and subject teachers. */
  myTeachers: () => apiFetch<SectionTeachers>("/api/erp/students/me/teachers"),
  /** A parent's own child's class teacher and subject teachers. */
  childTeachers: (childId: string) =>
    apiFetch<SectionTeachers>(`/api/erp/guardians/me/children/${encodeURIComponent(childId)}/teachers`),
  /** The number the next admission will be issued (not reserved). */
  nextAdmissionNo: () => apiFetch<{ admission_no: string }>("/api/erp/students/next-admission-no"),
  /**
   * source: "import" for a bulk import, "platform" for the super-admin's roll.
   * Neither is an admission typed into a form, so the school's "Require Aadhaar
   * at admission" rule (Admission Settings) is not applied to them.
   */
  createStudent: (body: Record<string, unknown>, opts?: { source?: "import" | "platform" }) =>
    apiFetch<StudentRecord>(`/api/erp/students${opts?.source ? `?source=${opts.source}` : ""}`, { method: "POST", body: JSON.stringify(body) }),
  updateStudent: (id: string, body: Record<string, unknown>) =>
    apiFetch<StudentRecord>(`/api/erp/students/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteStudent: (id: string) =>
    apiFetch<void>(`/api/erp/students/${id}`, { method: "DELETE" }),
  /**
   * Renumber a section's roll numbers 1..N in alphabetical order of name, in
   * one transaction. Admitting a student shifts everyone after them, which is a
   * permutation of the numbers in use: sent one PATCH at a time, each one is
   * refused because the number it wants is still held (STU-016).
   */
  resequenceSectionRolls: (sectionId: string) =>
    apiFetch<{ updated: number }>(`/api/erp/students/sections/${sectionId}/resequence-rolls`, { method: "POST" }),

  /**
   * Every guardian on record.
   *
   * Paged for the same reason `students` is: a school with 391 students has
   * roughly 492 guardians, and one capped request made the Parents screen count
   * "Total Parents 100" and list only those — with no sign the other four
   * hundred existed. Classes, houses, exams and fee heads are left as a single
   * request on purpose; measured against a real school they sit well under the
   * cap, and paging them would cost a round trip to discover nothing.
   */
  guardians: () =>
    fetchAllPages<GuardianRecord>((limit, offset) =>
      apiFetch<Page<GuardianRecord>>(`/api/erp/guardians?limit=${limit}&offset=${offset}`),
    ),
  addGuardian: (studentId: string, body: Record<string, unknown>) =>
    apiFetch<GuardianRecord>(`/api/erp/students/${studentId}/guardians`, { method: "POST", body: JSON.stringify(body) }),
  updateGuardian: (guardianId: string, body: {
    first_name?: string; last_name?: string | null; relation?: string; phone?: string | null; email?: string | null;
  }) => apiFetch<GuardianRecord>(`/api/erp/guardians/${guardianId}`, { method: "PATCH", body: JSON.stringify(body) }),

  createStaff: (body: Record<string, unknown>) =>
    apiFetch<StaffRecord>("/api/erp/staff", { method: "POST", body: JSON.stringify(body) }),
  updateStaff: (id: string, body: Record<string, unknown>) =>
    apiFetch<StaffRecord>(`/api/erp/staff/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteStaff: (id: string) =>
    apiFetch<void>(`/api/erp/staff/${id}`, { method: "DELETE" }),

  createTimetableSlot: (body: Record<string, unknown>) =>
    apiFetch<TimetableSlot>("/api/erp/timetable", { method: "POST", body: JSON.stringify(body) }),
  updateTimetableSlot: (id: string, body: Record<string, unknown>) =>
    apiFetch<TimetableSlot>(`/api/erp/timetable/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTimetableSlot: (id: string) =>
    apiFetch<void>(`/api/erp/timetable/${id}`, { method: "DELETE" }),
  // Auto-build a full weekly timetable for a section from the school's subjects.
  generateTimetable: (body: {
    section_id: string;
    periods_per_day?: number;
    days?: number;
    period_minutes?: number;
    start_hour?: number;
    lunch_after?: number;
    lunch_minutes?: number;
    overwrite?: boolean;
  }) => apiFetch<{ created: number; days: number; periods_per_day: number; subjects_used: number; teachers_used: number; expert_matched: number }>(
    "/api/erp/timetable/generate",
    { method: "POST", body: JSON.stringify(body) },
  ),

  // ---- Parent logins (Mobile App) ----
  parentLogins: (params: { class_id?: string; phone?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.class_id) q.set("class_id", params.class_id);
    if (params.phone) q.set("phone", params.phone);
    const s = q.toString();
    return apiFetch<ParentLoginRow[]>(`/api/erp/parent-logins${s ? `?${s}` : ""}`);
  },
  createParentLogin: (body: { student_id: string; email?: string }) =>
    apiFetch<ParentLoginCreated>("/api/erp/parent-logins", { method: "POST", body: JSON.stringify(body) }),
  setParentLoginState: (guardianId: string, isActive: boolean) =>
    apiFetch<ParentLoginRow>(`/api/erp/parent-logins/${guardianId}`, {
      method: "PATCH", body: JSON.stringify({ is_active: isActive }),
    }),
  resetParentPassword: (guardianId: string) =>
    apiFetch<ParentLoginCreated>(`/api/erp/parent-logins/${guardianId}/reset-password`, { method: "POST" }),

  // A student's OWN login. It could only ever be made in the one moment the
  // full admission form was saved with an e-mail in it; admitted from the
  // pipeline or imported in bulk, the child had none and no screen could give
  // them one — `StudentUpdate` carries no user_id, deliberately.
  // password: what the school typed; left out, the server generates one.
  createStudentLogin: (body: { student_id: string; email?: string; password?: string }) =>
    apiFetch<StudentLoginCreated>("/api/erp/student-logins", { method: "POST", body: JSON.stringify(body) }),
  resetStudentPassword: (studentId: string, password?: string) =>
    apiFetch<StudentLoginCreated>(`/api/erp/student-logins/${studentId}/reset-password`, {
      method: "POST",
      ...(password ? { body: JSON.stringify({ password }) } : {}),
    }),

  // ---- Setup module (Configuration) ----
  // Singleton config documents (general, grading, admission, …) keyed by name.
  getSetting: <T = Record<string, unknown>>(key: string) =>
    apiFetch<SchoolSetting<T>>(`/api/erp/settings/${key}`),
  putSetting: <T = Record<string, unknown>>(key: string, value: T) =>
    apiFetch<SchoolSetting<T>>(`/api/erp/settings/${key}`, {
      method: "PUT",
      body: JSON.stringify({ value }),
    }),
  // The school day (Setup > School Profile's class timing, else the timetable,
  // else 08:30-14:30) and the school's own date and time. Any signed-in member
  // of the school may read it; the rules built on it are the server's.
  schoolHours: () => apiFetch<SchoolHours>("/api/erp/school-hours"),
  // The school's logo (Setup -> General), for any signed-in member: the staff,
  // student and parent portals show it where the principal portal does.
  // logo_url is null when the school has none (Principal sheet round 11, BUG-164).
  schoolBranding: () => apiFetch<{ logo_url: string | null; logo_name: string | null }>("/api/erp/school-branding"),
  // ---- Library (catalog + issued books) — gated by the library:* permission so
  // a librarian (staff role) can run it from the Staff Portal. JSON doc per key. ----
  getLibrary: <T = Record<string, unknown>>(key: string) =>
    apiFetch<SchoolSetting<T>>(`/api/erp/library/${key}`),
  putLibrary: <T = Record<string, unknown>>(key: string, value: T) =>
    apiFetch<SchoolSetting<T>>(`/api/erp/library/${key}`, {
      method: "PUT",
      body: JSON.stringify({ value }),
    }),

  // Houses (collection)
  houses: () => apiFetch<Page<House>>("/api/erp/houses?limit=100"),
  createHouse: (body: HouseInput) =>
    apiFetch<House>("/api/erp/houses", { method: "POST", body: JSON.stringify(body) }),
  updateHouse: (id: string, body: Partial<HouseInput>) =>
    apiFetch<House>(`/api/erp/houses/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteHouse: (id: string) =>
    apiFetch<{ message: string }>(`/api/erp/houses/${id}`, { method: "DELETE" }),
  /** The students in a house (their current enrollment's house). */
  houseMembers: (id: string) =>
    apiFetch<{ student_id: string; name: string; admission_no: string | null; gender: string | null; band: string }[]>(`/api/erp/houses/${id}/members`),
  /** Put students in a house (moving them from any other) or take them out. */
  setHouseMembers: (id: string, body: { add?: string[]; remove?: string[] }) =>
    apiFetch<{ message: string }>(`/api/erp/houses/${id}/members`, { method: "PUT", body: JSON.stringify(body) }),
  /** Place every enrolled student who is in no house, evenly, into a house that takes their class. */
  autoAssignHouses: () =>
    apiFetch<{ message: string }>("/api/erp/houses/auto-assign", { method: "POST" }),
  /** Award points to a house; the reason is kept in the setup audit trail. */
  awardHousePoints: (id: string, body: { points: number; reason?: string }) =>
    apiFetch<House>(`/api/erp/houses/${id}/points`, { method: "POST", body: JSON.stringify(body) }),

  // Setup audit trail
  setupAudit: () => apiFetch<Page<SetupAuditEntry>>("/api/erp/setup/audit?limit=100"),

  // ---- User preferences (Teacher/Student/Parent/Tutor/Staff setup) ----
  // Per-user config docs keyed by name (notifications, privacy, …).
  getPreference: <T = Record<string, unknown>>(key: string) =>
    apiFetch<SchoolSetting<T>>(`/api/erp/preferences/${key}`),
  putPreference: <T = Record<string, unknown>>(key: string, value: T) =>
    apiFetch<SchoolSetting<T>>(`/api/erp/preferences/${key}`, {
      method: "PUT",
      body: JSON.stringify({ value }),
    }),

  // ---- Tenancy / Super Admin control plane ----
  // Superadmin: list every school on the platform (control plane).
  //
  // `includeArchived: false` drops soft-deleted tenants, which is what a screen
  // means when it says "schools on the platform". Counting them is what made the
  // dashboard report 13 while the directory reported 5.
  schools: (opts?: { includeArchived?: boolean; status?: string; offset?: number }) => {
    const q = new URLSearchParams({ limit: "100" });
    if (opts?.includeArchived === false) q.set("include_archived", "false");
    // 100 is the server's largest page; a caller that needs every school reads on.
    if (opts?.offset) q.set("offset", String(opts.offset));
    if (opts?.status) q.set("status_filter", opts.status);
    return apiFetch<Page<School>>(`/api/tenancy/schools?${q.toString()}`);
  },
  school: (schoolId: string) => apiFetch<School>(`/api/tenancy/schools/${schoolId}`),
  /** Superadmin: the logo on a school's Setup > General (an image data URL), or nulls. */
  schoolLogo: (schoolId: string) =>
    apiFetch<{ logo_url: string | null; logo_name: string | null }>(`/api/tenancy/schools/${schoolId}/logo`),
  createSchool: (body: {
    name: string; slug: string; plan?: string; status?: string;
    phone?: string | null; city?: string | null; address?: string | null;
  }) =>
    apiFetch<School>("/api/tenancy/schools", { method: "POST", body: JSON.stringify(body) }),
  updateSchool: (schoolId: string, body: {
    name?: string; status?: string; plan?: string;
    phone?: string | null; city?: string | null; address?: string | null;
    institution_type?: "school" | "college";
    /** A content-bank board code; "" unsets it. */
    board?: string;
  }) =>
    apiFetch<School>(`/api/tenancy/schools/${schoolId}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSchool: (schoolId: string) =>
    apiFetch<School>(`/api/tenancy/schools/${schoolId}`, { method: "DELETE" }),
  // Does a login already exist for this address, and where does it hold roles?
  // Asked BEFORE onboarding, so the operator is warned rather than discovering
  // afterwards that they reset a stranger's password.
  checkAdminEmail: (email: string) =>
    apiFetch<{ email: string; exists: boolean; full_name: string | null; schools: string[] }>(
      `/api/tenancy/schools/admins/check-email?email=${encodeURIComponent(email)}`,
    ),
  // Onboard a tenant and its owner login as ONE transaction. A failure part-way
  // rolls the school back instead of leaving an orphan tenant with no owner, and
  // an existing login keeps its password unless `reset_existing_password` says
  // otherwise.
  provisionSchool: (body: {
    school: {
      name: string; slug: string; plan?: string; status?: string;
      phone?: string | null; city?: string | null; address?: string | null;
      institution_type?: "school" | "college"; board?: string | null;
    };
    admin: { email: string; password: string; full_name?: string; role?: string };
    reset_existing_password?: boolean;
    /** Starts the school's own profile (Setup > General) with the place and board. */
    profile?: SchoolProfileSeed | null;
  }) =>
    apiFetch<{
      school: School; admin_email: string; admin_existed: boolean;
      password_set: boolean; temp_password: string | null; emailed: boolean; profile_seeded?: boolean;
      logo_saved?: boolean;
      /** The school's own sign-in page, when every school has its own address. */
      login_url?: string | null;
    }>("/api/tenancy/schools/provision", { method: "POST", body: JSON.stringify(body) }),
  provisionSchoolAdmin: (
    schoolId: string,
    body: { email: string; password: string; full_name?: string; role?: string },
  ) => apiFetch<Membership & { existed: boolean }>(`/api/tenancy/schools/${schoolId}/admins`, {
    method: "POST", body: JSON.stringify(body),
  }),
  // Superadmin: reset an existing school owner/admin login's password (by email)
  // and email the new temporary password to them.
  resetSchoolAdminPassword: (body: { email: string; password: string; school_name?: string }) =>
    apiFetch<{ ok: boolean; email: string; emailed: boolean }>("/api/tenancy/schools/admins/reset-password", {
      method: "POST", body: JSON.stringify(body),
    }),
  // Principal: provision a login for a teacher/staff of their own school and email the temp password.
  // 409s ("already exists") if this email already has a staff login in the school.
  // `password` lets the Add Employee form choose (or generate) the credential;
  // omitted, the server generates a readable temporary one.
  provisionMemberLogin: (body: { email: string; full_name?: string; role?: string; password?: string }) =>
    // temp_password is null (password_set false) when the email already had a
    // login — someone at another school, say: it joins this school with the
    // password its owner uses, which this school may not change.
    apiFetch<{ user_id: string; email: string; role: string; temp_password: string | null; password_set: boolean; emailed: boolean; existed: boolean }>(
      "/api/tenancy/schools/me/members", { method: "POST", body: JSON.stringify(body) },
    ),
  // Issue a new password for an existing member of the caller's school and get it
  // back, so the office can hand it over instead of relying on the email landing.
  setMemberPassword: (body: { email: string; password?: string; full_name?: string; role?: string }) =>
    apiFetch<{ email: string; password: string; emailed: boolean; created_login: boolean }>(
      "/api/tenancy/schools/me/members/password", { method: "POST", body: JSON.stringify(body) },
    ),
  // Re-sync an existing member's login role after their designation/role changes.
  // Safe no-op (updated:false) if the person has no login yet.
  updateMemberRole: (body: { email: string; role: string }) =>
    apiFetch<{ updated: boolean; role: string; reason?: string }>(
      "/api/tenancy/schools/me/members/role", { method: "PATCH", body: JSON.stringify(body) },
    ),
  // Public self-service password reset: emails a new temporary password. Always
  // resolves with a generic message (never reveals whether the email is registered).
  forgotPassword: (email: string) =>
    apiFetch<{ message: string }>("/api/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) }),
  platformStats: (token?: string) => apiFetch<PlatformStats>("/api/tenancy/stats", {}, token),

  // Backend health. The single-port backend mounts every service into one app
  // and reports which of them loaded, so this is the real basis for a service
  // status panel. Served from the gateway root; the portals expose it under
  // /api/platform-health via a rewrite so the browser stays same-origin.
  platformHealth: () =>
    apiFetch<{ status: string; service: string; loaded: string[]; failed: Record<string, string> }>(
      "/api/platform-health",
    ),

  // ---- Super-Admin platform settings (platform-wide, not school-scoped) ----
  getPlatformSetting: <T = Record<string, unknown>>(key: string, token?: string) =>
    apiFetch<SchoolSetting<T>>(`/api/tenancy/platform-settings/${key}`, {}, token),
  // `ifUnmodifiedSince` is the `updated_at` the edit started from — pass the
  // string the GET returned, verbatim. Re-serialising it through `new Date()`
  // drops the sub-millisecond digits Postgres keeps, which the server would
  // then read as "someone else wrote after you" on every save. Omit it and the
  // write stays last-wins.
  putPlatformSetting: <T = Record<string, unknown>>(
    key: string,
    value: T,
    ifUnmodifiedSince?: string | null,
    token?: string,
  ) =>
    apiFetch<SchoolSetting<T>>(`/api/tenancy/platform-settings/${key}`, {
      method: "PUT",
      body: JSON.stringify(
        ifUnmodifiedSince ? { value, if_unmodified_since: ifUnmodifiedSince } : { value },
      ),
    }, token),
  activityLog: (token?: string) =>
    apiFetch<Page<ActivityLog>>("/api/tenancy/activity?limit=100", {}, token),
  // One page of the platform audit trail. The Security screen shows the newest
  // 100; the compliance export walks the whole log with this.
  activityLogPage: (limit = 100, offset = 0, token?: string) =>
    apiFetch<Page<ActivityLog>>(
      `/api/tenancy/activity?limit=${limit}&offset=${offset}`, {}, token,
    ),
  // The audit trail filtered by the server: `q` is text in the action, actor or
  // target, and `meta.total` is what matched. The Security page used to search
  // only the newest 100 rows it had loaded (BUG-018).
  activityLogSearch: (
    p: { limit?: number; offset?: number; q?: string; action?: string[]; date_from?: string; date_to?: string },
    token?: string,
  ) => {
    const qs = new URLSearchParams({ limit: String(p.limit ?? 50), offset: String(p.offset ?? 0) });
    if (p.q?.trim()) qs.set("q", p.q.trim());
    for (const a of p.action ?? []) qs.append("action", a);
    if (p.date_from) qs.set("date_from", p.date_from);
    if (p.date_to) qs.set("date_to", p.date_to);
    return apiFetch<Page<ActivityLog>>(`/api/tenancy/activity?${qs}`, {}, token);
  },
  // Whole-log figures for the Security page's cards; `since` is the reader's
  // local midnight, so "today" means their today.
  activityStats: (since?: string, token?: string) =>
    apiFetch<{ total: number; today: number; actors: number; areas: number }>(
      `/api/tenancy/activity/stats${since ? `?since=${encodeURIComponent(since)}` : ""}`, {}, token,
    ),
  // Public: is the platform in a declared maintenance window? Read by every
  // portal so the switch actually takes them offline.
  maintenanceState: () =>
    apiFetch<{ enabled: boolean; banner: string | null; allow_superadmin: boolean }>(
      "/api/tenancy/maintenance",
    ),
  // Pass the superadmin's no-school token to get platform-wide (all-school) totals
  // even while a specific school is being managed.
  platformAnalytics: (token?: string) =>
    apiFetch<PlatformOverview>("/api/analytics/platform", {}, token),

  schoolMemberships: (schoolId: string) =>
    apiFetch<Page<Membership>>(`/api/tenancy/schools/${schoolId}/memberships?limit=100`),
  addMember: (schoolId: string, body: { email?: string; user_id?: string; role: string }) =>
    apiFetch<Membership>(`/api/tenancy/schools/${schoolId}/memberships`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  removeMember: (membershipId: string) =>
    apiFetch<{ message: string }>(`/api/tenancy/memberships/${membershipId}`, { method: "DELETE" }),

  // ---- AI Engine (Module 13) ----
  aiProvider: () => apiFetch<ProviderInfo>("/api/ai/provider"),
  // Whether AI is on for this school and which tools its plan includes.
  aiPolicy: () => apiFetch<AiPolicy>("/api/ai/policy"),

  // Portal AI assistant (agentic — answers from the caller's own ERP data).
  //
  // Every reply carries `quota`: four free questions per person per portal, then
  // the answer is the upgrade prompt instead. The field is optional so a portal
  // built against an older backend still type-checks.
  assistantAsk: (body: { question: string; persona: string; conversation_id?: string }) =>
    apiFetch<{ conversation_id: string; answer: string; quota?: TrialQuota }>("/api/ai/assistant/ask", { method: "POST", body: JSON.stringify(body) }),
  // What's left, without spending one — for showing the counter on open.
  assistantQuota: (persona: string) =>
    apiFetch<TrialQuota>(`/api/ai/assistant/quota?persona=${encodeURIComponent(persona)}`),
  // "Book a demo" / "Get Plus" from the trial wall.
  assistantLead: (body: {
    intent: "demo" | "plus";
    name: string;
    phone: string;
    persona: string;
    email?: string;
    school_name?: string;
    note?: string;
  }) => apiFetch<{ ok: boolean; message: string }>("/api/ai/assistant/lead", { method: "POST", body: JSON.stringify(body) }),

  /** A teacher's quiz or assignment draft, grounded in their notes. Saves nothing. */
  aiTeacherGenerate: (body: AiGenerateRequest) =>
    apiFetch<AiGenerateResult>("/api/ai/teacher/generate", { method: "POST", body: JSON.stringify(body) }),

  // AI Tutor
  tutorAsk: (body: { question: string; course_id?: string; conversation_id?: string }) =>
    apiFetch<TutorAnswer>("/api/ai/tutor/ask", { method: "POST", body: JSON.stringify(body) }),
  tutorConversations: () =>
    apiFetch<Page<AiConversation>>("/api/ai/tutor/conversations?limit=100"),
  tutorMessages: (conversationId: string) =>
    apiFetch<Page<AiMessage>>(`/api/ai/tutor/conversations/${conversationId}?limit=100`),

  // Knowledge corpus
  aiDocuments: (courseId?: string) =>
    apiFetch<Page<AiDocument>>(
      `/api/ai/documents?limit=100${courseId ? `&course_id=${courseId}` : ""}`,
    ),
  ingestDocument: (body: {
    title: string;
    content: string;
    source_type?: string;
    course_id?: string;
  }) => apiFetch<AiDocument>("/api/ai/documents", { method: "POST", body: JSON.stringify(body) }),
  deleteDocument: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/ai/documents/${id}`, { method: "DELETE" }),

  // AI Reports
  aiReports: (studentId?: string) =>
    apiFetch<Page<AiReport>>(
      `/api/ai/reports?limit=100${studentId ? `&student_id=${studentId}` : ""}`,
    ),
  generateReport: (body: {
    student_name: string;
    student_id?: string;
    kind?: string;
    subjects: SubjectScore[];
    notes?: string;
  }) => apiFetch<AiReport>("/api/ai/reports", { method: "POST", body: JSON.stringify(body) }),

  // ---- Home Tutor marketplace (Module 14) ----
  // Browse / demand side
  tutorBrowse: (params?: { subject?: string; mode?: string }) => {
    const q = new URLSearchParams({ limit: "100" });
    if (params?.subject) q.set("subject", params.subject);
    if (params?.mode) q.set("mode", params.mode);
    return apiFetch<Page<TutorProfile>>(`/api/tutoring/profiles?${q.toString()}`);
  },
  tutorProfile: (id: string) => apiFetch<TutorProfile>(`/api/tutoring/profiles/${id}`),
  tutorProfileReviews: (id: string) =>
    apiFetch<Page<TutorReview>>(`/api/tutoring/profiles/${id}/reviews?limit=100`),
  createBooking: (body: {
    tutor_profile_id: string;
    subject: string;
    scheduled_at: string;
    duration_mins?: number;
    mode?: string;
    student_id?: string;
    notes?: string;
  }) => apiFetch<TutorBooking>("/api/tutoring/bookings", { method: "POST", body: JSON.stringify(body) }),
  myBookings: () => apiFetch<Page<TutorBooking>>("/api/tutoring/bookings/me?limit=100"),
  reviewBooking: (bookingId: string, body: { rating: number; comment?: string }) =>
    apiFetch<TutorReview>(`/api/tutoring/bookings/${bookingId}/review`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // Tutor / supply side
  myTutorProfile: () => apiFetch<TutorProfile>("/api/tutoring/profiles/me"),
  createTutorProfile: (body: Record<string, unknown>) =>
    apiFetch<TutorProfile>("/api/tutoring/profiles", { method: "POST", body: JSON.stringify(body) }),
  updateTutorProfile: (body: Record<string, unknown>) =>
    apiFetch<TutorProfile>("/api/tutoring/profiles/me", { method: "PATCH", body: JSON.stringify(body) }),
  incomingBookings: () => apiFetch<Page<TutorBooking>>("/api/tutoring/bookings/incoming?limit=100"),
  updateBookingStatus: (bookingId: string, status: string) =>
    apiFetch<TutorBooking>(`/api/tutoring/bookings/${bookingId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),

  // ---- Communication (Module 15) ----
  // Announcements
  announcements: () => apiFetch<Page<Announcement>>("/api/comm/announcements?limit=100"),
  postAnnouncement: (body: {
    title: string;
    body: string;
    audience_type?: string;
    audience_value?: string;
    is_pinned?: boolean;
    /** Display window (YYYY-MM-DD). Omit either end for no bound. */
    starts_on?: string | null;
    ends_on?: string | null;
  }) => apiFetch<Announcement>("/api/comm/announcements", { method: "POST", body: JSON.stringify(body) }),
  updateAnnouncement: (id: string, body: Partial<{
    title: string;
    body: string;
    audience_type: string;
    audience_value: string | null;
    is_pinned: boolean;
    starts_on: string | null;
    ends_on: string | null;
  }>) => apiFetch<Announcement>(`/api/comm/announcements/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteAnnouncement: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/comm/announcements/${id}`, { method: "DELETE" }),

  // Outbound sends (Student / Employee / Student App / WhatsApp / Daily Diary).
  // The server resolves the audience to real people, delivers to their
  // notification feed and records the outcome — the page just says who and what.
  sendOutbound: (body: {
    channel: "sms" | "email" | "app" | "whatsapp" | "diary";
    /** Names the row in Configuration > Enable/Disable Auto Notification that
     *  governs this send, when it is an automatic one. */
    event?: string;
    audience_type?: "school" | "role" | "section" | "students" | "staff";
    audience_value?: string | null;
    /** Student or staff record ids, for the `students` / `staff` audiences. */
    ids?: string[];
    audience_label?: string;
    template?: string | null;
    subject?: string | null;
    body: string;
    /** E-mail / SMS: refuse the send (422, nothing delivered) when the server
     *  has no provider for the channel, instead of delivering it in-app only. */
    require_channel?: boolean;
  }) => apiFetch<OutboundMessage>("/api/comm/outbound", { method: "POST", body: JSON.stringify(body) }),
  /** A message to families who have enquired, to the phone or e-mail on each enquiry; {child} {parent} {class} {school} filled in. */
  sendToProspects: (body: { application_ids: string[]; channel: "sms" | "email"; subject?: string; body: string; mark_contacted?: boolean }) =>
    apiFetch<OutboundMessage>("/api/comm/outbound/prospects", { method: "POST", body: JSON.stringify(body) }),
  /** One notification to the caller only — how a template reads, without messaging anyone else. */
  sendTestNotification: (title: string, body: string) =>
    apiFetch<{ ok: boolean }>("/api/comm/notifications/test", { method: "POST", body: JSON.stringify({ title, body }) }),
  channelUsage: (channel: "sms" | "whatsapp" | "email" | "app") =>
    apiFetch<ChannelUsage>(`/api/comm/outbound/usage?channel=${channel}`),
  /** The send log, newest first; `from` / `to` (YYYY-MM-DD, both inclusive, on
   *  the school's clock) narrow it to the days sent. */
  outboundMessages: (channel?: string, range?: { from?: string; to?: string }) =>
    apiFetch<Page<OutboundMessage>>(
      `/api/comm/outbound?limit=100${channel ? `&channel=${encodeURIComponent(channel)}` : ""}` +
        `${range?.from ? `&from=${range.from}` : ""}${range?.to ? `&to=${range.to}` : ""}`,
    ),

  // Direct messages
  conversations: () => apiFetch<Page<CommConversation>>("/api/comm/conversations?limit=100"),
  startConversation: (recipientUserId: string) =>
    apiFetch<CommConversation>("/api/comm/conversations", {
      method: "POST",
      body: JSON.stringify({ recipient_user_id: recipientUserId }),
    }),
  // limit=100 is the API's MAX_LIMIT (skolar_common.pagination). This asked for
  // 200, so EVERY thread open answered 422 and the portal rendered the failure
  // as the ordinary "No messages yet" empty state — a student could never read
  // a message that was sitting right there.
  //
  // The newest 100, in reading order; `before` (the oldest message id you have)
  // pages back. `total` is the whole thread, so more remain while it exceeds
  // what you hold.
  conversationMessages: (conversationId: string, before?: string) =>
    apiFetch<Page<CommMessage>>(
      `/api/comm/conversations/${conversationId}/messages?limit=100${before ? `&before=${encodeURIComponent(before)}` : ""}`,
    ),
  /** `attachments`: photos (JPG, PNG, WebP) or PDFs, at most 3 of 5 MB each, as base64. */
  sendMessage: (conversationId: string, body: string, attachments?: Array<{ file_name: string; content_type: string; data_b64: string }>) =>
    apiFetch<CommMessage>(`/api/comm/conversations/${conversationId}/messages`, {
      method: "POST",
      body: JSON.stringify(attachments?.length ? { body, attachments } : { body }),
    }),
  /** Your own message, within 15 minutes of sending it. */
  editMessage: (messageId: string, body: string) =>
    apiFetch<CommMessage>(`/api/comm/messages/${messageId}`, { method: "PATCH", body: JSON.stringify({ body }) }),
  deleteMessage: (messageId: string) =>
    apiFetch<CommMessage>(`/api/comm/messages/${messageId}`, { method: "DELETE" }),
  messageAttachment: (messageId: string, index: number) =>
    apiFetch<{ file_name: string; content_type: string; data_b64: string }>(`/api/comm/messages/${messageId}/attachments/${index}`),
  /** Archive, mute, mark unread or block a thread, for yourself only. */
  setConversationPrefs: (
    conversationId: string,
    prefs: { archived?: boolean; muted?: boolean; unread?: boolean; blocked?: boolean },
  ) =>
    apiFetch<{ ok: boolean }>(`/api/comm/conversations/${conversationId}/prefs`, { method: "PATCH", body: JSON.stringify(prefs) }),
  /** Report the other person to the principal: one message of theirs
   *  (`message_id`) or the chat. `block` blocks them in the same step. */
  reportConversation: (
    conversationId: string,
    report: { reason: MessageReportReason; note?: string; message_id?: string; block?: boolean },
  ) =>
    apiFetch<MessageReport>(`/api/comm/conversations/${conversationId}/report`, {
      method: "POST",
      body: JSON.stringify(report),
    }),
  /** Principal only: the school's message reports, newest first. */
  messageReports: (status?: "open" | "reviewed" | "dismissed") =>
    apiFetch<Page<MessageReport>>(`/api/comm/message-reports?limit=100${status ? `&status=${status}` : ""}`),
  messageReportsOpenCount: () => apiFetch<{ open: number }>("/api/comm/message-reports/open-count"),
  resolveMessageReport: (reportId: string, status: "open" | "reviewed" | "dismissed", resolutionNote?: string) =>
    apiFetch<MessageReport>(`/api/comm/message-reports/${reportId}`, {
      method: "PATCH",
      body: JSON.stringify({ status, resolution_note: resolutionNote || null }),
    }),
  /** Delete the chat for yourself: its history leaves your view and the thread
   *  your list until a new message arrives. The other person keeps theirs. */
  deleteConversation: (conversationId: string) =>
    apiFetch<{ ok: boolean }>(`/api/comm/conversations/${conversationId}`, { method: "DELETE" }),
  markConversationRead: (conversationId: string) =>
    apiFetch<{ ok: boolean }>(`/api/comm/conversations/${conversationId}/read`, { method: "PATCH" }),
  messagesUnread: () => apiFetch<{ unread: number }>("/api/comm/messages/unread-count"),
  // People the caller can message (staff↔parents), name-resolved for the UI.
  messageContacts: () =>
    apiFetch<Array<{ user_id: string; name: string; role: string; kind: string; last_seen?: string | null }>>("/api/comm/contacts"),

  // Notifications
  notifications: () => apiFetch<Page<Notification>>("/api/comm/notifications?limit=100"),
  notificationsUnread: () => apiFetch<{ unread: number }>("/api/comm/notifications/unread-count"),
  markNotificationRead: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/comm/notifications/${id}/read`, { method: "PATCH" }),
  markAllNotificationsRead: () =>
    apiFetch<{ ok: boolean }>("/api/comm/notifications/read-all", { method: "POST" }),


  // ---- Payments (Module 16) ----
  // Fee catalog (admin)
  feeItems: () => apiFetch<Page<FeeItem>>("/api/payments/fee-items?limit=100"),
  createFeeItem: (body: { name: string; amount: number; due_date?: string; description?: string }) =>
    apiFetch<FeeItem>("/api/payments/fee-items", { method: "POST", body: JSON.stringify(body) }),
  updateFeeItem: (id: string, body: { name?: string; amount?: number; due_date?: string; description?: string; is_active?: boolean }) =>
    apiFetch<FeeItem>(`/api/payments/fee-items/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteFeeItem: (id: string) =>
    apiFetch<void>(`/api/payments/fee-items/${id}`, { method: "DELETE" }),
  // How many invoices reference a fee item (warn before delete).
  feeItemUsage: (id: string) =>
    apiFetch<{ invoices: number; with_payments: number }>(`/api/payments/fee-items/${id}/usage`),
  // Raise the fee for a set of students — one invoice each, priced from the item.
  assignFeeItem: (id: string, students: { student_id: string; student_name?: string; recipient_user_id?: string }[]) =>
    apiFetch<{ created: number; skipped: number }>(`/api/payments/fee-items/${id}/assign`, { method: "POST", body: JSON.stringify({ students }) }),

  // Invoices
  invoices: (statusFilter?: string) =>
    apiFetch<Page<Invoice>>(
      `/api/payments/invoices?limit=100${statusFilter ? `&status_filter=${statusFilter}` : ""}`,
    ),
  // A specific student's invoices (managers only; filtered server-side).
  invoicesForStudent: (studentId: string) =>
    apiFetch<Page<Invoice>>(`/api/payments/invoices?limit=100&student_id=${studentId}`),
  // One page of invoices (managers) — for loading the whole collection ledger.
  invoicesPage: (limit = 100, offset = 0, statusFilter?: string) =>
    apiFetch<Page<Invoice>>(
      `/api/payments/invoices?limit=${limit}&offset=${offset}${statusFilter ? `&status_filter=${statusFilter}` : ""}`,
    ),
  myInvoices: () => apiFetch<Page<Invoice>>("/api/payments/invoices/me?limit=100"),
  issueInvoice: (body: {
    recipient_user_id?: string;
    student_id?: string;
    student_name?: string;
    fee_item_id?: string;
    title?: string;
    amount?: number;
    due_date?: string;
  }) => apiFetch<Invoice>("/api/payments/invoices", { method: "POST", body: JSON.stringify(body) }),
  cancelInvoice: (id: string) =>
    apiFetch<Invoice>(`/api/payments/invoices/${id}/cancel`, { method: "PATCH" }),
  // Knock an amount (or % of the balance) off an invoice / add a late fine to it.
  discountInvoice: (id: string, body: { amount?: number; percent?: number; reason?: string }) =>
    apiFetch<Invoice>(`/api/payments/invoices/${id}/discount`, { method: "POST", body: JSON.stringify(body) }),
  fineInvoice: (id: string, body: { amount: number; reason?: string }) =>
    apiFetch<Invoice>(`/api/payments/invoices/${id}/fine`, { method: "POST", body: JSON.stringify(body) }),
  // Every payment with its invoice/student — the receipt reports.
  paymentTransactions: (params?: { date_from?: string; date_to?: string; student_id?: string; limit?: number; offset?: number }) => {
    const p = new URLSearchParams();
    p.set("limit", String(params?.limit ?? 100));
    if (params?.offset) p.set("offset", String(params.offset));
    if (params?.date_from) p.set("date_from", params.date_from);
    if (params?.date_to) p.set("date_to", params.date_to);
    if (params?.student_id) p.set("student_id", params.student_id);
    return apiFetch<Page<PaymentTransaction>>(`/api/payments/transactions?${p.toString()}`);
  },

  // Payments
  payInvoice: (invoiceId: string, body: { amount: number; method?: string; reference?: string }) =>
    apiFetch<PaymentTxn>(`/api/payments/invoices/${invoiceId}/pay`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  invoicePayments: (invoiceId: string) =>
    apiFetch<Page<PaymentTxn>>(`/api/payments/invoices/${invoiceId}/payments?limit=100`),
  collectionSummary: () => apiFetch<CollectionSummary>("/api/payments/summary"),
  // The receipt ledger (managers): every payment joined with its invoice, newest
  // first, optionally by date range / student / status ("success" | "reverted") —
  // what the receipt PDF/Excel and Receipt Revert reports read.
  paymentsList: (limit = 100, offset = 0, f: { start?: string; end?: string; student_id?: string; status?: string } = {}) =>
    apiFetch<Page<Receipt>>(
      `/api/payments/payments?limit=${limit}&offset=${offset}` +
        (f.start ? `&start=${f.start}` : "") + (f.end ? `&end=${f.end}` : "") +
        (f.student_id ? `&student_id=${f.student_id}` : "") + (f.status ? `&status_filter=${f.status}` : ""),
    ),
  // Cancel a recorded receipt: marks it reverted and takes the amount back off the invoice.
  // The reason (3-500 characters) is required and goes into the audit trail.
  revertPayment: (paymentId: string, reason: string) =>
    apiFetch<Receipt>(`/api/payments/payments/${paymentId}/revert`, { method: "POST", body: JSON.stringify({ reason }) }),
  // Send a fee reminder (notification) to each invoice's student + guardians.
  sendFeeReminders: (invoiceIds: string[]) =>
    apiFetch<{ reminders_sent: number }>("/api/payments/reminders", { method: "POST", body: JSON.stringify({ invoice_ids: invoiceIds }) }),

  // Online payment (gateway): open an order, then verify the checkout result.
  /** Whether a family can pay online at this school: "live" (Razorpay), "demo" (simulated, demo school or dev), or not at all. */
  onlinePaymentStatus: () =>
    apiFetch<{ available: boolean; mode: "live" | "demo" | null; message: string | null }>("/api/payments/online-status"),
  createPaymentOrder: (invoiceId: string) =>
    apiFetch<PaymentOrder>(`/api/payments/invoices/${invoiceId}/create-order`, { method: "POST", body: "{}" }),
  verifyPayment: (
    invoiceId: string,
    body: { order_id: string; payment_id?: string; signature?: string },
  ) =>
    apiFetch<PaymentTxn>(`/api/payments/invoices/${invoiceId}/verify`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // Fee submission form (parent → fee department).
  submitFeeForm: (body: {
    parent_name: string;
    contact?: string;
    purpose?: string;
    student_id?: string | null;
    student_name?: string | null;
    payment_id?: string | null;
    invoice_id?: string | null;
    amount?: number | null;
    reference?: string | null;
    message?: string | null;
  }) => apiFetch<FeeSubmission>("/api/payments/fee-submissions", { method: "POST", body: JSON.stringify(body) }),
  feeSubmissions: () => apiFetch<Page<FeeSubmission>>("/api/payments/fee-submissions?limit=100"),

  // ---- Analytics (Module 17) ----
  analyticsOverview: () => apiFetch<AnalyticsOverview>("/api/analytics/overview"),
  analyticsAcademic: () => apiFetch<AnalyticsAcademic>("/api/analytics/academic"),
  analyticsFinance: () => apiFetch<AnalyticsFinance>("/api/analytics/finance"),
  // Early-warning (LIVE): computes fresh from the roster via the Student-360
  // fan-out, so it works even when the materialised store isn't populated.
  // Nested per-student shape (identity/attendance/academics/finance), unlike the
  // flat materialised `earlyWarning` above.
  earlyWarningLive: (limit = 100) =>
    apiFetch<{
      at_risk: Array<{
        student_id: string;
        identity: { name: string; admission_no: string | null; roll_no: string | null; section_id: string | null; status: string };
        attendance: { percent: number | null; records_seen: number };
        academics: { avg_score: number | null; homework: number | null };
        finance: { outstanding: string | null };
        flags: string[];
        risk: "high" | "watch" | "ok";
      }>;
      counts: { high: number; watch: number };
      scanned?: number;
      roster_total?: number;
      capped?: boolean;
    }>(`/api/analytics/early-warning?live=1&limit=${limit}`),
  // Unified data layer — students needing attention (attendance + grades + fees),
  // served from the event-fed feature store with a one-line reason each.
  earlyWarning: (token?: string) =>
    apiFetch<{
      at_risk: Array<{
        student_id: string;
        name: string | null;
        risk: string;
        flags: string[];
        attendance_pct: number | null;
        avg_score: number | null;
        fee_outstanding: number | null;
        why?: { reason: string };
      }>;
      counts: { high: number; watch: number };
      source: string;
    }>("/api/analytics/early-warning", {}, token),

  // ---- Bulk Migration & Provisioning (Module 19) ----
  // Every batch: one page of 100 left the Overview, its KPIs and the Pipeline
  // Summary short once a school had more (sheet Pushkar BUG-170).
  migrationBatches: () =>
    fetchAllPages<MigrationBatch>((limit, offset) =>
      apiFetch<Page<MigrationBatch>>(`/api/erp/migration/batches?limit=${limit}&offset=${offset}`)),
  migrationBatch: (id: string) => apiFetch<MigrationBatch>(`/api/erp/migration/batches/${id}`),
  /** KPIs and Pipeline Summary over every batch, counted from the rows (sheet Pushkar BUG-170). */
  migrationSummary: () => apiFetch<MigrationSummary>("/api/erp/migration/summary"),
  /** Edit a batch: its name (sheet Pushkar BUG-171). */
  renameMigrationBatch: (id: string, source_system: string) =>
    apiFetch<MigrationBatch>(`/api/erp/migration/batches/${id}`, { method: "PATCH", body: JSON.stringify({ source_system }) }),
  /** What deleting the batch would remove, for its confirmation. */
  migrationBatchImpact: (id: string) => apiFetch<MigrationBatchImpact>(`/api/erp/migration/batches/${id}/impact`),
  /** Delete a batch, its rows, and the students it brought in that are still in the school. */
  deleteMigrationBatch: (id: string) =>
    apiFetch<MigrationBatchImpact>(`/api/erp/migration/batches/${id}`, { method: "DELETE" }),
  // Every row of the batch: a sheet with one row per student per session runs
  // to thousands, and a single page showed only the first 100 of them.
  migrationRows: (id: string) =>
    fetchAllPages<MigrationRow>((limit, offset) =>
      apiFetch<Page<MigrationRow>>(`/api/erp/migration/batches/${id}/rows?limit=${limit}&offset=${offset}`)),
  createMigrationBatch: (body: { source_system: string; file_name?: string }) =>
    apiFetch<MigrationBatch>("/api/erp/migration/batches", { method: "POST", body: JSON.stringify(body) }),
  uploadMigrationRows: (id: string, rows: Record<string, unknown>[]) =>
    apiFetch<MigrationBatch>(`/api/erp/migration/batches/${id}/rows`, {
      method: "POST",
      body: JSON.stringify({ rows }),
    }),
  // pipeline steps: validate → dedupe → stage → commit (or rollback)
  migrationStep: (id: string, step: "validate" | "dedupe" | "stage" | "commit" | "rollback" | "retry") =>
    apiFetch<MigrationBatch>(`/api/erp/migration/batches/${id}/${step}`, { method: "POST" }),
  /** Keep the uploaded sheet with its batch (base64 of the file's bytes). */
  keepMigrationFile: (id: string, body: { file_name: string; content_type?: string | null; data: string }) =>
    apiFetch<MigrationBatch>(`/api/erp/migration/batches/${id}/file`, { method: "PUT", body: JSON.stringify(body) }),
  /** The sheet a batch was uploaded from, as it was uploaded. */
  migrationFile: async (id: string): Promise<Blob> => {
    const token = getAccessToken();
    const res = await fetch(`${apiBaseUrl()}/api/erp/migration/batches/${id}/file`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: "include",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null) as { message?: string; detail?: string } | null;
      throw new ApiClientError(res.status, { code: "download_failed", message: body?.message ?? body?.detail ?? "The file could not be downloaded" });
    }
    return res.blob();
  },
  /** Everything done to one batch, newest first, and by whom. */
  migrationActivity: (id: string) => apiFetch<MigrationActivity[]>(`/api/erp/migration/batches/${id}/activity`),
  // Correct a failed row's source values before retrying it.
  fixMigrationRow: (batchId: string, rowId: string, raw: Record<string, string | null>) =>
    apiFetch<MigrationRow>(`/api/erp/migration/batches/${batchId}/rows/${rowId}`, { method: "PATCH", body: JSON.stringify({ raw }) }),

  // ---- RBAC — platform tier (Super Admin) ----
  rbacCatalog: (token?: string | null) =>
    apiFetch<RbacCatalog>("/api/tenancy/rbac/catalog", {}, token),
  roleTemplate: (roleKey: string, token?: string | null) =>
    apiFetch<RoleMatrix>(`/api/tenancy/rbac/templates/${roleKey}`, {}, token),
  saveRoleTemplate: (
    roleKey: string,
    body: { grants: Record<string, boolean>; apply_to_existing?: boolean },
    token?: string | null,
  ) =>
    apiFetch<GrantsResult>(`/api/tenancy/rbac/templates/${roleKey}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }, token),
  permissionLocks: (token?: string | null) =>
    apiFetch<PermissionLock[]>("/api/tenancy/rbac/locks", {}, token),
  addPermissionLock: (
    body: { permission_key: string; role_key?: string; reason?: string },
    token?: string | null,
  ) => apiFetch<PermissionLock>("/api/tenancy/rbac/locks", {
    method: "POST",
    body: JSON.stringify(body),
  }, token),
  removePermissionLock: (permissionKey: string, roleKey = "*", token?: string | null) =>
    apiFetch<void>(
      `/api/tenancy/rbac/locks?permission_key=${encodeURIComponent(permissionKey)}&role_key=${encodeURIComponent(roleKey)}`,
      { method: "DELETE" },
      token,
    ),
  platformRbacAudit: (token?: string | null) =>
    apiFetch<Page<AuditEntry>>("/api/tenancy/rbac/audit?limit=100", {}, token),

  // ---- RBAC — school module access (Super Admin manages, Principal reads) ----
  schoolModules: (schoolId: string, token?: string | null) =>
    apiFetch<ModuleAccess>(`/api/tenancy/schools/${schoolId}/modules`, {}, token),
  saveSchoolModules: (
    schoolId: string,
    body: { changes: Record<string, boolean>; plan_id?: string },
    token?: string | null,
  ) => apiFetch<ModuleAccess>(`/api/tenancy/schools/${schoolId}/modules`, {
    method: "PUT",
    body: JSON.stringify(body),
  }, token),
  provisionSchoolRbac: (schoolId: string, overwrite = false, token?: string | null) =>
    apiFetch<void>(`/api/tenancy/schools/${schoolId}/rbac/provision`, {
      method: "POST",
      body: JSON.stringify({ overwrite }),
    }, token),

  // ---- RBAC — school tier (Principal / Super Admin in a selected school) ----
  schoolRoles: (schoolId: string) =>
    apiFetch<SchoolRole[]>(`/api/tenancy/schools/${schoolId}/rbac/roles`),
  createSchoolRole: (
    schoolId: string,
    body: { name: string; key?: string; clone_from?: string },
  ) => apiFetch<SchoolRole>(`/api/tenancy/schools/${schoolId}/rbac/roles`, {
    method: "POST",
    body: JSON.stringify(body),
  }),
  deleteSchoolRole: (schoolId: string, roleKey: string) =>
    apiFetch<void>(`/api/tenancy/schools/${schoolId}/rbac/roles/${roleKey}`, { method: "DELETE" }),
  schoolRoleMatrix: (schoolId: string, roleKey: string) =>
    apiFetch<RoleMatrix>(`/api/tenancy/schools/${schoolId}/rbac/roles/${roleKey}`),
  saveSchoolRoleMatrix: (
    schoolId: string,
    roleKey: string,
    body: { grants: Record<string, boolean> },
  ) => apiFetch<GrantsResult>(`/api/tenancy/schools/${schoolId}/rbac/roles/${roleKey}`, {
    method: "PUT",
    body: JSON.stringify(body),
  }),
  userScopes: (schoolId: string, userId: string) =>
    apiFetch<{ scopes: Record<string, string[]> }>(
      `/api/tenancy/schools/${schoolId}/scopes/${userId}`,
    ),
  saveUserScopes: (schoolId: string, userId: string, scopes: Record<string, string[]>) =>
    apiFetch<{ scopes: Record<string, string[]> }>(
      `/api/tenancy/schools/${schoolId}/scopes/${userId}`,
      { method: "PUT", body: JSON.stringify({ scopes }) },
    ),
  rbacMembers: (schoolId: string, limit = 100, offset = 0) =>
    apiFetch<Page<RichMember>>(`/api/tenancy/schools/${schoolId}/rbac/members?limit=${limit}&offset=${offset}`),
  createRbacMember: (schoolId: string, body: MemberCreateBody) =>
    apiFetch<RichMember>(`/api/tenancy/schools/${schoolId}/rbac/members`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateMember: (
    membershipId: string,
    body: { status?: string; role?: string; department?: string; designation?: string },
  ) => apiFetch<RichMember>(`/api/tenancy/memberships/${membershipId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  }),
  resetMemberInvite: (membershipId: string) =>
    apiFetch<RichMember>(`/api/tenancy/memberships/${membershipId}/reset-invite`, {
      method: "POST",
    }),
  schoolRbacAudit: (schoolId: string) =>
    apiFetch<Page<AuditEntry>>(`/api/tenancy/schools/${schoolId}/rbac/audit?limit=100`),

  // ---- Reports engine (analytics-service) ----
  // Catalog + generate are role/scope-aware server-side. Pass `token` (a Super
  // Admin's no-school token) to run platform reports; omit it (school-scoped
  // token) for Principal / Super-Admin-in-school reports.
  reportsCatalog: (token?: string | null) =>
    apiFetch<ReportCatalog>("/api/reports/catalog", {}, token),
  /** `auto`: the preview a page runs by itself when a report is picked, which is not audited. */
  runReport: (body: { reportKey: string; filters?: Record<string, unknown>; auto?: boolean }, token?: string | null) =>
    apiFetch<ReportResult>("/api/reports/generate", { method: "POST", body: JSON.stringify(body) }, token),
  exportReport: (
    body: { reportKey: string; filters?: Record<string, unknown>; format: "csv" | "excel" | "pdf" },
    token?: string | null,
  ) => apiFetch<ReportJob>("/api/reports/export", { method: "POST", body: JSON.stringify(body) }, token),
  reportJob: (id: string, token?: string | null) =>
    apiFetch<ReportJob>(`/api/reports/jobs/${id}`, {}, token),
  reportTemplates: (token?: string | null) =>
    apiFetch<ReportTemplate[]>("/api/reports/templates", {}, token),
  saveReportTemplate: (
    body: { name: string; report_key: string; filters?: Record<string, unknown>; columns?: string[]; visibility?: string },
    token?: string | null,
  ) => apiFetch<ReportTemplate>("/api/reports/templates", { method: "POST", body: JSON.stringify(body) }, token),
  reportSchedules: (token?: string | null) =>
    apiFetch<ReportSchedule[]>("/api/reports/schedules", {}, token),
  createReportSchedule: (body: ReportScheduleCreate, token?: string | null) =>
    apiFetch<ReportSchedule>("/api/reports/schedule", { method: "POST", body: JSON.stringify(body) }, token),
  updateReportSchedule: (
    id: string,
    body: Partial<{ name: string; filters: Record<string, unknown>; frequency: string; recipients: string[]; status: string; export_format: string; at_time: string; weekday: number; month_day: number }>,
    token?: string | null,
  ) => apiFetch<ReportSchedule>(`/api/reports/schedules/${id}`, { method: "PUT", body: JSON.stringify(body) }, token),
  deleteReportSchedule: (id: string, token?: string | null) =>
    apiFetch<{ message: string }>(`/api/reports/schedules/${id}`, { method: "DELETE" }, token),
  // Saving a template used to be a one-way door — written, never listed, never
  // removable. Both halves of that are fixed: `reportTemplates` above lists
  // them, this removes one.
  /** Rename a saved report or give it new filters. */
  updateReportTemplate: (id: string, body: { name?: string; filters?: Record<string, unknown> }, token?: string | null) =>
    apiFetch<ReportTemplate>(`/api/reports/templates/${id}`, { method: "PUT", body: JSON.stringify(body) }, token),
  deleteReportTemplate: (id: string, token?: string | null) =>
    apiFetch<{ message: string }>(`/api/reports/templates/${id}`, { method: "DELETE" }, token),
  // Generate and deliver a schedule immediately, through the same code path the
  // background runner uses — so an operator can verify recipients and delivery
  // now instead of finding out next week that it silently failed.
  runReportScheduleNow: (id: string, token?: string | null) =>
    apiFetch<ReportSchedule>(`/api/reports/schedules/${id}/run`, { method: "POST", body: "{}" }, token),
  /** A page of the reports audit log, newest first; `category` narrows it to one category's reports. */
  reportsAudit: (token?: string | null, q: { limit?: number; offset?: number; category?: string; date_from?: string; date_to?: string; report_key?: string; action?: string } = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
    return apiFetch<ReportAuditEntry[]>(`/api/reports/audit${p.toString() ? `?${p}` : ""}`, {}, token);
  },
  /** Record that a report was printed (exports are recorded by exportReport). */
  reportPrinted: (body: { reportKey: string; filters?: Record<string, unknown> }, token?: string | null) =>
    apiFetch<{ message: string }>("/api/reports/printed", { method: "POST", body: JSON.stringify(body) }, token),

  // ---- School website CMS ----
  // The public counterparts (/api/erp/site/public/*) are deliberately absent:
  // they are anonymous and called server-side by the school-site renderer, which
  // has no access token and does not use this client.
  siteSectionTypes: () => apiFetch<SiteSectionType[]>("/api/erp/site/sections"),
  siteTemplates: () => apiFetch<SiteTemplate[]>("/api/erp/site/templates"),
  sitePreviewToken: () =>
    apiFetch<{ token: string; slug: string; expires_in: number }>(
      "/api/erp/site/preview-token", { method: "POST" }),
  siteTemplate: (key: string) =>
    apiFetch<SiteTemplateDetail>(`/api/erp/site/templates/${key}`),
  siteSettings: () => apiFetch<SiteSettings>("/api/erp/site/settings"),
  updateSiteSettings: (body: Partial<{ template_key: string; theme: Record<string, unknown>; content: Record<string, unknown> }>) =>
    apiFetch<SiteSettings>("/api/erp/site/settings", { method: "PUT", body: JSON.stringify(body) }),
  /**
   * The page list. Metadata only by default — `html` comes back null.
   *
   * The editor refetches this after every write the assistant makes, and a
   * fifteen-page written site is most of a megabyte of documents nobody on this
   * side reads. Pass `{ full: true }` when the markup is genuinely wanted.
   */
  sitePages: (opts: { full?: boolean } = {}) =>
    apiFetch<SitePage[]>(
      opts.full ? "/api/erp/site/pages" : "/api/erp/site/pages?fields=meta",
    ),
  /** One page, document included. */
  sitePage: (id: string) =>
    apiFetch<SitePage>(`/api/erp/site/pages/${encodeURIComponent(id)}`),
  createSitePage: (body: SitePageCreate) =>
    apiFetch<SitePage>("/api/erp/site/pages", { method: "POST", body: JSON.stringify(body) }),
  updateSitePage: (id: string, body: Partial<SitePageCreate>) =>
    apiFetch<SitePage>(`/api/erp/site/pages/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSitePage: (id: string) =>
    apiFetch<void>(`/api/erp/site/pages/${id}`, { method: "DELETE" }),
  siteMedia: () => apiFetch<SiteMedia[]>("/api/erp/site/media"),
  uploadSiteMedia: (body: SiteMediaUpload) =>
    apiFetch<SiteMedia>("/api/erp/site/media", { method: "POST", body: JSON.stringify(body) }),
  deleteSiteMedia: (id: string) =>
    apiFetch<void>(`/api/erp/site/media/${id}`, { method: "DELETE" }),
  publishSite: () => apiFetch<SiteSettings>("/api/erp/site/publish", { method: "POST" }),
  unpublishSite: () => apiFetch<SiteSettings>("/api/erp/site/unpublish", { method: "POST" }),

  // ==========================================================================
  // The configuration engines (master spec §5, §15–17, §23–27)
  // ==========================================================================

  // ---- Numbering (§27): the backend guarantees uniqueness; the preview here is
  // computed by the same formatter that numbers a real document. ----
  numberingRules: () => apiFetch<NumberingRule[]>("/api/erp/numbering"),
  putNumberingRule: (docType: string, body: NumberingRuleInput) =>
    apiFetch<NumberingRule>(`/api/erp/numbering/${docType}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  numberingPreview: (docType: string, count = 3) =>
    apiFetch<{ doc_type: string; label: string; session_code: string | null; numbers: string[] }>(
      `/api/erp/numbering/${docType}/preview?count=${count}`,
    ),

  // ---- Custom fields (§5) ----
  customFieldEntities: () =>
    apiFetch<{ entities: { key: string; label: string }[]; types: string[]; choice_types: string[] }>(
      "/api/erp/custom-fields/entities",
    ),
  customFields: (entity?: CustomFieldEntity, includeInactive = false) => {
    const q = new URLSearchParams();
    if (entity) q.set("entity", entity);
    if (includeInactive) q.set("include_inactive", "true");
    const qs = q.toString();
    return apiFetch<CustomField[]>(`/api/erp/custom-fields${qs ? `?${qs}` : ""}`);
  },
  createCustomField: (body: CustomFieldInput) =>
    apiFetch<CustomField>("/api/erp/custom-fields", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateCustomField: (id: string, body: Partial<CustomFieldInput>) =>
    apiFetch<CustomField>(`/api/erp/custom-fields/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  /** Switches the field off and keeps the answers. `purge` also removes them. */
  deleteCustomField: (id: string, purge = false) =>
    apiFetch<{ message: string }>(
      `/api/erp/custom-fields/${id}${purge ? "?purge=true" : ""}`,
      { method: "DELETE" },
    ),

  // ---- Streams (§10) ----
  streams: (params: { class_id?: string; academic_year_id?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.class_id) q.set("class_id", params.class_id);
    if (params.academic_year_id) q.set("academic_year_id", params.academic_year_id);
    const qs = q.toString();
    return apiFetch<Stream[]>(`/api/erp/streams${qs ? `?${qs}` : ""}`);
  },
  createStream: (body: StreamInput) =>
    apiFetch<Stream>("/api/erp/streams", { method: "POST", body: JSON.stringify(body) }),
  updateStream: (id: string, body: Partial<StreamInput>) =>
    apiFetch<Stream>(`/api/erp/streams/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteStream: (id: string) =>
    apiFetch<{ message: string }>(`/api/erp/streams/${id}`, { method: "DELETE" }),

  // ---- Enrollment (§14): a student's history, session by session ----
  enrollments: (params: {
    student_id?: string;
    academic_year_id?: string;
    section_id?: string;
    class_id?: string;
    status?: string;
    current_only?: boolean;
    limit?: number;
    offset?: number;
  } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
    }
    const qs = q.toString();
    return apiFetch<Page<Enrollment>>(`/api/erp/enrollments${qs ? `?${qs}` : ""}`);
  },
  studentEnrollments: (studentId: string) =>
    apiFetch<Enrollment[]>(`/api/erp/students/${studentId}/enrollments`),
  createEnrollment: (body: EnrollmentInput) =>
    apiFetch<Enrollment>("/api/erp/enrollments", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateEnrollment: (id: string, body: Partial<EnrollmentInput>) =>
    apiFetch<Enrollment>(`/api/erp/enrollments/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  /** Old enrollments are left untouched; anyone already in the target session is skipped. */
  promoteStudents: (body: PromotionPlan) =>
    apiFetch<PromotionResult>("/api/erp/enrollments/promote", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // ---- Fee components, structures and concessions (§15) ----
  feeComponents: (includeInactive = false) =>
    apiFetch<FeeComponent[]>(
      `/api/payments/fee-components${includeInactive ? "?include_inactive=true" : ""}`,
    ),
  createFeeComponent: (body: FeeComponentInput) =>
    apiFetch<FeeComponent>("/api/payments/fee-components", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateFeeComponent: (id: string, body: Partial<FeeComponentInput>) =>
    apiFetch<FeeComponent>(`/api/payments/fee-components/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteFeeComponent: (id: string) =>
    apiFetch<{ ok: boolean; message?: string }>(`/api/payments/fee-components/${id}`, {
      method: "DELETE",
    }),

  feeStructures: (params: {
    academic_year_id?: string;
    class_id?: string;
    component_id?: string;
    include_inactive?: boolean;
  } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
    }
    const qs = q.toString();
    return apiFetch<FeeStructure[]>(`/api/payments/fee-structures${qs ? `?${qs}` : ""}`);
  },
  createFeeStructure: (body: FeeStructureInput) =>
    apiFetch<FeeStructure>("/api/payments/fee-structures", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateFeeStructure: (id: string, body: Partial<FeeStructureInput>) =>
    apiFetch<FeeStructure>(`/api/payments/fee-structures/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteFeeStructure: (id: string) =>
    apiFetch<{ ok: boolean; message?: string }>(`/api/payments/fee-structures/${id}`, {
      method: "DELETE",
    }),

  feeConcessions: (includeInactive = false) =>
    apiFetch<FeeConcession[]>(
      `/api/payments/fee-concessions${includeInactive ? "?include_inactive=true" : ""}`,
    ),
  createFeeConcession: (body: FeeConcessionInput) =>
    apiFetch<FeeConcession>("/api/payments/fee-concessions", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateFeeConcession: (id: string, body: Partial<FeeConcessionInput>) =>
    apiFetch<FeeConcession>(`/api/payments/fee-concessions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  studentConcessions: (studentId: string, academicYearId?: string) =>
    apiFetch<StudentConcession[]>(
      `/api/payments/students/${studentId}/concessions${
        academicYearId ? `?academic_year_id=${academicYearId}` : ""
      }`,
    ),
  awardConcession: (
    studentId: string,
    body: { concession_id: string; academic_year_id?: string | null; reason?: string | null },
  ) =>
    apiFetch<StudentConcession>(`/api/payments/students/${studentId}/concessions`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  /** Every student's concession awards (pending first): the approval queue and the register. */
  concessionAwards: (opts: { status?: StudentConcession["status"]; academicYearId?: string } = {}) =>
    apiFetch<StudentConcession[]>(
      `/api/payments/student-concessions?${opts.status ? `status=${opts.status}&` : ""}${opts.academicYearId ? `academic_year_id=${opts.academicYearId}` : ""}`,
    ),
  decideConcession: (awardId: string, status: "approved" | "rejected" | "withdrawn", reason?: string) =>
    apiFetch<StudentConcession>(`/api/payments/student-concessions/${awardId}`, {
      method: "PATCH",
      body: JSON.stringify({ status, reason }),
    }),

  // ---- Invoice generation, late fees and refunds (§16, §17) ----
  /** Pass dry_run to price everything and write nothing. */
  generateInvoices: (body: GenerateInvoicesInput) =>
    apiFetch<GenerateInvoicesResult>("/api/payments/fee-structures/generate", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  applyLateFees: (body: { as_of?: string | null; dry_run?: boolean } = {}) =>
    apiFetch<LateFeeRunResult>("/api/payments/late-fees/apply", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  refunds: (opts: { status?: FeeRefund["status"]; limit?: number; offset?: number } = {}) =>
    apiFetch<Page<FeeRefund>>(
      `/api/payments/refunds?limit=${opts.limit ?? 50}&offset=${opts.offset ?? 0}${opts.status ? `&status=${opts.status}` : ""}`,
    ),
  requestRefund: (body: {
    invoice_id: string;
    payment_id?: string | null;
    amount: number | string;
    reason: string;
    method?: "bank" | "cash" | "cheque" | "upi";
    reference?: string | null;
    notes?: string | null;
  }) => apiFetch<FeeRefund>("/api/payments/refunds", { method: "POST", body: JSON.stringify(body) }),
  decideRefund: (id: string, status: "approved" | "rejected" | "paid", reason?: string) =>
    apiFetch<FeeRefund>(`/api/payments/refunds/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status, reason }),
    }),
  studentFeeSummary: (studentId: string, academicYearId?: string) =>
    apiFetch<StudentFeeSummary>(
      `/api/payments/students/${studentId}/fee-summary${
        academicYearId ? `?academic_year_id=${academicYearId}` : ""
      }`,
    ),

  // ---- Document templates (§23–26) ----
  documentTypes: () => apiFetch<{ types: DocumentTypeInfo[] }>("/api/erp/document-types"),
  documentVariables: (docType: string) =>
    apiFetch<{ doc_type: string; label: string; variables: DocumentVariable[] }>(
      `/api/erp/document-types/${docType}/variables`,
    ),
  documentTemplates: (docType?: string, includeInactive = false) => {
    const q = new URLSearchParams();
    if (docType) q.set("doc_type", docType);
    if (includeInactive) q.set("include_inactive", "true");
    const qs = q.toString();
    return apiFetch<DocumentTemplate[]>(`/api/erp/document-templates${qs ? `?${qs}` : ""}`);
  },
  createDocumentTemplate: (body: DocumentTemplateInput) =>
    apiFetch<DocumentTemplate>("/api/erp/document-templates", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateDocumentTemplate: (id: string, body: DocumentTemplateInput) =>
    apiFetch<DocumentTemplate>(`/api/erp/document-templates/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteDocumentTemplate: (id: string) =>
    apiFetch<{ message: string }>(`/api/erp/document-templates/${id}`, { method: "DELETE" }),
  documentVersions: (templateId: string) =>
    apiFetch<DocumentVersion[]>(`/api/erp/document-templates/${templateId}/versions`),
  /** Edits the current version while it has issued nothing; otherwise writes the next. */
  saveDocumentVersion: (templateId: string, body: DocumentVersionInput) =>
    apiFetch<DocumentVersion>(`/api/erp/document-templates/${templateId}/versions`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  /** Renders against sample data — never a real student. */
  previewDocument: (body: DocumentVersionInput & { doc_type: string; template_id?: string | null }) =>
    apiFetch<RenderPreview>("/api/erp/documents/preview", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  issueDocument: (body: DocumentIssueInput) =>
    apiFetch<IssuedDocument>("/api/erp/documents/issue", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  issuedDocuments: (params: { doc_type?: string; subject_id?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
    }
    const qs = q.toString();
    return apiFetch<Page<IssuedDocument>>(`/api/erp/documents${qs ? `?${qs}` : ""}`);
  },
  /** The reprint: what was stored, not a re-render from today's template (§26). */
  issuedDocument: (id: string) => apiFetch<IssuedDocument>(`/api/erp/documents/${id}`),
  revokeDocument: (id: string, reason: string) =>
    apiFetch<IssuedDocument>(`/api/erp/documents/${id}/revoke`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  /** Public: whoever holds the certificate is who needs the answer. */
  verifyDocument: (token: string) =>
    apiFetch<{
      valid: boolean;
      school?: string;
      document?: string;
      number?: string;
      issued_to?: string | null;
      issued_on?: string | null;
      revoked?: boolean;
      message: string;
    }>(`/api/erp/documents/verify/${encodeURIComponent(token)}`),

  /** This school's AI use from the governor's ledger — calls, features, who. */
  schoolAiUsage: (days = 30) => apiFetch<SchoolAiUsage>(`/api/ai/usage?days=${days}`),
  /** One person's AI requests: feature, when, outcome (no prompts are kept), and a count per day. */
  schoolAiUsageOf: (actorId: string, days = 30) =>
    apiFetch<{ actor_id: string; window_days: number; recent: Array<{ feature: string; at: string | null; status: string; cached: boolean; reason: string }>; by_day: Array<{ day: string; calls: number }> }>(
      `/api/ai/usage/actor?actor_id=${encodeURIComponent(actorId)}&days=${days}`),

  // ---- Global search (§41) and setup completeness (§44) ----
  /** Permission-filtered across students, staff, classes, documents and invoices. */
  globalSearch: (q: string) =>
    apiFetch<SearchResults>(`/api/erp/search?q=${encodeURIComponent(q)}`),
  /** Only the REQUIRED checks count toward the percentage, per §44. */
  setupCompleteness: () => apiFetch<SetupCompleteness>("/api/erp/setup/completeness"),
};
