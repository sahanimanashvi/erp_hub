"use client";

import Link from "@parent/link";
import { usePathname } from "@parent/navigation";
import { pageForInstitution, pageInPlan } from "@skolar/api";
import { cn } from "@skolar/ui";
import { groupOf, isAt } from "@parent/lib/nav-groups";
import { useInstitutionType, usePlanModules } from "@parent/lib/plan-modules";

/**
 * The tabs at the top of a page whose sidebar entry holds more than one page
 * (Parent BUG-094 to BUG-096): Calendar | Academic calendar, Exams | Grades,
 * Teachers | Messages | Meetings, and so on. Each tab is its page's own address.
 * Nothing is drawn for a page that stands alone, or whose group the plan
 * narrows to one page.
 */
export function PageTabs() {
  const pathname = usePathname();
  const modules = usePlanModules();
  const kind = useInstitutionType();
  const group = groupOf(pathname);
  if (!group) return null;
  const pages = group.pages.filter((p) => pageInPlan("parent", p.href, modules) && pageForInstitution("parent", p.href, kind));
  if (pages.length < 2) return null;
  // overflow-y-hidden: the tabs' -mb-px makes the strip 1px taller than its box,
  // and overflow-x-auto alone then scrolls it up and down too - Windows drew a
  // useless up/down scrollbar at the right of every tabbed page (Parent BUG-12).
  return (
    <nav aria-label={group.label} className="mb-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 print:hidden">
      {pages.map((p) => {
        const on = isAt(pathname, p.href);
        return (
          <Link
            key={p.href}
            href={p.href}
            aria-current={on ? "page" : undefined}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-3.5 py-2.5 text-sm font-semibold transition",
              on ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-ink-800",
            )}
          >
            {p.label}
          </Link>
        );
      })}
    </nav>
  );
}
