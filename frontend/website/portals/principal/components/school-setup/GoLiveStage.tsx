"use client";

/**
 * Go live — the required items, each with a jump to the stage that fixes it,
 * and the modules a school adds when it needs them, opened right here: each
 * one expands the module's own setup screen inline rather than leaving setup.
 */

import { useState, type ComponentType } from "react";
import dynamic from "next/dynamic";
import Link from "@principal/link";
import { ArrowRight, BedDouble, Check, BookOpen, Bus, ChevronDown, FileText, Fingerprint, Hash, Loader2, Megaphone, MessageSquare, Package, SlidersHorizontal } from "lucide-react";
import type { SetupCheck, SetupCompleteness } from "@skolar/api";
import { cn } from "@skolar/ui";
import { useNavVisible } from "@principal/components/shell/Sidebar";
import { Block, Notice } from "./kit";

const loading = () => (
  <div className="flex items-center gap-2 py-6 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
);

type Extra = { title: string; skipped: string; href: string; check?: string; icon: ComponentType<{ className?: string }>; Screen: ComponentType };

// Each module's own setup screen, loaded only when it is opened.
const EXTRAS: Extra[] = [
  { title: "Document numbering", skipped: "Default prefixes are used", href: "/setup/numbering", check: "numbering", icon: Hash, Screen: dynamic(() => import("@/app/(principal)/app/(app)/setup/numbering/page"), { loading }) },
  { title: "Document templates", skipped: "Built-in certificate and invoice layouts", href: "/setup/document-templates", check: "templates", icon: FileText, Screen: dynamic(() => import("@/app/(principal)/app/(app)/setup/document-templates/page"), { loading }) },
  { title: "Custom fields", skipped: "Only the standard student and staff details", href: "/setup/custom-fields", check: "custom_fields", icon: SlidersHorizontal, Screen: dynamic(() => import("@/app/(principal)/app/(app)/setup/custom-fields/page"), { loading }) },
  { title: "Notification channels", skipped: "Which of SMS, WhatsApp and email are on", href: "/configuration/notification", icon: Megaphone, Screen: dynamic(() => import("@/app/(principal)/app/(app)/configuration/notification/page"), { loading }) },
  { title: "Notification templates", skipped: "The wording of the messages the ERP sends", href: "/setup/notifications", icon: MessageSquare, Screen: dynamic(() => import("@/app/(principal)/app/(app)/setup/notifications/page"), { loading }) },
  { title: "Transport", skipped: "Routes, vehicles and stoppages", href: "/transport", icon: Bus, Screen: dynamic(() => import("@/app/(principal)/app/(app)/transport/page"), { loading }) },
  { title: "Hostel", skipped: "Blocks, room types and mess", href: "/setup/hostel", icon: BedDouble, Screen: dynamic(() => import("@/app/(principal)/app/(app)/setup/hostel/page"), { loading }) },
  { title: "Library", skipped: "Catalogue and circulation rules", href: "/setup/library", icon: BookOpen, Screen: dynamic(() => import("@/app/(principal)/app/(app)/setup/library/page"), { loading }) },
  { title: "Inventory", skipped: "Categories, units and suppliers", href: "/setup/inventory", icon: Package, Screen: dynamic(() => import("@/app/(principal)/app/(app)/setup/inventory/page"), { loading }) },
  { title: "Biometric devices", skipped: "Attendance is marked by hand", href: "/biometric", icon: Fingerprint, Screen: dynamic(() => import("@/app/(principal)/app/(app)/biometric/page"), { loading }) },
];

export function GoLiveStage({ data, whereIs, onGo }: {
  data: SetupCompleteness;
  /** A stage of this wizard (index), or a page of its own (href) for staff and students. */
  whereIs: (checkKey: string) => { index?: number; label: string; href?: string } | null;
  onGo: (index: number) => void;
}) {
  const visible = useNavVisible();
  const checks = new Map<string, SetupCheck>(data.areas.flatMap((a) => a.checks).map((c) => [c.key, c]));
  const required = data.areas.flatMap((a) => a.checks).filter((c) => c.required);
  const extras = EXTRAS.filter((x) => visible(x.href));
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="space-y-5">
      <Block title="Required" action={<span className="text-[13px] font-semibold text-brand-600">{data.required_done} of {data.required_total} done</span>}>
        {data.ready && <div className="mb-3"><Notice tone="success">Your school is ready to run. Anything left is optional.</Notice></div>}
        <ul className="grid gap-x-8 md:grid-cols-2">
          {required.map((c) => {
            const where = whereIs(c.key);
            return (
              <li key={c.key} className={cn("flex items-center gap-3 border-b border-slate-100 py-3", !c.done && "rounded-xl border-0 bg-[#FEF1E9] px-3")}>
                <span className={cn("grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full text-xs font-bold text-white", c.done ? "bg-brand-600" : "bg-[#F26522]")}>
                  {c.done ? <Check className="h-3 w-3" strokeWidth={3} /> : "!"}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink-900">{c.label}</p>
                  <p className={cn("truncate text-[13px]", c.done ? "text-slate-500" : "font-medium text-[#C24A10]")}>{c.done ? `${c.count} added` : c.hint}</p>
                </div>
                {!c.done && where?.href && (
                  <Link href={where.href} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-semibold text-ink-900 hover:bg-slate-50">
                    Add in {where.label} <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
                {!c.done && where && where.index !== undefined && (
                  <button type="button" onClick={() => onGo(where.index!)} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-semibold text-ink-900 hover:bg-slate-50">
                    Fix in {where.label} <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </Block>

      {extras.length > 0 && (
        <Block title="Add when you need them">
          <ul className="divide-y divide-slate-100">
            {extras.map((x) => {
              const c = x.check ? checks.get(x.check) : undefined;
              const isOpen = open === x.title;
              return (
                <li key={x.title}>
                  <button type="button" onClick={() => setOpen(isOpen ? null : x.title)} aria-expanded={isOpen} className="flex w-full items-center gap-3 py-3 text-left">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#EEF2F7] text-slate-600"><x.icon className="h-[18px] w-[18px]" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink-900">{x.title}</span>
                      <span className="block text-[13px] text-slate-500">{c?.done ? `${c.count} set up` : x.skipped}</span>
                    </span>
                    <span className="text-[13px] font-semibold text-brand-600">{isOpen ? "Close" : c?.done ? "Open" : "Set up"}</span>
                    <ChevronDown className={cn("h-4 w-4 text-slate-400 transition-transform", isOpen && "rotate-180")} />
                  </button>
                  {isOpen && (
                    <div className="mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-6">
                      <x.Screen />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Block>
      )}

      <div className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-end gap-3 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-8">
        {data.ready ? (
          <Link href="/dashboard" className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700">
            Finish setup <ArrowRight className="h-4 w-4" />
          </Link>
        ) : (
          <span className="text-[13px] font-medium text-slate-600">
            Fix {data.required_total - data.required_done} required {data.required_total - data.required_done === 1 ? "item" : "items"} to finish setup
          </span>
        )}
      </div>
    </div>
  );
}
