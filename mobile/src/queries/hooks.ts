/**
 * React Query hooks over the mobile endpoint surface.
 *
 * Mirrors the per-portal lib/hooks.ts files on web, but as one shared set since
 * a single app serves every role.
 */
import { useQuery } from "@tanstack/react-query";
import { endpoints } from "../api/endpoints";

/** Query keys, centralised so invalidation never guesses at a string. */
export const keys = {
  me: ["me"] as const,
  studentRecord: ["student", "me"] as const,
  staffRecord: ["staff", "me"] as const,
  children: ["children"] as const,
  subjects: ["subjects"] as const,
  timetable: (sectionId: string) => ["timetable", sectionId] as const,
  homework: (sectionId?: string) => ["homework", sectionId ?? "all"] as const,
  exams: ["exams"] as const,
  examResults: (examId: string) => ["exam-results", examId] as const,
  invoices: ["invoices", "me"] as const,
  invoicesForStudent: (studentId: string) => ["invoices", studentId] as const,
  announcements: ["announcements"] as const,
  conversations: ["conversations"] as const,
  messages: (conversationId: string) => ["messages", conversationId] as const,
  unreadMessages: ["unread", "messages"] as const,
  unreadNotifications: ["unread", "notifications"] as const,
  courses: (sectionId?: string) => ["courses", sectionId ?? "all"] as const,
  analyticsOverview: ["analytics", "overview"] as const,
  analyticsAcademic: ["analytics", "academic"] as const,
  attendanceLatestDate: (personType: string) => ["attendance", "latest", personType] as const,
  attendanceSummary: (date: string, personType: string) =>
    ["attendance", "summary", personType, date] as const,
  staffList: ["staff", "all"] as const,
  studentsPage: ["students", "all"] as const,
  invoicesAll: (statusFilter?: string) => ["invoices", "all", statusFilter ?? "any"] as const,
};

export function useMyStudentRecord(enabled = true) {
  return useQuery({
    queryKey: keys.studentRecord,
    queryFn: () => endpoints.myStudentRecord(),
    enabled,
  });
}

export function useMyStaffRecord(enabled = true) {
  return useQuery({
    queryKey: keys.staffRecord,
    queryFn: () => endpoints.myStaffRecord(),
    enabled,
  });
}

export function useMyChildren(enabled = true) {
  return useQuery({
    queryKey: keys.children,
    queryFn: () => endpoints.myChildren(),
    enabled,
  });
}

export function useSubjects() {
  return useQuery({
    queryKey: keys.subjects,
    queryFn: () => endpoints.subjects(),
    // Subject lists change once a term at most.
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * `sectionId` is nullable on StudentRecord — a student not yet assigned to a
 * section has no timetable to fetch, so the query stays disabled rather than
 * firing a request that would 422.
 */
export function useTimetable(sectionId: string | null | undefined) {
  return useQuery({
    queryKey: keys.timetable(sectionId ?? ""),
    queryFn: () => endpoints.timetable(sectionId as string),
    enabled: Boolean(sectionId),
  });
}

export function useHomework(sectionId?: string | null) {
  return useQuery({
    queryKey: keys.homework(sectionId ?? undefined),
    queryFn: () => endpoints.homework(sectionId ? { section_id: sectionId } : {}),
  });
}

export function useExams() {
  return useQuery({ queryKey: keys.exams, queryFn: () => endpoints.exams() });
}

export function useExamResults(examId: string | null) {
  return useQuery({
    queryKey: keys.examResults(examId ?? ""),
    queryFn: () => endpoints.examResults(examId as string),
    enabled: Boolean(examId),
  });
}

export function useMyInvoices() {
  return useQuery({ queryKey: keys.invoices, queryFn: () => endpoints.myInvoices() });
}

export function useInvoicesForStudent(studentId: string | null) {
  return useQuery({
    queryKey: keys.invoicesForStudent(studentId ?? ""),
    queryFn: () => endpoints.invoicesForStudent(studentId as string),
    enabled: Boolean(studentId),
  });
}

export function useAnnouncements() {
  return useQuery({ queryKey: keys.announcements, queryFn: () => endpoints.announcements() });
}

export function useConversations() {
  return useQuery({ queryKey: keys.conversations, queryFn: () => endpoints.conversations() });
}

export function useConversationMessages(conversationId: string | null) {
  return useQuery({
    queryKey: keys.messages(conversationId ?? ""),
    queryFn: () => endpoints.conversationMessages(conversationId as string),
    enabled: Boolean(conversationId),
  });
}

/**
 * Unread counts back the tab badges. There is no push and no WebSocket in the
 * platform — polling is the only mechanism available, so this refetches on a
 * timer. 60s is a deliberate compromise between freshness and battery.
 */
export function useUnreadCounts() {
  const messages = useQuery({
    queryKey: keys.unreadMessages,
    queryFn: () => endpoints.messagesUnread(),
    refetchInterval: 60_000,
  });
  const notifications = useQuery({
    queryKey: keys.unreadNotifications,
    queryFn: () => endpoints.notificationsUnread(),
    refetchInterval: 60_000,
  });
  return {
    messages: messages.data?.unread ?? 0,
    notifications: notifications.data?.unread ?? 0,
  };
}

export function useCourses(params: { section_id?: string; teacher_id?: string } = {}) {
  return useQuery({
    queryKey: keys.courses(params.section_id ?? params.teacher_id),
    queryFn: () => endpoints.courses(params),
  });
}

// ---- Oversight (principal) -------------------------------------------------

export function useAnalyticsOverview() {
  return useQuery({
    queryKey: keys.analyticsOverview,
    queryFn: () => endpoints.analyticsOverview(),
  });
}

export function useAnalyticsAcademic() {
  return useQuery({
    queryKey: keys.analyticsAcademic,
    queryFn: () => endpoints.analyticsAcademic(),
  });
}

export function useAttendanceLatestDate(personType: "student" | "staff" = "student") {
  return useQuery({
    queryKey: keys.attendanceLatestDate(personType),
    queryFn: () => endpoints.attendanceLatestDate(personType),
  });
}

/**
 * Depends on useAttendanceLatestDate: a school that has never marked a register
 * has no date to summarise, so the query stays disabled rather than sending
 * `date=` and taking a 422.
 */
export function useAttendanceSummary(
  date: string | null | undefined,
  personType: "student" | "staff" = "student",
) {
  return useQuery({
    queryKey: keys.attendanceSummary(date ?? "", personType),
    queryFn: () => endpoints.attendanceSummary(date as string, personType),
    enabled: Boolean(date),
  });
}

export function useStaffList() {
  return useQuery({
    queryKey: keys.staffList,
    queryFn: () => endpoints.staffList(),
  });
}

export function useStudentsPage() {
  return useQuery({
    queryKey: keys.studentsPage,
    queryFn: () => endpoints.studentsPage(),
  });
}

export function useInvoicesAll(statusFilter?: string) {
  return useQuery({
    queryKey: keys.invoicesAll(statusFilter),
    queryFn: () => endpoints.invoicesPage(statusFilter),
  });
}
