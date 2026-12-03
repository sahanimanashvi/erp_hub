"use client";

/**
 * Client-side mirror of skolar_common/rbac.py — for UI gating only. The
 * backend's can_access()/require() dependencies are the real enforcement
 * boundary; this hook just decides what to show.
 *
 * Only keys the nav/pages actually check are mapped (kept in sync with
 * skolar_common/auth.py's KEY_TO_PERMISSION). Any other module key has no
 * backend Permission yet (roadmap module) and stays visible until one lands.
 */
import { tokenPermissions } from "@skolar/api";
import { useAuth } from "./auth";

const PERMISSION_MAP: Record<string, string> = {
  "students.view": "student:read",
  "students.create": "student:write",
  "students.edit": "student:write",
  "staff.view": "staff:read",
  "staff.create": "staff:write",
  "staff.edit": "staff:write",
  "reports.view": "analytics:view",
  "reports.export": "analytics:view",
  "reports.configure": "analytics:view",
  "users.view": "user:read",
  // Marking exams: attendance, marks, co-scholastic grades, remarks
  // (lms:manage on the exam routes). A page merged with its old "View" twin
  // is read-only without it.
  "exams.edit": "lms:manage",
};

// Mirrors ROLE_PERMISSIONS[Role.PRINCIPAL] in skolar_common/rbac.py — keep in
// sync if that grant changes. Anyone else here is an employee using their
// office modules, whose token's own permissions are read instead.
const PRINCIPAL_PERMISSIONS = new Set([
  "school:read", "school:write", "membership:manage",
  "user:read", "user:write",
  "erp:read", "erp:manage", "student:read", "student:write",
  "staff:read", "staff:write", "timetable:write",
  "lms:read", "lms:manage", "submission:read", "grade:write",
  "ai:tutor", "ai:manage", "ai:reports",
  "tutor:browse", "tutor:manage",
  "comm:read", "comm:message", "comm:announce",
  "fee:manage", "fee:read", "fee:pay", "analytics:view",
]);

export function usePermissions() {
  const { activeSchool } = useAuth();
  const role = activeSchool?.role;

  function can(key: string): boolean {
    const perm = PERMISSION_MAP[key];
    if (!perm) return true;
    if (role === "principal") return PRINCIPAL_PERMISSIONS.has(perm);
    // An employee using their office modules here (lib/office-access): what
    // their own token holds, which is what the server will allow.
    return tokenPermissions().has(perm);
  }

  // No school-level module toggle system exists on the backend yet — every
  // module stays enabled until one lands (see skolar_common — no such table).
  function moduleEnabled(_mod: string): boolean {
    return true;
  }

  return { can, moduleEnabled };
}
