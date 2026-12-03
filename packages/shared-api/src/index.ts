export { apiFetch, apiBaseUrl, ApiClientError, setAccessToken, getAccessToken, tokenPermissions, hasTokenPermission, setUnauthorizedHandler, type ApiError } from "./client";
export { api } from "./endpoints";
export * from "./control-plane";
export { moduleForPage, moduleInPlan, pageInPlan, type Portal } from "./modules";
export {
  createSessionStore,
  isTokenStale,
  tokenExpiry,
  type RestoreResult,
  type SessionStore,
  type StoredSession,
} from "./session";
export { fetchAllPages, MAX_PAGE } from "./paging";
export { captureVisitorFromUrl } from "./visitor";
export { builtInPtmRoom, ptmMeetingLink, isBuiltInPtmRoom } from "./ptm";
export * from "./school-hours";
export * from "./dates";
export * from "./types";
export * from "./ledger";
export * from "./fees-extra";
export * from "./hostel";
export * from "./students-extra";
export * from "./exams-extra";
export * from "./period-attendance";
export * from "./content-library";
export * from "./transport-driver";
export * from "./budget";
export * from "./institution";
export * from "./college";
export * from "./newsletters";
export * from "./diary";
export {
  STATUS_BADGE as ONLINE_CLASS_STATUS_BADGE,
  STATUS_LABEL as ONLINE_CLASS_STATUS_LABEL,
  builtInRoom,
  classStatus,
  classWindow,
  isBuiltInRoom,
  linkNote,
  meetingLink,
  fmtClassDate,
  fmtClassTime,
  type ClassStatus,
  type OnlineClassInput,
  type OnlineClassRow,
  type ZoomStatus,
  noticeSummary,
  classroomState,
  listedClassState,
  type ClassAttendee,
  type ClassJoin,
  type ClassNotice,
  type ClassRole,
  type ClassroomConfig,
  type LiveStatus,
  type RecordingStatus,
} from "./online-class";
export {
  normalizeDesignation,
  designationMatches,
  resolveAccess,
  grantAllows,
  OFFICE_MODULES,
  officeModuleForPath,
  grantPage,
  pageGrantAllows,
  officePageAllowed,
  isPrincipalOnlyPage,
  PRINCIPAL_ONLY_PAGES,
  type DesignationGrant,
  type EmployeeOverride,
  type OfficeModule,
  type ResolvedAccess,
  type StaffOfficeAccess,
} from "./privileges";

/**
 * Roles mirror the backend enum (see libs/py-common/skolar_common/rbac.py).
 * Hierarchy (highest → lowest): Super Admin → Principal → Teacher → Student →
 * Parent → Accountant → HR → Staff. (`tutor` is a cross-cutting marketplace role.)
 * There is no school-level `admin` role — it was folded into `principal`.
 */
export const ROLES = [
  "superadmin",
  "principal",
  "teacher",
  "student",
  "parent",
  "accountant",
  "hr",
  "staff",
  "tutor",
] as const;
export type Role = (typeof ROLES)[number];

/**
 * Leave types are configurable per school (Employee Leave → Leave Type) and
 * stored in the `leave_types` school setting. `code` is what
 * leave_requests.leave_type holds — lowercase, <=16 chars to match the column —
 * while `name` is what people see. These four are the fallback when a school
 * has never opened the Leave Type screen, and their codes match the values the
 * seeded data already uses.
 */
export type LeaveTypeDef = {
  code: string;
  name: string;
  /** Monthly | Yearly | Session | On Occassion — how the allotment resets. */
  validity: string;
  paid: boolean;
  /** Days granted per validity period. 0 = unlimited/uncounted. */
  default_days: number;
  enabled: boolean;
};

export const DEFAULT_LEAVE_TYPES: LeaveTypeDef[] = [
  { code: "casual", name: "Casual Leave", validity: "Yearly", paid: true, default_days: 6, enabled: true },
  { code: "sick", name: "Sick Leave", validity: "Yearly", paid: true, default_days: 6, enabled: true },
  { code: "earned", name: "Earned Leave", validity: "Yearly", paid: true, default_days: 10, enabled: true },
  { code: "unpaid", name: "Unpaid Leave", validity: "Yearly", paid: false, default_days: 20, enabled: true },
];

/** Slug a display name into a storable code, e.g. "Accident Leave" -> "accident". */
export function leaveTypeCode(name: string): string {
  const base = name.trim().toLowerCase().replace(/\bleave\b/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const safe = (base || "leave").slice(0, 16);
  return /^[a-z]/.test(safe) ? safe : `l${safe}`.slice(0, 16);
}

export const LEAVE_TYPES_SETTING = "leave_types";
