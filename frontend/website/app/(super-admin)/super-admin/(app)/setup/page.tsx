"use client";

import Link from "@super-admin/link";
import { ChevronRight } from "lucide-react";
import { Card, PageHeader } from "@super-admin/components/ui";
import { usePermissions } from "@super-admin/lib/permissions";
import { SECTIONS, GROUP_ORDER } from "./config";

/**
 * Setup overview. Sections are filtered by the same permission the sidebar and
 * the section page use — offering a card that its own page would refuse is
 * worse than not offering it. A real Super Admin holds every module, so this
 * hides nothing for them.
 */
export default function SetupOverviewPage() {
  const { can } = usePermissions();
  const allowed = SECTIONS.filter((s) => can(`${s.module}.view`));

  return (
    <>
      <PageHeader
        title="Platform Setup"
        subtitle="Configure tenants, billing, access and platform-wide settings."
      />

      {allowed.length === 0 && (
        <Card>
          <p className="text-sm text-slate-500">
            No setup sections are available to you. Ask a platform administrator if you need access.
          </p>
        </Card>
      )}

      <div className="space-y-8">
        {GROUP_ORDER.map((group) => {
          const items = allowed.filter((s) => s.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group}>
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">{group}</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((s) => (
                  <Link key={s.key} href={`/setup/${s.key}`} className="group">
                    <Card className="flex items-center gap-4 transition group-hover:border-brand-200 group-hover:shadow-md">
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">{s.icon}</span>
                      <p className="min-w-0 flex-1 font-semibold text-ink-800">{s.label}</p>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:text-brand-500" />
                    </Card>
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
