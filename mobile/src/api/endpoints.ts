/**
 * Mobile endpoint surface.
 *
 * Paths and response types come from packages/shared-api/src/endpoints.ts — that
 * file stays the contract of record. What differs here:
 *
 *   - transport is ours (absolute base URL, re-auth chain, no cookies)
 *   - page limits are capped at MAX_PAGE_LIMIT=100. Two upstream methods hardcode
 *     limit=200 against a paginator that rejects anything over 100
 *     (libs/py-common/skolar_common/pagination.py:21), so `conversationMessages`
 *     and `tutorMessages` return 422 on every call. Ours send 100.
 *   - only the v1 surface is here. Anything absent is intentional, not missing.
 */
import type {
  AnalyticsAcademic,
  AnalyticsOverview,
  Announcement,
  Assignment,
  AttendanceSummary,
  CommConversation,
  CommMessage,
  Course,
  Exam,
  ExamResult,
  FeeSubmission,
  HomeworkTask,
  Invoice,
  Lesson,
  MyMembership,
  Notification,
  Page,
  PaymentOrder,
  PaymentTxn,
  SchoolSetting,
  StaffRecord,
  StudentRecord,
  Subject,
  Submission,
  TimetableSlot,
  TokenPair,
  ScopedToken,
  UserOut,
} from "@skolar/api";
import { MAX_PAGE_LIMIT } from "../config/env";
import { qs, request } from "./client";

const LIMIT = MAX_PAGE_LIMIT;

export const endpoints = {
  // ---- Auth & tenancy -----------------------------------------------------
  // login/refresh run unauthenticated: there is no token yet, and a 401 here
  // means bad credentials, not an expired session — retrying would be wrong.
  login: (email: string, password: string) =>
    request<TokenPair>(
      "/api/auth/login",
      { method: "POST", body: JSON.stringify({ email, password }) },
      { skipAuth: true },
    ),

  me: () => request<UserOut>("/api/auth/me"),

  myMemberships: () => request<MyMembership[]>("/api/tenancy/memberships/me"),

  switchContext: (schoolId: string, role?: string) =>
    request<ScopedToken>("/api/tenancy/context/switch", {
      method: "POST",
      body: JSON.stringify(role ? { school_id: schoolId, role } : { school_id: schoolId }),
    }),

  logout: () => request<{ message: string }>("/api/auth/logout", { method: "POST", body: "{}" }),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ message: string }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    }),

  // ---- "Who am I", per role ----------------------------------------------
  myStudentRecord: () => request<StudentRecord>("/api/erp/students/me"),
  myStaffRecord: () => request<StaffRecord>("/api/erp/staff/me"),
  myChildren: () => request<StudentRecord[]>("/api/erp/guardians/me/children"),

  student: (id: string) => request<StudentRecord>(`/api/erp/students/${id}`),

  // ---- Academics ----------------------------------------------------------
  subjects: () => request<Page<Subject>>(`/api/erp/subjects${qs({ limit: LIMIT })}`),

  /**
   * section_id is REQUIRED by the route. Student/parent flows must resolve it
   * from StudentRecord.section_id first — which is nullable, so callers handle
   * the "not assigned to a section yet" case.
   */
  timetable: (sectionId: string) =>
    request<Page<TimetableSlot>>(`/api/erp/timetable${qs({ section_id: sectionId, limit: LIMIT })}`),

  // ---- Homework -----------------------------------------------------------
  homework: (params: { section_id?: string; subject_id?: string; q?: string } = {}) =>
    request<Page<HomeworkTask>>(`/api/erp/homework${qs({ ...params, limit: LIMIT })}`),

  createHomework: (body: Record<string, unknown>) =>
    request<HomeworkTask>("/api/erp/homework", { method: "POST", body: JSON.stringify(body) }),

  // ---- LMS: courses, assignments, submissions -----------------------------
  courses: (params: { section_id?: string; teacher_id?: string } = {}) =>
    request<Page<Course>>(`/api/lms/courses${qs(params)}`),

  lessons: (courseId: string) =>
    request<Page<Lesson>>(`/api/lms/courses/${courseId}/lessons${qs({ limit: LIMIT })}`),

  assignments: (courseId: string) =>
    request<Page<Assignment>>(`/api/lms/courses/${courseId}/assignments${qs({ limit: LIMIT })}`),

  submissions: (assignmentId: string) =>
    request<Page<Submission>>(`/api/lms/assignments/${assignmentId}/submissions${qs({ limit: LIMIT })}`),

  /** Text only — there is no upload endpoint anywhere in the platform. */
  submitAssignment: (assignmentId: string, studentId: string, content: string) =>
    request<Submission>(`/api/lms/assignments/${assignmentId}/submissions`, {
      method: "POST",
      body: JSON.stringify({ student_id: studentId, content }),
    }),

  // ---- Exams & results ----------------------------------------------------
  exams: () => request<Page<Exam>>(`/api/lms/exams${qs({ limit: LIMIT })}`),

  /**
   * Returns EVERY student's result for the exam — there is no per-student
   * variant. Callers filter by student_id client-side. Note marks_obtained is a
   * string in the API, so parse before doing arithmetic.
   */
  examResults: (examId: string) =>
    request<Page<ExamResult>>(`/api/lms/exams/${examId}/results${qs({ limit: LIMIT })}`),

  // ---- Fees & payments ----------------------------------------------------
  myInvoices: () => request<Page<Invoice>>(`/api/payments/invoices/me${qs({ limit: LIMIT })}`),

  invoicesForStudent: (studentId: string) =>
    request<Page<Invoice>>(`/api/payments/invoices${qs({ student_id: studentId, limit: LIMIT })}`),

  invoicePayments: (invoiceId: string) =>
    request<Page<PaymentTxn>>(`/api/payments/invoices/${invoiceId}/payments${qs({ limit: LIMIT })}`),

  /** Returns amount in PAISE plus the public key_id for the checkout SDK. */
  createPaymentOrder: (invoiceId: string) =>
    request<PaymentOrder>(`/api/payments/invoices/${invoiceId}/create-order`, {
      method: "POST",
      body: "{}",
    }),

  verifyPayment: (
    invoiceId: string,
    body: { order_id: string; payment_id?: string; signature?: string },
  ) =>
    request<PaymentTxn>(`/api/payments/invoices/${invoiceId}/verify`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  submitFeeForm: (body: Record<string, unknown>) =>
    request<FeeSubmission>("/api/payments/fee-submissions", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // ---- Communication ------------------------------------------------------
  announcements: () =>
    request<Page<Announcement>>(`/api/comm/announcements${qs({ limit: LIMIT })}`),

  conversations: () =>
    request<Page<CommConversation>>(`/api/comm/conversations${qs({ limit: LIMIT })}`),

  /**
   * The upstream api.conversationMessages() hardcodes limit=200 and therefore
   * always 422s (endpoints.ts:680 vs MAX_LIMIT=100). This is the corrected call.
   */
  conversationMessages: (conversationId: string) =>
    request<Page<CommMessage>>(
      `/api/comm/conversations/${conversationId}/messages${qs({ limit: LIMIT })}`,
    ),

  sendMessage: (conversationId: string, body: string) =>
    request<CommMessage>(`/api/comm/conversations/${conversationId}/messages`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),

  markConversationRead: (conversationId: string) =>
    request<{ ok: boolean }>(`/api/comm/conversations/${conversationId}/read`, { method: "PATCH" }),

  messagesUnread: () => request<{ unread: number }>("/api/comm/messages/unread-count"),

  notifications: () =>
    request<Page<Notification>>(`/api/comm/notifications${qs({ limit: LIMIT })}`),

  notificationsUnread: () => request<{ unread: number }>("/api/comm/notifications/unread-count"),

  markNotificationRead: (id: string) =>
    request<{ ok: boolean }>(`/api/comm/notifications/${id}/read`, { method: "PATCH" }),

  markAllNotificationsRead: () =>
    request<{ ok: boolean }>("/api/comm/notifications/read-all", { method: "POST", body: "{}" }),

  // ---- Oversight (principal) ----------------------------------------------
  // School-wide reads behind ANALYTICS_VIEW / ERP_READ, which only the principal
  // holds among the mobile roles. RLS scopes every row to the token's school, so
  // these need no school parameter.
  analyticsOverview: () => request<AnalyticsOverview>("/api/analytics/overview"),

  analyticsAcademic: () => request<AnalyticsAcademic>("/api/analytics/academic"),

  // Attendance is keyed by date and the register may not be marked today, so the
  // caller asks for the most recent marked date first, then summarises it.
  attendanceLatestDate: (personType: "student" | "staff" = "student") =>
    request<{ date: string | null }>(
      `/api/erp/attendance/latest-date${qs({ person_type: personType })}`,
    ),

  attendanceSummary: (date: string, personType: "student" | "staff" = "student") =>
    request<AttendanceSummary>(
      `/api/erp/attendance/summary${qs({ date, person_type: personType })}`,
    ),

  staffList: () => request<Page<StaffRecord>>(`/api/erp/staff${qs({ limit: LIMIT })}`),

  studentsPage: () => request<Page<StudentRecord>>(`/api/erp/students${qs({ limit: LIMIT })}`),

  // The school-wide ledger. Distinct from myInvoices() — that one is the
  // caller's own; this is every invoice, and the backend filters by role.
  invoicesPage: (statusFilter?: string) =>
    request<Page<Invoice>>(
      `/api/payments/invoices${qs({ limit: LIMIT, status_filter: statusFilter })}`,
    ),

  // ---- Per-user preferences ----------------------------------------------
  getPreference: <T = Record<string, unknown>>(key: string) =>
    request<SchoolSetting<T>>(`/api/erp/preferences/${key}`),

  putPreference: <T = Record<string, unknown>>(key: string, value: T) =>
    request<SchoolSetting<T>>(`/api/erp/preferences/${key}`, {
      method: "PUT",
      body: JSON.stringify({ value }),
    }),
};
