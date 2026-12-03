"use client";

import Link from "@principal/link";
import { LayoutTemplate, Palette } from "lucide-react";

/**
 * Website > Design: the template and the site's look (logo, colours, contact)
 * are one step with two tabs (Principal BUG-143). Each tab keeps its own
 * address, so /website/templates and /website/settings still open.
 */
export function DesignTabs({ current }: { current: "templates" | "settings" }) {
  const tabs = [
    { key: "templates" as const, label: "Template", href: "/website/templates", icon: LayoutTemplate },
    { key: "settings" as const, label: "Site Settings", href: "/website/settings", icon: Palette },
  ];
  return (
    <div role="tablist" aria-label="Theme" className="mb-4 inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
      {tabs.map((t) =>
        t.key === current ? (
          <span key={t.key} role="tab" aria-selected className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-brand-700 shadow-sm">
            <t.icon className="h-4 w-4" /> {t.label}
          </span>
        ) : (
          <Link key={t.key} href={t.href} role="tab" aria-selected={false} className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-slate-500 hover:text-slate-700">
            <t.icon className="h-4 w-4" /> {t.label}
          </Link>
        ),
      )}
    </div>
  );
}
