"use client";

import { useState } from "react";
import { Loader2, MessageSquare, Star, UserRound, X } from "lucide-react";
import { useModalA11y } from "./lib/modal-a11y";

/**
 * My Teachers — a section's class teacher and who teaches each subject.
 *
 * Shared by the student portal (their own class) and the parent portal (the
 * selected child's). The data is passed in (GET /students/me/teachers or
 * /guardians/me/children/{id}/teachers); this package needs no API client.
 * "Message" opens the portal's Messages with that teacher, where the teacher
 * has a login to receive it; a subject nobody has been assigned to says so.
 *
 * "Rate" is the only place in either portal a parent or student can send
 * teacher feedback, which the principal reads under Teacher Feedback. It appears
 * when the host passes `submitFeedback` — this package stays API-free, as above,
 * so the portal supplies the call and the submitter's role. Rating needs no
 * login for the teacher (unlike Message): it is keyed on the staff id the
 * school's roster shows, so it is offered for every named teacher here.
 */

export interface MyTeachersData {
  class_label: string | null;
  class_teacher: { staff_id: string; name: string; user_id: string | null } | null;
  subjects: Array<{
    subject_id: string;
    subject: string;
    periods_per_week: number | null;
    teachers: Array<{ staff_id: string; name: string; role: string; user_id: string | null }>;
  }>;
}

const ROLE: Record<string, string> = { "co-teacher": "Co-teacher", lab: "Lab" };

/** What the feedback is about. The keys are the ones the backend accepts. */
export type TeacherFeedbackAbout = "general" | "teaching" | "communication" | "fairness" | "support";
const ABOUT: Array<{ value: TeacherFeedbackAbout; label: string }> = [
  { value: "general", label: "General" },
  { value: "teaching", label: "Teaching" },
  { value: "communication", label: "Communication" },
  { value: "fairness", label: "Fairness" },
  { value: "support", label: "Support" },
];

export interface TeacherFeedbackDraft {
  teacher_id: string;
  rating: number;
  category: TeacherFeedbackAbout;
  comment: string | null;
}

const RATING_WORD = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];

/**
 * The rating form. One teacher, one rating, an optional comment.
 *
 * Inline busy/error rather than a toast, like ChangePasswordModal: this runs in
 * two portals with different toast setups. The comment is capped at the 2000
 * characters the backend accepts, so a long one is trimmed here rather than
 * refused after the person has written it.
 */
function RateTeacherDialog({
  teacher,
  onClose,
  onSubmit,
  onDone,
}: {
  teacher: { staff_id: string; name: string };
  onClose: () => void;
  onSubmit: (draft: TeacherFeedbackDraft) => Promise<unknown>;
  onDone: (staffId: string) => void;
}) {
  const [rating, setRating] = useState(0);
  const [about, setAbout] = useState<TeacherFeedbackAbout>("general");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // Escape stays shut while the request is in flight — it cannot be recalled.
  const dialogRef = useModalA11y<HTMLDivElement>(onClose, { closeOnEscape: !busy });

  async function send() {
    setError(null);
    if (rating < 1) return setError("Choose a rating from 1 to 5 stars.");
    setBusy(true);
    try {
      await onSubmit({
        teacher_id: teacher.staff_id,
        rating,
        category: about,
        comment: comment.trim() ? comment.trim().slice(0, 2000) : null,
      });
      setSent(true);
      onDone(teacher.staff_id);
      setTimeout(onClose, 1400);
    } catch {
      setError("Couldn't send your feedback. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={busy ? undefined : onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Rate ${teacher.name}`}
        className="w-full max-w-md rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-ink-900">Rate {teacher.name}</h2>
            <p className="mt-0.5 text-xs text-slate-500">Only the school office sees this, never the teacher.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-50 hover:text-slate-600 disabled:opacity-40">
            <X className="h-4 w-4" />
          </button>
        </div>

        {sent ? (
          <p className="px-5 py-8 text-center text-sm font-medium text-emerald-700">
            Thank you — your feedback has gone to the school office.
          </p>
        ) : (
          <div className="space-y-4 px-5 py-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Your rating</p>
              <div className="mt-2 flex items-center gap-2" role="radiogroup" aria-label="Rating out of 5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={rating === n}
                    aria-label={`${n} star${n === 1 ? "" : "s"}`}
                    onClick={() => setRating(n)}
                    disabled={busy}
                    className="rounded-md p-0.5 outline-none focus:ring-2 focus:ring-brand-200 disabled:opacity-40"
                  >
                    <Star className={n <= rating ? "h-7 w-7 fill-amber-400 text-amber-400" : "h-7 w-7 text-slate-300"} />
                  </button>
                ))}
                <span className="ml-1 text-sm text-slate-500">{rating ? RATING_WORD[rating] : "Not rated"}</span>
              </div>
            </div>

            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">What is this about?</span>
              <select
                value={about}
                onChange={(e) => setAbout(e.target.value as TeacherFeedbackAbout)}
                disabled={busy}
                className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
              >
                {ABOUT.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>

            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Anything to add? (optional)</span>
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={2000}
                rows={4}
                placeholder="What is going well, or what could be better."
                disabled={busy}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
              />
            </label>

            {error && <p className="text-sm font-medium text-rose-600">{error}</p>}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={onClose} disabled={busy} className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-40">
                Cancel
              </button>
              <button type="button" onClick={send} disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {busy ? "Sending…" : "Send feedback"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function RateButton({ name, onClick, rated, stars }: { name: string; onClick: () => void; rated: boolean; stars?: number }) {
  if (rated) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700" title="Your rating, as the school has it">
        <Star className="h-3.5 w-3.5 fill-emerald-600 text-emerald-600" /> {stars ? `Rated ${stars}/5` : "Rated"}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 px-2.5 py-1 text-xs font-semibold text-amber-700 transition hover:bg-amber-50"
      aria-label={`Rate ${name}`}
    >
      <Star className="h-3.5 w-3.5" /> Rate
    </button>
  );
}

function MessageLink({ userId, name, about, messageHref, relayHref }: {
  userId: string | null;
  name: string;
  /** What they teach the child, for a message passed on through the office. */
  about: string;
  messageHref: (userId: string) => string;
  relayHref?: (name: string, about: string) => string | null;
}) {
  // Said in words: a bare dash read as a missing button (Parent BUG-058).
  if (!userId) {
    const why = `${name} has no Skolar login yet, so they cannot be messaged here. The school office can add one, or pass your message on.`;
    const relay = relayHref?.(name, about);
    if (!relay) return <span className="text-xs text-slate-400" title={why}>Not on Skolar yet</span>;
    // A teacher without a login still has a way to reach them: a message to the
    // office naming them, rather than a sentence and no button (Parent BUG-058).
    return (
      <span className="inline-flex flex-wrap items-center justify-end gap-2">
        <span className="text-xs text-slate-400">Not on Skolar yet</span>
        <a
          href={relay}
          title={why}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-ink-700 transition hover:bg-slate-50"
          aria-label={`Ask the school office to pass a message to ${name}`}
        >
          <MessageSquare className="h-3.5 w-3.5" /> Ask the office
        </a>
      </span>
    );
  }
  return (
    <a
      href={messageHref(userId)}
      className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 px-2.5 py-1 text-xs font-semibold text-brand-700 transition hover:bg-brand-50"
      aria-label={`Message ${name}`}
    >
      <MessageSquare className="h-3.5 w-3.5" /> Message
    </a>
  );
}

export function MyTeachersView({
  data,
  messageHref,
  relayHref,
  submitFeedback,
  myRatings,
}: {
  data: MyTeachersData;
  messageHref: (userId: string) => string;
  /**
   * Where "Ask the office" goes for a teacher with no login (a message to the
   * office about them). Left out, such a teacher just reads "Not on Skolar yet".
   */
  relayHref?: (name: string, about: string) => string | null;
  /** Given, each teacher gets a Rate button; left out, the page is read-only. */
  submitFeedback?: (draft: TeacherFeedbackDraft) => Promise<unknown>;
  /** The caller's own earlier ratings by teacher (staff id), read from the
   *  server, so "Rated" survives a reload (Student BUG-008). */
  myRatings?: Record<string, number>;
}) {
  // Which teacher's form is open, and who has been rated since the page loaded;
  // earlier ratings come from myRatings.
  const [rating, setRating] = useState<{ staff_id: string; name: string } | null>(null);
  const [rated, setRated] = useState<string[]>([]);
  if (!data.class_label) {
    return <p className="rounded-2xl border border-slate-100 bg-white p-6 text-sm text-slate-500">Not placed in a class yet, so there are no teachers to show.</p>;
  }
  const missing = data.subjects.filter((s) => s.teachers.length === 0).length;
  // One row per teacher, with every subject they take: a teacher of English
  // and GK was listed twice, once per subject (Parent BUG-044). Subjects with
  // nobody assigned keep a row each, so the gap stays visible.
  const byTeacher: Array<{ key: string; teacher: MyTeachersData["subjects"][number]["teachers"][number] | null; subjects: string[]; periods: number | null; others: string[] }> = [];
  for (const s of data.subjects) {
    const [main, ...rest] = s.teachers;
    const others = rest.map((t) => `${t.name} (${ROLE[t.role] ?? t.role}, ${s.subject})`);
    const row = main ? byTeacher.find((r) => r.teacher?.staff_id === main.staff_id) : undefined;
    if (row) {
      row.subjects.push(s.subject);
      row.periods = row.periods === null && s.periods_per_week === null ? null : (row.periods ?? 0) + (s.periods_per_week ?? 0);
      row.others.push(...others);
    } else {
      byTeacher.push({ key: main?.staff_id ?? `none-${s.subject_id}`, teacher: main ?? null, subjects: [s.subject], periods: s.periods_per_week, others });
    }
  }
  const rateProps = (t: { staff_id: string; name: string }) => ({
    name: t.name,
    rated: rated.includes(t.staff_id) || !!myRatings?.[t.staff_id],
    stars: myRatings?.[t.staff_id],
    onClick: () => setRating({ staff_id: t.staff_id, name: t.name }),
  });
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-brand-600"><UserRound className="h-5 w-5" /></span>
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Class teacher · {data.class_label}</p>
            <p className="text-base font-semibold text-ink-900">{data.class_teacher?.name ?? "Not assigned yet"}</p>
          </div>
        </div>
        {data.class_teacher && (
          <div className="flex items-center gap-2">
            {submitFeedback && <RateButton {...rateProps(data.class_teacher)} />}
            <MessageLink userId={data.class_teacher.user_id} name={data.class_teacher.name} about={`class teacher, ${data.class_label}`} messageHref={messageHref} relayHref={relayHref} />
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
        {data.subjects.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">The school hasn&apos;t set up this class&apos;s subjects yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3 font-semibold">Teacher</th>
                  <th className="px-3 py-3 font-semibold">Subjects</th>
                  <th className="px-3 py-3 font-semibold">Periods a week</th>
                  <th className="px-5 py-3 text-right font-semibold"><span className="sr-only">Message</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {byTeacher.map((r) => {
                  const main = r.teacher;
                  return (
                    <tr key={r.key} className="align-top">
                      <td className="px-5 py-3 text-ink-800">
                        {main ? (
                          <>
                            <p className="font-semibold">{main.name}{main.role !== "primary" && <span className="text-xs font-normal text-slate-400"> ({ROLE[main.role] ?? main.role})</span>}</p>
                            {r.others.map((o) => <p key={o} className="text-xs text-slate-500">{o}</p>)}
                          </>
                        ) : (
                          <span className="text-slate-400">Not assigned yet</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-ink-700">{r.subjects.join(", ")}</td>
                      <td className="px-3 py-3 tabular-nums text-slate-600">{r.periods ?? "—"}</td>
                      <td className="px-5 py-3">
                        {main && (
                          <div className="flex items-center justify-end gap-2">
                            {submitFeedback && <RateButton {...rateProps(main)} />}
                            <MessageLink userId={main.user_id} name={main.name} about={r.subjects.join(", ")} messageHref={messageHref} relayHref={relayHref} />
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {missing > 0 && (
        <p className="text-xs text-slate-500">
          {missing} subject{missing === 1 ? " has" : "s have"} no teacher assigned yet. The school office assigns teachers.
        </p>
      )}
      {submitFeedback && (
        <p className="text-xs text-slate-500">
          Rate a teacher to tell the school office how their teaching is going. The school sees your
          rating; the teacher does not.
        </p>
      )}
      {submitFeedback && rating && (
        <RateTeacherDialog
          teacher={rating}
          onClose={() => setRating(null)}
          onSubmit={submitFeedback}
          onDone={(id) => setRated((prev) => (prev.includes(id) ? prev : [...prev, id]))}
        />
      )}
    </div>
  );
}
