/**
 * Module privileges — the rules that decide which modules an employee sees.
 *
 * Both portals depend on these agreeing exactly: the principal portal previews
 * "what will this employee get", the staff portal enforces it. They used to carry
 * separate copies of the matching rule and had already drifted — the principal
 * matched a designation on `staff.designation` alone while the staff portal also
 * accepted `profile.role`, so the preview and the reality disagreed for anyone
 * whose two labels differed.
 */

/** A role-level grant: every employee with this designation gets these modules. */
export type DesignationGrant = { id: number; name: string; type: "Others" | "Admin"; granted: string[] };

/** A per-employee grant, keyed by staff id. Wins over the designation default. */
export type EmployeeOverride = { id: string; name: string; granted: string[] };

/**
 * Fold a designation label down to something comparable.
 *
 * Employee records carry a department suffix that the privilege list never does
 * ("Teacher — Science" vs "Teacher"), and seeded rows use an em dash while typed
 * ones use a hyphen. Comparing the raw strings meant a designation grant matched
 * almost nobody, which read as "the privileges I saved did nothing".
 */
export function normalizeDesignation(label: string | null | undefined): string {
  const [head = ""] = (label ?? "").split(/\s[—–-]\s/); // drop the " — Department" suffix, any dash
  return head
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Does this employee's designation/role label match this grant's name? */
export function designationMatches(grantName: string, labels: (string | null | undefined)[]): boolean {
  const target = normalizeDesignation(grantName);
  return !!target && labels.some((l) => normalizeDesignation(l) === target);
}

export type ResolvedAccess = {
  /** null means unrestricted — nothing governs this employee, so everything shows. */
  grants: string[] | null;
  source: "override" | "designation" | "admin-designation" | "unrestricted";
};

/**
 * The grants in force for one employee, most specific first:
 *   1. a per-employee override set for this exact staff id
 *   2. otherwise their designation's grant (an "Admin" designation is unrestricted)
 *   3. otherwise unrestricted
 *
 * Step 3 is deliberate: an employee whose designation nobody has configured must
 * not be locked out of the portal. It does mean a designation with no entry grants
 * everything — which is why the principal's list is seeded from the same
 * designation vocabulary the Add Employee form offers.
 */
export function resolveAccess(opts: {
  staffId?: string | null;
  designation?: string | null;
  role?: string | null;
  designations?: DesignationGrant[] | null;
  overrides?: EmployeeOverride[] | null;
}): ResolvedAccess {
  const { staffId, designation, role, designations, overrides } = opts;

  const override = staffId ? overrides?.find((e) => e.id === staffId) : undefined;
  if (override) return { grants: override.granted, source: "override" };

  // The designation label first, the role label only when no entry names the
  // designation: matched together, the first entry in the list that named
  // EITHER won, so a Librarian whose role is "Teacher" got the Teacher grant
  // instead of the Librarian ticks (sheet round 11, DES-1).
  const match =
    designations?.find((d) => designationMatches(d.name, [designation])) ??
    designations?.find((d) => designationMatches(d.name, [role]));
  if (match) {
    return match.type === "Admin"
      ? { grants: null, source: "admin-designation" }
      : { grants: match.granted, source: "designation" };
  }
  return { grants: null, source: "unrestricted" };
}

/**
 * Is a module allowed by these grants? Grant ids are either a bare module key
 * ("timetable") or one of its children ("class::Add Class"), so holding any child
 * grants the module. Baseline items pass no key and are always allowed.
 */
export function grantAllows(grants: string[] | null, moduleKey?: string): boolean {
  if (grants === null || !moduleKey) return true;
  return grants.some((id) => id === moduleKey || id.startsWith(moduleKey + "::"));
}

/* ── Office modules ──────────────────────────────────────────────────────────
 *
 * The modules a principal can tick on Employee → Designation that have no page
 * in the staff portal: their screens live in the principal portal (the school
 * office). Granting one opens the principal portal for that employee with just
 * these modules in its menu, and the server adds their permissions to the
 * employee's token (skolar_common/module_access.py, same module keys - keep the
 * two lists in step).
 *
 * `pages` are principal-portal paths; the first is where the module opens. A
 * path belongs to the module whose page is its longest prefix, so
 * /transport/vehicle is Transport and /setup/fees is Fees.
 *
 * Not office modules, and so never opened to an employee: Members & Access, the
 * Designation page itself and the School Profile, whose saves the server keeps
 * for the principal (they decide who may sign in and what each person gets).
 */
export type OfficeModule = { key: string; label: string; pages: string[] };

export const OFFICE_MODULES: OfficeModule[] = [
  { key: "employee", label: "Employees", pages: [
    "/staff", "/staff/add", "/staff/upload", "/staff/transfers", "/staff/department",
    "/staff/exits", "/staff/id-print", "/work-allocation", "/duty-monitoring",
  ] },
  { key: "admission", label: "Admissions", pages: [
    "/admissions", "/enquiries", "/invitees", "/setup/admission", "/reports/new-admission",
    "/students", "/certificates", "/certificate", "/udise",
  ] },
  { key: "fees", label: "Fees", pages: [
    "/billing", "/fees", "/setup/fees", "/setup/fee-structure", "/payments",
    "/reports/receipt-pdf", "/reports/receipt-details", "/reports/due-payment",
    "/reports/due-payment-detail", "/reports/receipt-revert",
  ] },
  { key: "payments", label: "Finance & Accounts", pages: ["/finance/ledger", "/finance", "/accounting"] },
  // Transport's fee pages (/fees/transport-fee-*) set fee items, so they are
  // Fees': a transport clerk without Fees does not get fee permissions.
  { key: "transport", label: "Transport", pages: [
    "/transport", "/transport-setup", "/students/pickup-id", "/tracking",
  ] },
  { key: "discipline", label: "Discipline & Behaviour", pages: ["/discipline", "/behaviour"] },
  { key: "health", label: "Health", pages: ["/healthcare", "/medical-room"] },
  { key: "operations", label: "Operations", pages: [
    "/library", "/setup/library", "/hostel", "/setup/hostel", "/students/hostel-report",
    "/inventory", "/setup/inventory", "/product-inventory", "/rate-plan-tax", "/procurement",
    "/orders", "/visitors", "/service-requests", "/scheduled-services",
  ] },
  { key: "configuration", label: "Configuration", pages: [
    "/setup/houses", "/setup/numbering", "/setup/print", "/setup/notifications",
    "/setup/custom-fields", "/setup/document-templates", "/setup/id-cards", "/configuration",
  ] },
];

/** The office module a principal-portal path belongs to, or undefined. */
export function officeModuleForPath(pathname: string): string | undefined {
  let best: { key: string; len: number } | undefined;
  for (const m of OFFICE_MODULES) {
    for (const p of m.pages) {
      if ((pathname === p || pathname.startsWith(`${p}/`)) && (!best || p.length > best.len)) {
        best = { key: m.key, len: p.length };
      }
    }
  }
  return best?.key;
}

/* ── Page-level grants ────────────────────────────────────────────────────────
 *
 * Employee → Designation lists the real menus: the staff portal's own pages,
 * and the principal portal's office pages in its menu order. A tick is then one
 * page, "<module>::<path>" ("admission::/admissions/enquiry",
 * "class::/lesson-plans"), and the portals open exactly the pages ticked.
 *
 * The server still decides permissions by module (module_access.py reads the
 * part before "::"), so a page's tick carries its module's permissions.
 *
 * Grants saved before this held per-module ticks ("fees::Fee Structure") or a
 * bare key: for a module whose ticks hold no path, the whole module stays open,
 * exactly as it was.
 */

/** The page a grant id names ("admission::/students" -> "/students"), if any. */
export function grantPage(id: string): string | undefined {
  const at = id.indexOf("::");
  if (at < 0) return undefined;
  const child = id.slice(at + 2);
  return child.startsWith("/") ? child : undefined;
}

/**
 * May these grants open this page of the module? `page` is the menu entry the
 * route sits under; with none (a route no menu entry covers) holding the module
 * is enough.
 */
export function pageGrantAllows(grants: string[] | null, moduleKey: string | undefined, page?: string): boolean {
  if (grants === null || !moduleKey) return true;
  const mine = grants.filter((id) => id === moduleKey || id.startsWith(`${moduleKey}::`));
  if (!mine.length) return false;
  const pages = mine.map(grantPage).filter((p): p is string => !!p);
  if (!pages.length || !page) return true;
  return pages.includes(page);
}

/**
 * Principal-portal pages never opened to an employee, whatever they hold: who
 * may sign in (Members & Access), who gets what (Designation), and the school's
 * own profile. Their saves are the principal's on the server too.
 */
export const PRINCIPAL_ONLY_PAGES = ["/members", "/staff/designation", "/setup/general"];

export function isPrincipalOnlyPage(path: string): boolean {
  return PRINCIPAL_ONLY_PAGES.some((p) => path === p || path.startsWith(`${p}/`));
}

/**
 * May an employee holding these grants open this principal-portal path?
 * `menuPages` are the principal menu's office pages: the longest one the path
 * sits under is the tick that decides.
 */
export function officePageAllowed(grants: string[] | null, path: string, menuPages: string[]): boolean {
  if (isPrincipalOnlyPage(path)) return false;
  const key = officeModuleForPath(path);
  if (!key) return false;
  if (grants === null) return true;
  const page = menuPages
    .filter((p) => (path === p || path.startsWith(`${p}/`)) && officeModuleForPath(p) === key)
    .sort((a, b) => b.length - a.length)[0];
  return pageGrantAllows(grants, key, page);
}

/** What GET /api/erp/staff/me/office-access answers. */
export type StaffOfficeAccess = {
  /** Office module keys open to this employee (all of them for a principal). */
  modules: string[];
  grants: string[] | null;
  source: "principal" | "override" | "designation" | "admin-designation" | "none";
  /** False when the grant changed after the token was minted: renew it. */
  token_current: boolean;
};
