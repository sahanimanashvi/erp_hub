/**
 * What Employee → Designation lets the principal tick: the real menus, page by
 * page, so a tick is exactly a page the employee then sees.
 *
 *   Staff portal   the staff portal's own menu items, grouped by the module
 *                  that governs them (portals/staff/lib/nav.ts).
 *   School office  the principal portal's office pages, in its own groups,
 *                  names and order (lib/office-menu.ts).
 *
 * A page's id is "<module>::<path>"; the server gives a module's permissions
 * for any of its pages (skolar_common/module_access.py), and the portals open
 * only the pages ticked (pageGrantAllows / officePageAllowed in @skolar/api).
 */
import { grantPage } from "@skolar/api";
import { NAV as STAFF_NAV } from "@staff/lib/nav";
import { officeMenuGroups } from "@/lib/office-menu";

export type TreePage = { id: string; key: string; href: string; label: string; stage?: string };
export type TreeGroup = { id: string; label: string; section: "staff" | "office"; pages: TreePage[] };

// A staff-portal module's name: its page's own name when it has one page, else
// the name these pages go by together.
const STAFF_GROUP_LABEL: Record<string, string> = {
  home: "Dashboard",
  exam: "Exams & Marks",
  homework: "Assignments",
  class: "Lessons & Content",
  operations: "Library (librarians only)",
  // Meetings / PTM and Daily Diary (sheet round 11, BUG-159).
  communication: "Communication",
};

let built: TreeGroup[] | null = null;

/** Every group of the tree, staff portal first, then the school office. */
export function privilegeTree(): TreeGroup[] {
  if (built) return built;
  const staff = new Map<string, TreeGroup>();
  for (const item of STAFF_NAV) {
    if (!item.module || item.header) continue;
    const g = staff.get(item.module) ?? { id: `staff:${item.module}`, label: "", section: "staff" as const, pages: [] };
    g.pages.push({ id: `${item.module}::${item.href}`, key: item.module, href: item.href, label: item.label });
    staff.set(item.module, g);
  }
  for (const [key, g] of staff) g.label = STAFF_GROUP_LABEL[key] ?? g.pages[0]!.label;
  const office = officeMenuGroups().map((g) => ({
    id: `office:${g.label}`,
    label: g.label,
    section: "office" as const,
    pages: g.pages.map((p) => ({ id: p.id, key: p.key, href: p.href, label: p.label, stage: p.stage })),
  }));
  built = [...staff.values(), ...office];
  return built;
}

/** Every page id the tree offers. */
export function allTreeIds(): string[] {
  return privilegeTree().flatMap((g) => g.pages.map((p) => p.id));
}

/** Every page id of these modules (a designation's starting grant). */
export function treeIdsFor(keys: string[]): string[] {
  return privilegeTree().flatMap((g) => g.pages.filter((p) => keys.includes(p.key)).map((p) => p.id));
}

/**
 * A saved grant as ticks of this tree. Grants saved before page ticks held
 * per-module ids ("employee::Add Employee") or bare keys, and those open their
 * whole module; they are shown that way - every page of the module ticked - so
 * what the page shows is what the employee has. Ids the tree does not know of
 * are kept as they are.
 */
export function asTreeTicks(granted: Iterable<string>): Set<string> {
  const ids = [...granted];
  const out = new Set<string>();
  const byKey = new Map<string, string[]>();
  for (const id of ids) {
    const key = id.split("::", 1)[0]!;
    byKey.set(key, [...(byKey.get(key) ?? []), id]);
  }
  for (const [key, mine] of byKey) {
    // Members & Access was a locked row of the old tree; it never opened
    // anything (the page is the principal's), so it is not carried over.
    if (key === "members") continue;
    const pages = mine.filter((id) => grantPage(id));
    const ofKey = treeIdsFor([key]);
    // Page ticks decide once a module has any; an older tick of the same module
    // beside them opens nothing more, so it is dropped rather than kept unseen.
    if (pages.length) pages.forEach((id) => out.add(id));
    else if (ofKey.length) ofKey.forEach((id) => out.add(id));
    else mine.forEach((id) => out.add(id));
  }
  return out;
}
