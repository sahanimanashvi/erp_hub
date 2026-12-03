"use client";

/**
 * School Setup — full screen, stage by stage along a chevron path, from the
 * profile to going live. Every stage is a form on this page that takes all of
 * its details at once.
 *
 * Staff and students are not stages: they are added on the Staff and Students
 * pages, where they are managed from then on. They still count towards being
 * ready to go live, and the Go live checklist links to those pages.
 *
 * The path's states are counts from the school's data
 * (GET /api/erp/setup/completeness), the same numbers Setup → Checklist reads.
 */

import { useEffect, useMemo, useState, type ComponentType } from "react";
import dynamic from "next/dynamic";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2, LogOut } from "lucide-react";
import { api, type SetupCheck } from "@skolar/api";
import { cn } from "@skolar/ui";
import { useSchools } from "@principal/lib/schools";
import { NavMenuButtons, useNavControls } from "@principal/components/shell/NavMenuButtons";
import { StageFooter, StageNav } from "@principal/components/school-setup/kit";
import { ProfileStage } from "@principal/components/school-setup/ProfileStage";
import { SessionStage } from "@principal/components/school-setup/SessionStage";
import { ClassesStage } from "@principal/components/school-setup/ClassesStage";
import { SubjectsStage } from "@principal/components/school-setup/SubjectsStage";
import { AssignStage } from "@principal/components/school-setup/AssignStage";
import { FeesStage } from "@principal/components/school-setup/FeesStage";
import { GradingStage } from "@principal/components/school-setup/GradingStage";
import { GoLiveStage } from "@principal/components/school-setup/GoLiveStage";

// The timetable builder is the Time Table screen itself, shown in place.
const TimetableBuilder: ComponentType = dynamic(() => import("@/app/(principal)/app/(app)/timetable/page"), {
  loading: () => <div className="flex items-center gap-2 py-6 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading the timetable…</div>,
});

type StageKey = "profile" | "session" | "classes" | "subjects" | "assign" | "fees" | "grading" | "timetable" | "golive";

/** Each stage, and the completeness checks that measure it. */
const STAGES: { key: StageKey; label: string; checks: string[]; optional?: boolean }[] = [
  { key: "profile", label: "Profile", checks: ["profile", "branding"] },
  { key: "session", label: "Session", checks: ["session"] },
  { key: "classes", label: "Classes", checks: ["classes", "sections"] },
  { key: "subjects", label: "Subjects", checks: ["subjects"] },
  { key: "assign", label: "Assign", checks: ["class_teachers", "teaching"] },
  { key: "fees", label: "Fees", checks: ["fee_components", "fee_structures", "invoices"] },
  { key: "grading", label: "Grading", checks: ["grading"] },
  { key: "timetable", label: "Timetable", checks: ["timetable"], optional: true },
  { key: "golive", label: "Go live", checks: [] },
];

/** Checks met on a page of their own rather than in a stage. */
const ELSEWHERE: Record<string, { label: string; href: string }> = {
  staff: { label: "Staff", href: "/staff" },
  students: { label: "Students", href: "/students" },
  enrollments: { label: "Students", href: "/students" },
};

type PathState = "done" | "current" | "upcoming" | "attention";

export default function SchoolSetupPage() {
  const q = useQuery({ queryKey: ["setup-completeness"], queryFn: () => api.setupCompleteness() });
  const { active } = useSchools();
  const navControls = useNavControls();
  const data = q.data;

  const checks = useMemo(() => {
    const m = new Map<string, SetupCheck>();
    data?.areas.forEach((a) => a.checks.forEach((c) => m.set(c.key, c)));
    return m;
  }, [data]);
  const measured = (i: number) => (STAGES[i]?.checks ?? []).map((k) => checks.get(k)).filter(Boolean) as SetupCheck[];
  const isDone = (i: number) => {
    if (STAGES[i]?.key === "golive") return !!data?.ready;
    const m = measured(i);
    if (!m.length) return false;
    const req = m.filter((c) => c.required);
    return (req.length ? req : m).every((c) => c.done);
  };
  const toFix = (i: number) => measured(i).filter((c) => c.required && !c.done && c.count > 0).length;

  // Open on the first stage with required work left, until the user picks one.
  const [picked, setPicked] = useState<number | null>(null);
  const firstOpen = useMemo(() => {
    const i = STAGES.findIndex((s) => s.checks.some((k) => {
      const c = checks.get(k);
      return c && c.required && !c.done;
    }));
    return i === -1 ? STAGES.length - 1 : i;
  }, [checks]);
  const current = picked ?? firstOpen;
  const stage = STAGES[current]!;
  const go = (i: number) => setPicked(Math.max(0, Math.min(STAGES.length - 1, i)));
  const goKey = (key: StageKey) => go(STAGES.findIndex((s) => s.key === key));

  useEffect(() => {
    if (picked !== null) window.scrollTo({ top: 0, behavior: "smooth" });
  }, [picked]);

  const attentionIdx = STAGES.findIndex((_, i) => i !== current && !isDone(i) && toFix(i) > 0);
  const stateOf = (i: number): PathState =>
    i === current ? "current" : i === attentionIdx ? "attention" : isDone(i) ? "done" : "upcoming";
  const captionOf = (i: number) => {
    const st = stateOf(i);
    const s = STAGES[i]!;
    if (st === "current") return isDone(i) ? "Done" : "In progress";
    if (st === "done") return "Done";
    if (st === "attention") return `${toFix(i)} to fix`;
    if (s.key === "golive") return "Review";
    return s.optional ? "Optional" : "To do";
  };

  const nav = {
    back: current > 0 ? { label: STAGES[current - 1]!.label, go: () => go(current - 1) } : undefined,
    next: current < STAGES.length - 1 ? { label: STAGES[current + 1]!.label, go: () => go(current + 1) } : undefined,
  };

  return (
    <div className="flex min-h-screen flex-col">
      {/* Top bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="flex h-16 items-center justify-between gap-4 px-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            {navControls && <NavMenuButtons {...navControls} />}
            <img src="/skolarbot-mark-portal.png" alt="Skolar Bot" className="h-8 w-8 shrink-0 object-contain" />
            <span className="text-base font-bold text-ink-900">School setup</span>
            <span className="hidden h-5 w-px bg-slate-200 sm:block" aria-hidden />
            <span className="hidden truncate text-sm font-medium text-slate-500 sm:block">{active.name}</span>
          </div>
          <div className="flex items-center gap-4">
            {data && (
              <div className="hidden items-center gap-3 md:flex">
                <div className="h-2 w-40 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${data.percent}%` }} />
                </div>
                <span className="text-[13px] text-slate-500"><b className="text-ink-900">{data.required_done}</b> of {data.required_total} required</span>
              </div>
            )}
            <Link href="/dashboard" className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-ink-900 transition hover:bg-slate-50">
              <LogOut className="h-4 w-4" /> Exit setup
            </Link>
          </div>
        </div>
        {/* Path bar */}
        <nav aria-label="Setup stages" className="overflow-x-auto border-t border-slate-100 px-4 py-3 sm:px-8">
          <ol className="flex min-w-[920px] overflow-hidden rounded-lg">
            {STAGES.map((s, i) => (
              <PathStep
                key={s.key}
                number={i + 1}
                label={s.label}
                caption={data ? captionOf(i) : ""}
                state={stateOf(i)}
                position={i === 0 ? "first" : i === STAGES.length - 1 ? "last" : "middle"}
                onClick={() => go(i)}
              />
            ))}
          </ol>
        </nav>
      </header>

      <main className="flex-1 px-4 pb-24 pt-6 sm:px-8">
        {q.isLoading && <div className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Checking what is set up…</div>}
        {q.isError && <p className="text-sm text-red-600">Could not read the setup state. Reload the page to try again.</p>}

        {data && (
          <StageNav.Provider value={nav}>
            {/* Keyed by stage so each opens fresh. */}
            <div key={stage.key}>
              {stage.key === "profile" && <ProfileStage />}
              {stage.key === "session" && <SessionStage />}
              {stage.key === "classes" && <ClassesStage goToSession={() => goKey("session")} />}
              {stage.key === "subjects" && <SubjectsStage goTo={goKey} />}
              {stage.key === "assign" && <AssignStage goTo={goKey} />}
              {stage.key === "fees" && <FeesStage goTo={goKey} />}
              {stage.key === "grading" && <GradingStage />}
              {stage.key === "timetable" && (
                <>
                  <TimetableBuilder />
                  <StageFooter />
                </>
              )}
              {stage.key === "golive" && (
                <GoLiveStage
                  data={data}
                  whereIs={(key) => {
                    const i = STAGES.findIndex((s) => s.checks.includes(key));
                    if (i !== -1) return { index: i, label: STAGES[i]!.label };
                    return ELSEWHERE[key] ?? null;
                  }}
                  onGo={go}
                />
              )}
            </div>
          </StageNav.Provider>
        )}
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */

const CLIP: Record<"first" | "middle" | "last", string> = {
  first: "polygon(0 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 0 100%)",
  middle: "polygon(0 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 0 100%, 12px 50%)",
  last: "polygon(0 0, 100% 0, 100% 100%, 0 100%, 12px 50%)",
};

function PathStep({ number, label, caption, state, position, onClick }: {
  number: number;
  label: string;
  caption: string;
  state: PathState;
  position: "first" | "middle" | "last";
  onClick: () => void;
}) {
  const attention = state === "attention";
  return (
    // -ml-2 tucks each chevron's notch under the previous one's point, leaving
    // a 4px gap along the diagonal.
    <li className={cn("min-w-0 flex-1", position !== "first" && "-ml-2")}>
      <button
        type="button"
        onClick={onClick}
        aria-current={state === "current" ? "step" : undefined}
        style={{ clipPath: CLIP[position], ...(attention ? { backgroundColor: "#FEF1E9" } : {}) }}
        className={cn(
          "flex h-[52px] w-full items-center gap-2 text-left transition focus-visible:brightness-90",
          position === "first" ? "pl-3.5" : "pl-[22px]",
          position === "last" ? "pr-3" : "pr-[18px]",
          state === "current" && "bg-brand-600",
          state === "done" && "bg-brand-50 hover:bg-brand-100",
          state === "upcoming" && "bg-[#EEF2F7] hover:bg-slate-200",
          attention && "hover:brightness-95",
        )}
      >
        <span
          className={cn(
            "grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full text-[11px] font-semibold",
            state === "current" && "bg-white text-brand-600",
            state === "done" && "bg-brand-600 text-white",
            state === "upcoming" && "border-[1.5px] border-slate-300 bg-white text-slate-500",
            attention && "text-white",
          )}
          style={attention ? { backgroundColor: "#F26522" } : undefined}
        >
          {state === "done" ? <Check className="h-3 w-3" strokeWidth={3} /> : number}
        </span>
        <span className="min-w-0">
          <span className={cn("block truncate text-[13px] font-semibold leading-4", state === "current" ? "text-white" : state === "upcoming" ? "text-slate-600" : "text-ink-900")}>
            {label}
          </span>
          <span
            className={cn(
              "block truncate text-[11px] font-medium leading-4",
              state === "current" && "text-white/80",
              state === "done" && "text-brand-600",
              state === "upcoming" && "text-slate-500",
            )}
            style={attention ? { color: "#C24A10" } : undefined}
          >
            {caption}
          </span>
        </span>
      </button>
    </li>
  );
}
