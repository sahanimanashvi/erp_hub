"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type TutorProfile } from "@skolar/api";
import { BadgeCheck, CalendarClock, GraduationCap, IndianRupee, Loader2, MapPin, Search, Star, UserRound, Users } from "lucide-react";
import { Card, PageHeader } from "@student/components/ui";
import { BookTutorModal, TutorProfileModal } from "@student/components/TutorModals";

/**
 * The tutor marketplace, as it actually is.
 *
 * This page used to list four invented tutors — Priya Sharma, Rohan Verma and
 * friends, with made-up ratings, rates and availability — so a student could
 * "find" a tutor who did not exist. It now reads /api/tutoring/profiles. When
 * no tutor has registered, it says so rather than filling the gap.
 */
const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const MODES = [
  { key: "", label: "All modes" },
  { key: "online", label: "Online" },
  { key: "in_person", label: "In person" },
  { key: "hybrid", label: "Hybrid" },
];

const money = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? `₹${new Intl.NumberFormat("en-IN").format(n)}/hr` : "Rate on request";
};

export default function FindTutorPage() {
  const [q, setQ] = useState("");
  const [mode, setMode] = useState("");
  // The card actions the page shipped without. Both endpoints and the student's
  // own `tutor:book` permission were already in place — nothing in the UI
  // reached them, so a tutor card had no buttons or links on it at all.
  const [viewing, setViewing] = useState<TutorProfile | null>(null);
  const [booking, setBooking] = useState<TutorProfile | null>(null);

  const listQ = useQuery({
    queryKey: ["tutor-browse", mode],
    queryFn: () => api.tutorBrowse(mode ? { mode } : undefined),
  });

  const tutors: TutorProfile[] = useMemo(() => {
    const rows = listQ.data?.items ?? [];
    const needle = q.trim().toLowerCase();
    return rows.filter(
      (t) =>
        !needle ||
        [t.display_name, t.headline ?? "", t.city ?? "", ...(t.subjects ?? [])].some((x) =>
          x.toLowerCase().includes(needle),
        ),
    );
  }, [listQ.data, q]);

  const stats = useMemo(() => {
    const rows = listQ.data?.items ?? [];
    const rated = rows.filter((t) => Number(t.rating_count) > 0);
    const avg = rated.length
      ? rated.reduce((s, t) => s + Number(t.rating_avg || 0), 0) / rated.length
      : null;
    const subjects = new Set(rows.flatMap((t) => t.subjects ?? []));
    return { total: rows.length, subjects: subjects.size, avg };
  }, [listQ.data]);

  return (
    <>
      <PageHeader title="Find a Tutor" subtitle="Tutors registered on the platform, with their subjects and rates." />

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Tutors available", value: String(stats.total), icon: <Users className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600" },
          { label: "Subjects covered", value: String(stats.subjects), icon: <GraduationCap className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600" },
          { label: "Average rating", value: stats.avg == null ? "—" : stats.avg.toFixed(1), icon: <Star className="h-6 w-6" />, tile: "bg-amber-50 text-amber-600" },
        ].map((k) => (
          <Card key={k.label} className="flex items-center gap-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${k.tile}`}>{k.icon}</span>
            <div>
              <p className="text-2xl font-bold text-ink-900">{listQ.isLoading ? "—" : k.value}</p>
              <p className="text-sm text-slate-500">{k.label}</p>
            </div>
          </Card>
        ))}
      </div>

      <Card className="mt-6">
        <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, subject or city…" className={`${inp} pl-9`} />
          </div>
          <select value={mode} onChange={(e) => setMode(e.target.value)} className={inp}>
            {MODES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </div>
      </Card>

      {listQ.isLoading ? (
        <Card className="mt-6"><p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading tutors…</p></Card>
      ) : listQ.isError ? (
        <Card className="mt-6"><p className="py-10 text-center text-sm text-slate-500">Couldn&apos;t load tutors just now.</p></Card>
      ) : tutors.length === 0 ? (
        <Card className="mt-6">
          <p className="py-12 text-center text-sm text-slate-500">
            {q || mode
              ? "No tutor matches that search."
              : "No tutor has registered on the platform yet. They appear here as soon as one does."}
          </p>
        </Card>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tutors.map((t) => (
            <Card key={t.id} className="flex flex-col">
              <div className="flex items-start gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-brand-100 text-base font-bold text-brand-600">
                  {t.display_name.slice(0, 2).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 truncate font-bold text-ink-900">
                    {t.display_name}
                    {Number(t.rating_count) > 0 && <BadgeCheck className="h-4 w-4 shrink-0 text-brand-500" />}
                  </p>
                  {t.headline && <p className="truncate text-xs text-slate-500">{t.headline}</p>}
                </div>
              </div>

              {t.bio && <p className="mt-3 line-clamp-2 text-sm text-slate-600">{t.bio}</p>}

              {(t.subjects?.length ?? 0) > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {t.subjects.slice(0, 4).map((s) => (
                    <span key={s} className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">{s}</span>
                  ))}
                </div>
              )}

              <dl className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1"><IndianRupee className="h-3.5 w-3.5" /> {money(t.hourly_rate)}</span>
                {t.experience_years > 0 && <span>{t.experience_years} yrs experience</span>}
                {t.city && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {t.city}</span>}
                {Number(t.rating_count) > 0 ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-600">
                    <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                    {Number(t.rating_avg).toFixed(1)} ({t.rating_count})
                  </span>
                ) : (
                  <span className="text-slate-400">Not rated yet</span>
                )}
              </dl>

              {/* mt-auto pins the actions to the card's foot, so a short bio and
                  a long one still line their buttons up across the grid. */}
              <div className="mt-auto flex gap-2 pt-4">
                <button
                  onClick={() => setViewing(t)}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700"
                >
                  <UserRound className="h-4 w-4" /> View Profile
                </button>
                <button
                  onClick={() => setBooking(t)}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-sm font-semibold text-white transition hover:brightness-95"
                >
                  <CalendarClock className="h-4 w-4" /> Book Session
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {viewing && (
        <TutorProfileModal
          tutor={viewing}
          onClose={() => setViewing(null)}
          onBook={() => { setBooking(viewing); setViewing(null); }}
        />
      )}
      {booking && <BookTutorModal tutor={booking} onClose={() => setBooking(null)} />}
    </>
  );
}
