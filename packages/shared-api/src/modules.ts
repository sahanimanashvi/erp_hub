/**
 * ERP modules a plan can include, and which portal pages belong to each.
 *
 * The keys are skolar_common.modules' keys (the backend catalog, which also
 * maps API paths and refuses calls to a module the school's plan leaves out).
 * This side only needs page prefixes, so a portal can hide the pages of a
 * module its school does not have. Keep the two lists in step.
 *
 * A school's list arrives on its membership (`MyMembership.modules`); null or
 * absent means every module.
 */

export type Portal = "principal" | "teacher" | "student" | "parent";

const PAGES: Record<string, Partial<Record<Portal, string[]>>> = {
  admissions: { principal: ["/admissions", "/enquiries", "/invitees"] },
  front_office: { principal: ["/visitors", "/service-requests", "/scheduled-services"] },
  exams: {
    principal: ["/exams", "/exam-management", "/result-management"],
    teacher: ["/exams", "/gradebook"],
    student: ["/exams", "/grades"],
    parent: ["/exams", "/grades"],
  },
  online_exams: { principal: ["/online-exams"], student: ["/online-exams"] },
  homework: {
    principal: ["/homework", "/courses", "/study-documents", "/lecture-topics", "/academics/syllabus", "/academics/manage-syllabus"],
    teacher: ["/assignments", "/subjects", "/courses", "/lesson-plans", "/resources", "/notes"],
    student: ["/assignments", "/courses", "/study-material"],
    parent: ["/assignments", "/courses", "/study-material"],
  },
  online_classes: {
    principal: ["/online-class", "/virtual-classroom"],
    teacher: ["/online-class"],
    student: ["/live-classes"],
    parent: ["/live-classes"],
  },
  assessment: { teacher: ["/student-ratings"], student: ["/assessment"], parent: ["/assessment"] },
  fees: {
    principal: ["/fees", "/billing", "/payments", "/rate-plan-tax"],
    student: ["/fees"],
    parent: ["/fees"],
  },
  accounting: { principal: ["/accounting", "/finance"] },
  payroll: { principal: ["/hr", "/employee-salary"], teacher: ["/payslips"] },
  library: { principal: ["/library"], teacher: ["/library"], student: ["/library"] },
  transport: { principal: ["/transport", "/tracking"], parent: ["/transport", "/bus-tracker"] },
  hostel: { principal: ["/hostel"] },
  inventory: { principal: ["/inventory", "/product-inventory", "/procurement", "/orders"] },
  certificates: { principal: ["/certificates", "/certificate"], student: ["/certificates"], parent: ["/certificates"] },
  biometric: { principal: ["/biometric"] },
  activities: { principal: ["/activities", "/achievements", "/events", "/gallery"] },
  ptm: {
    principal: ["/ptm-feedback"],
    teacher: ["/meetings"],
    student: ["/meetings"],
    parent: ["/meetings"],
  },
  analytics: { principal: ["/analytics", "/early-warning", "/reports"], teacher: ["/reports"] },
  website: { principal: ["/website"] },
  smart_board: { principal: ["/smart-board"], teacher: ["/ai/board"] },
  udise: { principal: ["/udise"] },
};

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** The module a portal page belongs to, or null when it is core ERP. */
export function moduleForPage(portal: Portal, path: string): string | null {
  let best: { key: string; len: number } | null = null;
  for (const [key, pages] of Object.entries(PAGES)) {
    for (const prefix of pages[portal] ?? []) {
      if (under(path, prefix) && (!best || prefix.length > best.len)) best = { key, len: prefix.length };
    }
  }
  return best?.key ?? null;
}

/** May this school see the page? `modules` null/undefined = every module. */
export function pageInPlan(portal: Portal, path: string, modules: string[] | null | undefined): boolean {
  if (!modules) return true;
  const key = moduleForPage(portal, path);
  return key === null || modules.includes(key);
}

/** Is the module in the school's plan? `modules` null/undefined = every module. */
export function moduleInPlan(key: string, modules: string[] | null | undefined): boolean {
  return !modules || modules.includes(key);
}
