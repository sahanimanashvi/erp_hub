"use client";

import type { ReactNode } from "react";
import { cn } from "../lib/cn";

/**
 * Shared bus-tracking pieces: the status pill and the stop-line.
 *
 * There is deliberately no map. A map needs tiles from a third party and a key
 * to fetch them, and the useful question — "has it passed my stop yet?" — is
 * answered better by the route's own stop order than by a pin on a street. The
 * coordinates are still shown, so a real map can be dropped in later without
 * changing what any of this means.
 */

export type BusStatus = "moving" | "idle" | "offline" | "no_signal";

const STATUS: Record<BusStatus, { label: string; cls: string; dot: string }> = {
  moving: { label: "On the move", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200", dot: "bg-emerald-500" },
  idle: { label: "Stopped", cls: "bg-amber-50 text-amber-700 ring-amber-200", dot: "bg-amber-500" },
  offline: { label: "No recent signal", cls: "bg-rose-50 text-rose-700 ring-rose-200", dot: "bg-rose-500" },
  no_signal: { label: "Not reporting", cls: "bg-slate-100 text-ink-700 ring-slate-200", dot: "bg-slate-400" },
};

export function BusStatusPill({ status, minutes }: { status: BusStatus; minutes?: number | null }) {
  const s = STATUS[status] ?? STATUS.no_signal;
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1", s.cls)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", s.dot, status === "moving" && "animate-pulse")} />
      {s.label}
      {minutes != null && status !== "no_signal" && (
        <span className="font-normal opacity-70">· {minutes === 0 ? "just now" : `${minutes}m ago`}</span>
      )}
    </span>
  );
}

/**
 * The route drawn as its stops, with the bus on it and — when this is somebody's
 * own bus — their stop marked. Progress is only drawn when the vehicle actually
 * reported a stop; otherwise the line renders plain rather than guessing.
 */
export function StopLine({
  stops,
  currentStop,
  mineIndex,
  className,
}: {
  stops: Array<{ name?: string; time?: string | null; drop_time?: string | null }>;
  currentStop?: string | null;
  mineIndex?: number | null;
  className?: string;
}) {
  const names = stops.map((s) => s?.name ?? "").filter(Boolean);
  if (names.length === 0) {
    return <p className={cn("text-sm text-slate-400", className)}>No stops listed for this route yet.</p>;
  }
  const at = currentStop ? names.indexOf(currentStop) : -1;
  return (
    <ol className={cn("relative space-y-3 pl-6", className)}>
      <span aria-hidden className="absolute bottom-2 left-[7px] top-2 w-0.5 rounded bg-slate-200" />
      {names.map((name, i) => {
        const passed = at >= 0 && i <= at;
        const isBus = at >= 0 && i === at;
        const isMine = mineIndex != null && i === mineIndex;
        return (
          <li key={`${name}-${i}`} className="relative">
            <span
              aria-hidden
              className={cn(
                "absolute -left-6 top-1 grid h-4 w-4 place-items-center rounded-full ring-2 ring-white",
                isBus ? "bg-brand-600" : passed ? "bg-emerald-500" : "bg-slate-300",
              )}
            >
              {isBus && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
            </span>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className={cn("text-sm", isMine ? "font-bold text-brand-700" : passed ? "text-slate-500" : "font-medium text-ink-800")}>
                {name}
              </span>
              {stops[i]?.time && <span className="text-xs text-slate-400">{stops[i]!.time}</span>}
              {/* The way home: when the bus drops children here (Principal BUG-353). */}
              {stops[i]?.drop_time && <span className="text-xs text-slate-400">drop-off {stops[i]!.drop_time}</span>}
              {isBus && <span className="text-xs font-semibold text-brand-600">🚌 bus here</span>}
              {isMine && <span className="text-xs font-semibold text-brand-600">your stop</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** "12.9716, 77.5946" — shown plainly so the number behind the picture is visible. */
export function Coords({ lat, lng, children }: { lat: number; lng: number; children?: ReactNode }) {
  return (
    <span className="font-mono text-xs text-slate-500">
      {lat.toFixed(5)}, {lng.toFixed(5)}
      {children}
    </span>
  );
}
