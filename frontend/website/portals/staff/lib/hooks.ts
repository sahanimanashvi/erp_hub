"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ApiClientError,
  api,
  grantAllows, pageGrantAllows,
  resolveAccess,
  type AiFeatureGroup,
  type DesignationGrant,
  type EmployeeOverride,
} from "@skolar/api";

/** The logged-in teacher's staff record (404 → null when not linked). */
export function useStaff() {
  return useQuery({
    queryKey: ["staff-me"],
    queryFn: async () => {
      try {
        return await api.myStaffRecord();
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 404) return null;
        throw err;
      }
    },
    retry: false,
  });
}

/**
 * Module access for the logged-in employee. The rule itself lives in @skolar/api
 * (resolveAccess) so the principal portal's preview and this enforcement cannot
 * drift apart — they were separate copies, and had already diverged on whether
 * profile.role counted as a designation label.
 *
 * Layers, most specific first: a per-employee override, else the designation's
 * grant, else unrestricted. FAIL-OPEN by design — an employee whose designation
 * nobody configured keeps full access rather than being locked out.
 *
 * The two settings are refetched whenever the window regains focus, so a change
 * the principal saves reaches an already-open staff portal on the next tab switch
 * rather than waiting for a hard reload.
 */
export function useModuleAccess() {
  const staffQ = useStaff();
  const settingQuery = (key: string) => ({
    queryKey: [key],
    queryFn: async () => {
      try { return await api.getSetting(key); } catch { return null; }
    },
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnMount: "always" as const,
  });
  const cfgQ = useQuery(settingQuery("designation_privileges"));
  const empQ = useQuery(settingQuery("employee_privileges"));

  const staff = staffQ.data;
  const designations = (cfgQ.data?.value as { designations?: DesignationGrant[] } | undefined)?.designations;
  const overrides = (empQ.data?.value as { employees?: EmployeeOverride[] } | undefined)?.employees;
  const role = ((staff?.profile ?? {}) as Record<string, unknown>).role as string | undefined;

  const { grants, source } = resolveAccess({
    staffId: staff?.id,
    designation: staff?.designation,
    role,
    designations,
    overrides,
  });

  const ready = !staffQ.isLoading && !cfgQ.isLoading && !empQ.isLoading;
  // Nothing is enforced until every input has landed — otherwise the first paint
  // would apply "unrestricted" and flash modules that are about to be hidden.
  const enforced = ready && grants !== null;
  // Librarian-only modules (e.g. the Library) show only for a librarian; teachers
  // and other staff never see them. Identified by designation or role label.
  const isLibrarian = [staff?.designation, role].some((l) => (l ?? "").toLowerCase().includes("librarian"));

  /** May this employee open the module, or (with `href`) that page of it? A
   *  page is open when it is ticked on Employee → Designation; a module whose
   *  ticks name no pages (saved before page ticks) stays open whole. */
  function allowed(moduleKey?: string, href?: string): boolean {
    if (!ready || !moduleKey) return true; // fail-open + always-on items
    return href ? pageGrantAllows(grants, moduleKey, href) : grantAllows(grants, moduleKey);
  }
  return { allowed, enforced, ready, isLibrarian, source };
}

/** The AI tools a teacher can have — what "any" in a nav entry means. */
const TEACHER_AI: AiFeatureGroup[] = ["assistant", "quiz", "assignment", "grading", "board"];

/**
 * The school's AI, as its subscription sets it: the super admin's plan (and any
 * per-school override) decides whether AI is on and which tools are included,
 * and the central server pushes that to this school's server.
 *
 * Hidden while it loads, so AI Studio never flashes for a school that doesn't
 * have it. Open if the request fails: the server refuses a call outside the
 * plan whatever the screen shows, so a network blip must not hide the tools.
 */
export function useAiAccess() {
  const q = useQuery({
    queryKey: ["ai-policy"],
    queryFn: () => api.aiPolicy(),
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
  const policy = q.data;
  const ready = !q.isLoading;

  function allows(group?: AiFeatureGroup | "any"): boolean {
    if (!group) return true;
    if (!ready) return false;
    if (!policy?.allowed) return true;
    if (group === "any") return TEACHER_AI.some((g) => policy.allowed[g]);
    return !!policy.allowed[group];
  }
  return { policy, ready, allows };
}

export function useMyCourses(teacherId?: string | null) {
  return useQuery({
    queryKey: ["my-courses", teacherId],
    queryFn: () => api.courses(teacherId ? { teacher_id: teacherId } : undefined),
  });
}

export function useCourse(id: string) {
  return useQuery({ queryKey: ["course", id], queryFn: () => api.course(id) });
}
export function useLessons(courseId: string) {
  return useQuery({ queryKey: ["lessons", courseId], queryFn: () => api.lessons(courseId) });
}
export function useAssignments(courseId: string) {
  return useQuery({ queryKey: ["assignments", courseId], queryFn: () => api.assignments(courseId) });
}
export function useSubmissions(assignmentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["submissions", assignmentId],
    queryFn: () => api.submissions(assignmentId),
    enabled,
  });
}
export function useExams() {
  return useQuery({ queryKey: ["exams"], queryFn: () => api.exams() });
}
export function useStudents(sectionId?: string) {
  return useQuery({ queryKey: ["students", sectionId], queryFn: () => api.students(sectionId) });
}

/** Whether this login drives a bus route (so My Bus Route is offered). */
/** Whether this staff member sits on the college's student grievance committee (or runs the college). */
export function useIsGrievanceMember(): boolean {
  const q = useQuery({ queryKey: ["grievance-role"], queryFn: () => api.grievanceRole(), staleTime: 5 * 60_000, retry: false });
  return q.data?.manager === true;
}

export function useIsDriver(): boolean {
  const q = useQuery({ queryKey: ["driver-routes"], queryFn: () => api.myDriverRoutes(), staleTime: 5 * 60_000, retry: false });
  return (q.data ?? []).length > 0;
}

/** The school day and the school's clock (Setup > School Profile's class timing,
 *  else the timetable, else 08:30-14:30). Null until it loads, or when it cannot
 *  be read: a form then bounds only what it can, and the server still refuses. */
export function useSchoolHours() {
  const q = useQuery({ queryKey: ["school-hours"], queryFn: () => api.schoolHours(), staleTime: 10 * 60_000, retry: false });
  return q.data ?? null;
}
