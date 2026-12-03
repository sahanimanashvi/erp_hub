/**
 * The school office as the principal portal's menu lays it out: its groups
 * (Admissions, Students, Employees, Fees & Payments ...), and in each the pages
 * that belong to an office module, in the menu's order and with its names.
 *
 * One list, read by three places so they cannot drift apart:
 *   - Employee → Designation, where the principal ticks these pages;
 *   - the staff portal's "School office" menu, which shows the ticked ones;
 *   - the principal portal's OfficeGuard, which opens only the ticked ones.
 *
 * Each page's grant id is "<module>::<path>" (packages/shared-api privileges.ts).
 */
import { isPrincipalOnlyPage, officeModuleForPath } from "@skolar/api";
import { NAV, reportPages, setupItems } from "@principal/components/shell/Sidebar";

export type OfficePage = { id: string; key: string; href: string; label: string; stage?: string };
export type OfficeGroup = { label: string; pages: OfficePage[] };

let groups: OfficeGroup[] | null = null;

/** The principal menu's office pages, grouped as that menu groups them. */
export function officeMenuGroups(): OfficeGroup[] {
  // Built on first use, not at import: the principal sidebar imports the
  // office guard, which imports this, which imports the sidebar.
  if (groups) return groups;
  const seen = new Set<string>();
  const source: { label: string; links: { href: string; label: string; stage?: string }[] }[] = [
    ...NAV.map((m) => ({ label: m.label, links: m.children ?? (m.href ? [{ href: m.href, label: m.label }] : []) })),
    { label: "Reports", links: reportPages },
    { label: "Settings", links: setupItems },
  ];
  groups = source
    .map((g) => ({
      label: g.label,
      pages: g.links.flatMap((c): OfficePage[] => {
        if (seen.has(c.href) || isPrincipalOnlyPage(c.href)) return [];
        const key = officeModuleForPath(c.href);
        if (!key) return [];
        seen.add(c.href);
        return [{ id: `${key}::${c.href}`, key, href: c.href, label: c.label, stage: c.stage }];
      }),
    }))
    .filter((g) => g.pages.length > 0);
  return groups;
}

/** Every office page of the principal menu, in menu order. */
export function officeMenuPages(): string[] {
  return officeMenuGroups().flatMap((g) => g.pages.map((p) => p.href));
}
