"use client";

/**
 * The two tutor-card actions that were missing from the marketplace.
 *
 * Every piece of this already existed on the server and in the API client —
 * `tutorProfile()`, `tutorProfileReviews()`, `createBooking()`, and the
 * `tutor:book` permission on the student's own token — but nothing in the UI
 * reached any of it. A tutor card rendered name, bio, rate and rating with no
 * buttons and no links at all, so a student could read that a tutor existed and
 * then do nothing about it.
 */

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  BadgeCheck, CalendarClock, Clock, IndianRupee, Loader2, MapPin, Star, X,
} from "lucide-react";
import { ApiClientError, api, type TutorProfile } from "@skolar/api";
import { useModalA11y } from "@skolar/ui";
import { useStudents } from "@student/lib/student";

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const money = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? `₹${new Intl.NumberFormat("en-IN").format(n)}/hr` : "Rate on request";
};

function fmtWhen(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The soonest slot the picker will offer: tomorrow, 4pm, in the input's local format. */
function defaultSlot(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(16, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Shell({
  title, subtitle, onClose, children, footer, compact,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */
  compact?: boolean;
}) {
  const ref = useModalA11y<HTMLDivElement>(onClose);
  return (
    <div className={compact ? "fixed inset-0 z-50 flex items-center justify-center p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex"}>
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={compact ? "relative z-10 flex max-h-[88vh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-2xl" : "relative z-10 flex h-full w-full flex-col bg-white shadow-2xl"}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate font-bold text-ink-900">{title}</h2>
            {subtitle && <p className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-3 border-t border-slate-100 px-5 py-4">{footer}</div>}
      </div>
    </div>
  );
}

/** Full tutor profile plus the reviews other families have left. */
export function TutorProfileModal({
  tutor, onClose, onBook,
}: {
  tutor: TutorProfile;
  onClose: () => void;
  onBook: () => void;
}) {
  // The card already carries the summary; this refetches so anything the tutor
  // has changed since the list was cached shows here.
  const profileQ = useQuery({
    queryKey: ["tutor-profile", tutor.id],
    queryFn: () => api.tutorProfile(tutor.id),
    initialData: tutor,
  });
  const reviewsQ = useQuery({
    queryKey: ["tutor-reviews", tutor.id],
    queryFn: () => api.tutorProfileReviews(tutor.id),
    retry: false,
  });
  const t = profileQ.data ?? tutor;
  const reviews = reviewsQ.data?.items ?? [];

  return (
    <Shell
      title={t.display_name}
      subtitle={t.headline ?? undefined}
      onClose={onClose}
      footer={
        <>
          <button
            onClick={onClose}
            className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            Close
          </button>
          <button
            onClick={onBook}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"
          >
            <CalendarClock className="h-4 w-4" /> Book Session
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-brand-100 text-lg font-bold text-brand-600">
          {t.display_name.slice(0, 2).toUpperCase()}
        </span>
        <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1"><IndianRupee className="h-3.5 w-3.5" /> {money(t.hourly_rate)}</span>
          {t.experience_years > 0 && <span>{t.experience_years} yrs experience</span>}
          {t.city && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {t.city}</span>}
          <span className="capitalize">{t.mode.replace(/_/g, " ")}</span>
          {Number(t.rating_count) > 0 ? (
            <span className="inline-flex items-center gap-1 font-semibold text-amber-600">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
              {Number(t.rating_avg).toFixed(1)} ({t.rating_count})
            </span>
          ) : (
            <span className="text-slate-400">Not rated yet</span>
          )}
        </dl>
      </div>

      {t.bio && <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-slate-600">{t.bio}</p>}

      {(t.subjects?.length ?? 0) > 0 && (
        <div className="mt-4">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Subjects</p>
          <div className="flex flex-wrap gap-1.5">
            {t.subjects.map((s) => (
              <span key={s} className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">{s}</span>
            ))}
          </div>
        </div>
      )}

      <div className="mt-5 border-t border-slate-100 pt-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
          Reviews {reviews.length > 0 && `(${reviews.length})`}
        </p>
        {reviewsQ.isLoading ? (
          <p className="flex items-center gap-2 py-4 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : reviewsQ.isError ? (
          <p className="py-4 text-sm text-slate-500">Couldn&apos;t load reviews just now.</p>
        ) : reviews.length === 0 ? (
          <p className="py-4 text-sm text-slate-500">No reviews yet. Be the first to book and rate this tutor.</p>
        ) : (
          <ul className="space-y-3">
            {reviews.map((r) => (
              <li key={r.id} className="rounded-xl border border-slate-100 p-3">
                <div className="flex items-center gap-1.5">
                  {Array.from({ length: 5 }, (_, i) => (
                    <Star
                      key={i}
                      className={`h-3.5 w-3.5 ${i < r.rating ? "fill-amber-400 text-amber-400" : "text-slate-200"}`}
                    />
                  ))}
                  <span className="ml-auto text-[11px] text-slate-400">
                    {new Date(r.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                  </span>
                </div>
                {r.comment && <p className="mt-1.5 text-sm text-slate-600">{r.comment}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Shell>
  );
}

/** Request a session with a tutor. */
export function BookTutorModal({ tutor, onClose }: { tutor: TutorProfile; onClose: () => void }) {
  const { selected } = useStudents();
  const [subject, setSubject] = useState(tutor.subjects?.[0] ?? "");
  const [when, setWhen] = useState(defaultSlot());
  const [duration, setDuration] = useState(60);
  const [mode, setMode] = useState(tutor.mode === "hybrid" ? "online" : tutor.mode);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");

  const book = useMutation({
    mutationFn: () =>
      api.createBooking({
        tutor_profile_id: tutor.id,
        subject: subject.trim(),
        // datetime-local has no zone; the browser reads it as local time, which
        // is what the student meant. toISOString hands the server UTC.
        scheduled_at: new Date(when).toISOString(),
        duration_mins: duration,
        mode,
        student_id: selected?.id,
        notes: notes.trim() || undefined,
      }),
    onError: (e) => setError(errMsg(e)),
  });

  const inPast = !!when && new Date(when).getTime() <= Date.now();
  const canSubmit = subject.trim().length > 0 && !!when && !inPast && !book.isPending;

  if (book.isSuccess) {
    const b = book.data;
    return (
      <Shell
        compact
        title="Request sent"
        subtitle={tutor.display_name}
        onClose={onClose}
        footer={
          <button
            onClick={onClose}
            className="h-10 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"
          >
            Done
          </button>
        }
      >
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-emerald-600">
            <BadgeCheck className="h-7 w-7" />
          </span>
          <p className="font-semibold text-ink-900">Your request is with {tutor.display_name}.</p>
          <p className="max-w-sm text-sm text-slate-500">
            {b.subject} · {fmtWhen(b.scheduled_at)} · {b.duration_mins} min
          </p>
          <p className="max-w-sm text-xs text-slate-400">
            It stays &ldquo;requested&rdquo; until the tutor accepts. You&apos;ll be notified either way.
          </p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell
      title="Book a session"
      subtitle={`${tutor.display_name} · ${money(tutor.hourly_rate)}`}
      onClose={onClose}
      footer={
        <>
          <button
            onClick={onClose}
            className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            onClick={() => { setError(""); book.mutate(); }}
            disabled={!canSubmit}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
          >
            {book.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
            {book.isPending ? "Sending…" : "Request session"}
          </button>
        </>
      }
    >
      <div className="space-y-3.5">
        <div>
          <label htmlFor="tutor-subject" className="mb-1.5 block text-xs font-semibold text-slate-700">Subject</label>
          {(tutor.subjects?.length ?? 0) > 0 ? (
            <select id="tutor-subject" value={subject} onChange={(e) => setSubject(e.target.value)} className={inp}>
              {tutor.subjects.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          ) : (
            <input
              id="tutor-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Mathematics"
              className={inp}
            />
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="tutor-when" className="mb-1.5 block text-xs font-semibold text-slate-700">Date &amp; time</label>
            <input
              id="tutor-when"
              type="datetime-local"
              value={when}
              onChange={(e) => setWhen(e.target.value)}
              className={inp}
            />
          </div>
          <div>
            <label htmlFor="tutor-duration" className="mb-1.5 block text-xs font-semibold text-slate-700">Duration</label>
            <select
              id="tutor-duration"
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              className={inp}
            >
              {[30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="tutor-mode" className="mb-1.5 block text-xs font-semibold text-slate-700">Mode</label>
          <select id="tutor-mode" value={mode} onChange={(e) => setMode(e.target.value)} className={inp}>
            <option value="online">Online</option>
            <option value="in_person">In person</option>
          </select>
          {tutor.mode !== "hybrid" && tutor.mode !== mode && (
            <p className="mt-1 text-xs text-amber-600">
              This tutor lists {tutor.mode.replace(/_/g, " ")} sessions — they may decline another mode.
            </p>
          )}
        </div>

        <div>
          <label htmlFor="tutor-notes" className="mb-1.5 block text-xs font-semibold text-slate-700">
            Notes <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <textarea
            id="tutor-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            placeholder="What would you like help with?"
            className={`${inp} resize-none`}
          />
        </div>

        {inPast && (
          <p className="flex items-center gap-1.5 text-xs text-amber-600">
            <Clock className="h-3.5 w-3.5" /> Pick a time in the future.
          </p>
        )}
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      </div>
    </Shell>
  );
}
