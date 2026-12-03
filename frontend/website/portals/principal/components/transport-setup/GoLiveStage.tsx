"use client";

/**
 * Go live: what is set up, what is not, and where tracking is watched from.
 */

import Link from "@principal/link";
import { ArrowRight, Check, Radar } from "lucide-react";
import { cn } from "@skolar/ui";
import { Block, Notice } from "@principal/components/school-setup/kit";

export type StepStatus = { key: string; label: string; done: boolean; optional?: boolean; detail: string };

export function GoLiveStage({ steps, onGo }: { steps: StepStatus[]; onGo: (key: string) => void }) {
  const required = steps.filter((s) => !s.optional);
  const ready = required.every((s) => s.done);

  return (
    <div className="space-y-5">
      <Notice tone={ready ? "success" : "info"}>
        {ready
          ? "Transport is set up. Parents can follow their child's bus on the Bus Tracker, and you can watch every bus from Tracking."
          : `${required.filter((s) => !s.done).length} required step${required.filter((s) => !s.done).length === 1 ? "" : "s"} left before transport is ready.`}
      </Notice>

      <Block title="Checklist">
        <ul className="divide-y divide-slate-100">
          {steps.map((s) => (
            <li key={s.key} className="flex items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full", s.done ? "bg-brand-600 text-white" : "border-[1.5px] border-slate-300 bg-white")}>
                  {s.done && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink-900">
                    {s.label}
                    {s.optional && <span className="ml-2 text-xs font-normal text-slate-400">Optional</span>}
                  </p>
                  <p className="text-xs text-slate-500">{s.detail}</p>
                </div>
              </div>
              {!s.done && (
                <button type="button" onClick={() => onGo(s.key)} className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-brand-600 hover:text-brand-700">
                  Set up <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      </Block>

      <div className="flex justify-end">
        <Link href="/tracking" className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white transition hover:bg-brand-700">
          <Radar className="h-4 w-4" /> Open live tracking
        </Link>
      </div>
    </div>
  );
}
