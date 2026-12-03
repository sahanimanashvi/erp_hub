"use client";

/**
 * The chevron path across the top of Transport setup. Drawn exactly as School
 * Setup's (app/(setup)/school-setup/page.tsx), so the two read as one product.
 */

import { Check } from "lucide-react";
import { cn } from "@skolar/ui";

export type PathState = "done" | "current" | "upcoming";

const CLIP: Record<"first" | "middle" | "last", string> = {
  first: "polygon(0 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 0 100%)",
  middle: "polygon(0 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 0 100%, 12px 50%)",
  last: "polygon(0 0, 100% 0, 100% 100%, 0 100%, 12px 50%)",
};

export function PathBar({ steps, onPick }: {
  steps: { key: string; label: string; caption: string; state: PathState }[];
  onPick: (i: number) => void;
}) {
  return (
    <ol className="flex min-w-[880px] overflow-hidden rounded-lg">
      {steps.map((s, i) => {
        const position = i === 0 ? "first" : i === steps.length - 1 ? "last" : "middle";
        return (
          <li key={s.key} className={cn("min-w-0 flex-1", position !== "first" && "-ml-2")}>
            <button
              type="button"
              onClick={() => onPick(i)}
              aria-current={s.state === "current" ? "step" : undefined}
              style={{ clipPath: CLIP[position] }}
              className={cn(
                "flex h-[52px] w-full items-center gap-2 text-left transition focus-visible:brightness-90",
                position === "first" ? "pl-3.5" : "pl-[22px]",
                position === "last" ? "pr-3" : "pr-[18px]",
                s.state === "current" && "bg-brand-600",
                s.state === "done" && "bg-brand-50 hover:bg-brand-100",
                s.state === "upcoming" && "bg-[#EEF2F7] hover:bg-slate-200",
              )}
            >
              <span
                className={cn(
                  "grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full text-[11px] font-semibold",
                  s.state === "current" && "bg-white text-brand-600",
                  s.state === "done" && "bg-brand-600 text-white",
                  s.state === "upcoming" && "border-[1.5px] border-slate-300 bg-white text-slate-500",
                )}
              >
                {s.state === "done" ? <Check className="h-3 w-3" strokeWidth={3} /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={cn("block truncate text-[13px] font-semibold leading-4", s.state === "current" ? "text-white" : s.state === "upcoming" ? "text-slate-600" : "text-ink-900")}>
                  {s.label}
                </span>
                <span
                  className={cn(
                    "block truncate text-[11px] font-medium leading-4",
                    s.state === "current" && "text-white/80",
                    s.state === "done" && "text-brand-600",
                    s.state === "upcoming" && "text-slate-500",
                  )}
                >
                  {s.caption}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
