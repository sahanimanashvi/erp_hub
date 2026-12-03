"use client";

import { use } from "react";
import Link from "@super-admin/link";
import { ArrowLeft, ArrowRight, CheckCircle2 } from "lucide-react";
import { Card } from "@super-admin/components/ui";
import { usePermissions } from "@super-admin/lib/permissions";
import { sectionByKey } from "../config";

/**
 * Each setup section is the platform-level entry point for a concern that has a
 * dedicated module. Rather than duplicate those, the section explains what it
 * configures and links straight into the module that manages it — all of it
 * declared in ../config.
 *
 * The permission check is the page's own, not the sidebar's. Hiding a link does
 * not stop a typed URL, so a section whose module the viewer cannot open is
 * refused here too. For a real Super Admin (implicit-all) nothing changes.
 */

/** Shared shell for the two states where there is nothing to show. */
function SetupNotice({ title, body }: { title: string; body: string }) {
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <h1 className="text-xl font-bold text-ink-900">{title}</h1>
      <p className="mt-2 text-sm text-slate-500">{body}</p>
      <Link
        href="/setup"
        className="mt-6 inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Setup
      </Link>
    </div>
  );
}

export default function SetupSectionPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = use(params);
  const { can } = usePermissions();
  const section = sectionByKey(key);

  if (!section) {
    return <SetupNotice title="Setup section not found" body="This setup section doesn’t exist." />;
  }

  if (!can(`${section.module}.view`)) {
    return (
      <SetupNotice
        title="Restricted"
        body={`You don’t have permission to open ${section.label}.`}
      />
    );
  }

  return (
    <>
      <Link href="/setup" className="mb-6 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-ink-800">
        <ArrowLeft className="h-4 w-4" /> Platform Setup
      </Link>

      <div className="mb-8 flex items-start gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">{section.icon}</span>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">{section.label}</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">{section.blurb}</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card>
          <h2 className="font-semibold text-ink-900">What this configures</h2>
          <ul className="mt-4 space-y-3">
            {section.points.map((p) => (
              <li key={p} className="flex items-start gap-3 text-sm text-ink-700">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="flex flex-col justify-between gap-4">
          <div>
            <h2 className="font-semibold text-ink-900">Manage</h2>
            <p className="mt-1 text-sm text-slate-500">Open the module that manages {section.label.toLowerCase()}.</p>
          </div>
          <Link href={section.href} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
            {section.cta} <ArrowRight className="h-4 w-4" />
          </Link>
          {section.related?.some((r) => can(`${r.module}.view`)) && (
            <div className="border-t border-slate-100 pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Done elsewhere</p>
              <ul className="mt-2 space-y-2">
                {section.related.filter((r) => can(`${r.module}.view`)).map((r) => (
                  <li key={r.href}>
                    <Link href={r.href} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">
                      {r.label} <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
