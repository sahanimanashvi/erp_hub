"use client";

import { useMemo } from "react";
import Link from "@parent/link";
import { useQueries } from "@tanstack/react-query";
import { useRouter } from "@parent/navigation";
import { api } from "@skolar/api";
import {
  ClipboardList,
  GraduationCap,
  IndianRupee,
  Loader2,
  MessageSquare,
  UserRound,
  UsersRound,
} from "lucide-react";
import { Chip, Panel, PanelHead, ProfileTile, StatTile, StatusPill } from "@/components/ProfileBlocks";
import { useChildren } from "@parent/lib/children";
import { isAhead, type ExamLike } from "@parent/lib/exams";

/**
 * The parent's overview of their children.
 *
 * Every figure on this page used to be a constant — two invented pupils, "92%"
 * attendance, three pending assignments, a ₹2,000 fee, and an activity feed of
 * events that never happened. It now reads each child's real attendance,
 * homework, exams and fees. A child with nothing recorded shows a dash rather
 * than a number, because "no data yet" and "zero" are different facts.
 */
const inr = (n: number) =>
  `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(n))}`;

/** A day the child was in school. A late arrival still counts as attended — the
 *  Dashboard and the Attendance page have always scored it that way. */
const ATTENDED = new Set(["present", "late"]);

/** Work still to hand in: to do or overdue, as the Dashboard and Assignments count it. */
const PENDING = new Set(["active", "overdue"]);

type ChildExam = ExamLike;

export default function MyChildrenPage() {
  const { children, isLoading, setActiveChildId } = useChildren();
  const router = useRouter();
  /** Show this child across the portal, then open the page (BUG-010, BUG-011). */
  const openFor = (childId: string, href: string) => {
    setActiveChildId(childId);
    router.push(href);
  };

  // One batch of reads per child, in parallel — the same endpoints the child's
  // own pages use, so these numbers can never disagree with them.
  const results = useQueries({
    queries: children.flatMap((c) => [
      { queryKey: ["child-att", c.id], queryFn: () => api.childAttendance(c.id), enabled: !!c.id },
      { queryKey: ["child-hw", c.id], queryFn: () => api.childHomework(c.id), enabled: !!c.id },
      { queryKey: ["child-exams", c.id], queryFn: () => api.childExams(c.id), enabled: !!c.id },
      { queryKey: ["child-fees", c.id], queryFn: () => api.childFees(c.id), enabled: !!c.id },
    ]),
  });

  const perChild = useMemo(
    () =>
      children.map((c, i) => {
        const [att, hw, ex, fee] = results.slice(i * 4, i * 4 + 4);

        // ATTENDANCE — the Dashboard and the Attendance page both count a late
        // arrival as a day attended. This counted only "present", so the same
        // child was 96% here and 100% there.
        const rows = (att?.data ?? []) as Array<{ status?: string }>;
        const attended = rows.filter((r) => ATTENDED.has((r.status ?? "").toLowerCase())).length;
        const pct = rows.length ? Math.round((attended / rows.length) * 100) : null;

        // PENDING WORK — the endpoint returns `status` ("active" | "overdue" |
        // "completed") and `submitted_at`; there is no `submitted` field, so
        // the old filter matched every row and this tile counted all homework
        // ever set. Same rule as the Dashboard's "Pending Work" KPI.
        const homework = (hw?.data ?? []) as Array<{ status?: string; submitted_at?: string | null }>;
        const pending = homework.filter((h) => PENDING.has((h.status ?? "").toLowerCase())).length;

        // EXAMS — under way or still ahead, by the one rule the Dashboard and
        // the Exams page use, and labelled so (BUG-009).
        const exams = ((ex?.data ?? []) as ChildExam[]).filter((e) => isAhead(e)).length;

        const fees = fee?.data as { outstanding?: number } | undefined;
        return {
          child: c,
          loading: [att, hw, ex, fee].some((q) => q?.isLoading),
          attendance: pct,
          pending: homework.length ? pending : null,
          exams,
          outstanding: fees?.outstanding ?? null,
        };
      }),
    [children, results],
  );

  const totals = useMemo(() => {
    const due = perChild.reduce((s, c) => s + (c.outstanding ?? 0), 0);
    return {
      children: children.length,
      pending: perChild.reduce((s, c) => s + (c.pending ?? 0), 0),
      exams: perChild.reduce((s, c) => s + (c.exams ?? 0), 0),
      due,
    };
  }, [perChild, children]);

  const kpis = [
    { label: "Children", value: String(totals.children), icon: <UsersRound className="h-5 w-5" />, tint: "bg-gradient-to-br from-brand-500 to-brand-700", href: null },
    { label: "Pending Work", value: String(totals.pending), icon: <ClipboardList className="h-5 w-5" />, tint: "bg-gradient-to-br from-amber-400 to-amber-500", href: "/assignments" },
    { label: "Current & upcoming exams", value: String(totals.exams), icon: <GraduationCap className="h-5 w-5" />, tint: "bg-gradient-to-br from-sky-500 to-sky-600", href: "/exams" },
    { label: "Outstanding Fees", value: inr(totals.due), icon: <IndianRupee className="h-5 w-5" />, tint: "bg-gradient-to-br from-rose-400 to-rose-500", href: "/fees" },
  ];

  if (isLoading) {
    return <Panel><p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Panel>;
  }

  const header = (
    <Panel className="flex flex-wrap items-center gap-4 px-5 py-4">
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-brand-600"><UsersRound className="h-6 w-6" /></span>
      <div className="min-w-[12rem] flex-1">
        <h1 className="font-sans text-xl font-semibold text-ink-900">My Children</h1>
        <p className="text-sm text-slate-500">
          {children.length === 0 ? "Everyone linked to your account." : "Attendance, work and fees for everyone linked to your account."}
        </p>
      </div>
    </Panel>
  );

  if (children.length === 0) {
    return (
      <div className="space-y-5">
        {header}
        <Panel><p className="p-5 text-center text-sm text-slate-500">No child is linked to your account yet. Ask the school office to link them.</p></Panel>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {header}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Each figure opens its page, as on the Dashboard (BUG-012). */}
        {kpis.map((k) => {
          const tile = <StatTile label={k.label} value={k.value} icon={k.icon} tint={k.tint} />;
          return k.href ? (
            <Link key={k.label} href={k.href} className="block rounded-xl transition hover:-translate-y-0.5">{tile}</Link>
          ) : (
            <div key={k.label}>{tile}</div>
          );
        })}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {perChild.map(({ child, loading, attendance, pending, exams, outstanding }) => {
          const name = `${child.first_name} ${child.last_name ?? ""}`.trim();
          const p = (child.profile ?? {}) as Record<string, unknown>;
          const photoUrl = (typeof p.photoUrl === "string" && p.photoUrl) || (typeof p.photo === "string" && p.photo) || null;
          const status = child.status || "active";
          return (
            <Panel key={child.id}>
              {/* Identity: opens this child's dashboard */}
              <button
                type="button"
                onClick={() => openFor(child.id, "/dashboard")}
                title="Open this child's dashboard"
                className="flex w-full flex-wrap items-center gap-4 rounded-t-xl px-5 py-5 text-left transition hover:bg-brand-50/50"
              >
                <ProfileTile name={name} photoUrl={photoUrl} />
                <div className="min-w-[10rem] flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="truncate font-sans text-lg font-bold text-ink-900">{name}</h2>
                    <StatusPill label={status.charAt(0).toUpperCase() + status.slice(1)} on={status === "active"} />
                  </div>
                  {/* Which class the child is in: the card had the admission and
                      roll numbers but never the class (STU-155). */}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Chip>{child.class_label ?? "No class assigned yet"}</Chip>
                    {child.roll_no && <Chip>Roll {child.roll_no}</Chip>}
                    {child.admission_no && <Chip>Adm {child.admission_no}</Chip>}
                  </div>
                </div>
              </button>

              {/* Who looks after the class, and a way to reach them (BUG-013). */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 text-sm">
                <span className="flex min-w-0 items-center gap-2 text-slate-600">
                  <UserRound className="h-4 w-4 shrink-0 text-slate-400" />
                  <span className="truncate">Class teacher: <span className="font-semibold text-ink-800">{child.class_teacher ?? "Not assigned yet"}</span></span>
                </span>
                {child.class_teacher_user_id && (
                  <button type="button" onClick={() => openFor(child.id, `/messages?to=${encodeURIComponent(child.class_teacher_user_id!)}`)} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700">
                    <MessageSquare className="h-3.5 w-3.5" /> Message
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-slate-200 p-5 sm:grid-cols-4">
                {[
                  { k: "Attendance", v: attendance == null ? "—" : `${attendance}%`, href: "/attendance" },
                  { k: "Pending", v: pending == null ? "—" : String(pending), href: "/assignments" },
                  { k: "Exams ahead", v: String(exams), href: "/exams" },
                  { k: "Fees Due", v: outstanding == null ? "—" : inr(outstanding), href: "/fees" },
                ].map((s) => (
                  <button key={s.k} type="button" onClick={() => openFor(child.id, s.href)} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-left transition hover:border-brand-200 hover:bg-brand-50">
                    <span className="block text-xs text-slate-500">{s.k}</span>
                    <span className="mt-0.5 block truncate text-base font-bold text-ink-900">
                      {loading ? <span className="inline-block h-4 w-10 animate-pulse rounded bg-slate-200" /> : s.v}
                    </span>
                  </button>
                ))}
              </div>
            </Panel>
          );
        })}
      </div>

      {/* No Quick Actions card: Attendance, Grades, Fees and Messages are all in the sidebar. */}
    </div>
  );
}
