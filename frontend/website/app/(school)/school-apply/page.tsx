"use client";

import { useEffect, useState, type FormEvent } from "react";
import { GraduationCap, Loader2, CheckCircle2, ArrowLeft } from "lucide-react";
import { schoolSlugFromHost } from "@skolar/ui";

import { platformOrigin } from "@/lib/sites";

// A school's public admission enquiry form, <school>.<domain>/apply
// (middleware.ts). No sign-in: it posts to the same backend the office uses,
// and the enquiry lands in the principal portal's Admissions > Enquiries.
// Same origin: /api is this app's proxy to the backend.
const API = "";

const field =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const label = "mb-1.5 block text-sm font-semibold text-slate-700";

const CLASSES = ["Nursery", "LKG", "UKG", "Class 1", "Class 2", "Class 3", "Class 4", "Class 5", "Class 6", "Class 7", "Class 8", "Class 9", "Class 10", "Class 11", "Class 12"];

export default function SchoolApplyPage() {
  const [slug, setSlug] = useState<string | null>(null);
  const [school, setSchool] = useState<string>("");
  const [resolving, setResolving] = useState(true);

  const [v, setV] = useState({ applicant_name: "", class_applied: "", parent_name: "", phone: "", email: "" });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((p) => ({ ...p, [k]: e.target.value }));

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [company, setCompany] = useState("");

  // Resolve the school from the subdomain (green-valley.skolarbot.com) or ?school=.
  useEffect(() => {
    const s = schoolSlugFromHost();
    setSlug(s);
    if (!s) { setResolving(false); return; }
    fetch(`${API}/api/tenancy/schools/by-slug/${encodeURIComponent(s)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => setSchool(d.name))
      .catch(() => setSchool(""))
      .finally(() => setResolving(false));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!v.applicant_name.trim()) return setError("Please enter the student's name.");
    if (!v.phone.trim()) return setError("Please enter a contact phone number.");
    // Checked here as well as on the server, so a parent is told what to fix in
    // plain words rather than being handed a field-name-prefixed 422. A school
    // that cannot ring the number back has an enquiry it can never act on.
    const phone = v.phone.replace(/\D/g, "").replace(/^91/, "").slice(-10);
    if (!/^[6-9]\d{9}$/.test(phone))
      return setError("Please enter a valid 10-digit mobile number.");
    if (v.email.trim() && !/^[^\s@]+@[^\s@.]+\.[^\s@]{2,}$/.test(v.email.trim()))
      return setError("Please enter a valid email address, or leave it blank.");
    if (!slug) return setError("This form isn't linked to a school. Please use your school's admission link.");
    setBusy(true);
    try {
      const r = await fetch(`${API}/api/erp/admissions/public/enquiry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          school_slug: slug,
          applicant_name: v.applicant_name.trim(),
          class_applied: v.class_applied || undefined,
          parent_name: v.parent_name.trim() || undefined,
          // The number this form just checked, not the text it was typed in:
          // posting the raw "+91 98765 00013" had the server refuse what the
          // form had already accepted.
          phone: phone || undefined,
          email: v.email.trim() || undefined,
          source: "website",
          // The honeypot below: empty from a person, filled by a bot (which the
          // server then answers as if accepted and drops).
          company: company || undefined,
        }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        throw new Error(body?.error?.message || "Could not submit your enquiry. Please try again.");
      }
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="relative min-h-screen overflow-hidden bg-slate-50 py-16">
      <div className="pointer-events-none absolute -left-40 top-10 h-96 w-96 rounded-full bg-brand-300/20 blur-3xl" />
      <div className="pointer-events-none absolute -right-40 top-40 h-96 w-96 rounded-full bg-brand-300/10 blur-3xl" />
      <div className="relative mx-auto w-full max-w-xl px-4">
        <div className="rounded-3xl border border-slate-100 bg-white p-8 shadow-xl shadow-slate-200/60 sm:p-10">
          {done ? (
            <div className="py-8 text-center">
              <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-emerald-50 text-emerald-600"><CheckCircle2 className="h-8 w-8" /></span>
              <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-slate-900">Enquiry submitted</h1>
              <p className="mx-auto mt-3 max-w-sm text-slate-600">
                Thank you! {school || "The school"} has received your admission enquiry for <span className="font-semibold text-slate-800">{v.applicant_name}</span>. The admissions team will reach out to you soon.
              </p>
              <button onClick={() => { setDone(false); setV({ applicant_name: "", class_applied: "", parent_name: "", phone: "", email: "" }); }} className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:text-brand-700">
                <ArrowLeft className="h-4 w-4" /> Submit another enquiry
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-sm"><GraduationCap className="h-6 w-6" /></span>
                <div>
                  <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Admission Enquiry</h1>
                  <p className="text-sm text-slate-500">{resolving ? "Loading…" : school ? `Apply to ${school}` : "Tell us about your child"}</p>
                </div>
              </div>

              {!resolving && !slug && (
                <p className="mt-5 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-700">
                  This form isn&apos;t linked to a specific school. Please open your school&apos;s admission link (e.g. <span className="font-mono">your-school.skolarbot.com/apply</span>).
                </p>
              )}

              <form onSubmit={onSubmit} className="mt-6 space-y-4">
                {/* Honeypot: off-screen and skipped by keyboard and screen readers, so
                    only a bot fills it in. */}
                <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
                  <label>Company<input tabIndex={-1} autoComplete="off" value={company} onChange={(e) => setCompany(e.target.value)} /></label>
                </div>
                <div>
                  <label className={label}>Student&apos;s Full Name <span className="text-rose-500">*</span></label>
                  <input value={v.applicant_name} onChange={set("applicant_name")} placeholder="Child&apos;s name" className={field} />
                </div>
                <div>
                  <label className={label}>Class Applying For</label>
                  <select value={v.class_applied} onChange={set("class_applied")} className={field}>
                    <option value="">Select a class…</option>
                    {CLASSES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className={label}>Parent / Guardian Name</label>
                  <input value={v.parent_name} onChange={set("parent_name")} placeholder="Your name" className={field} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className={label}>Phone <span className="text-rose-500">*</span></label>
                    <input value={v.phone} onChange={set("phone")} placeholder="Mobile number" inputMode="tel" className={field} />
                  </div>
                  <div>
                    <label className={label}>Email</label>
                    <input value={v.email} onChange={set("email")} placeholder="name@email.com" type="email" className={field} />
                  </div>
                </div>

                {error && <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-600">{error}</p>}

                <button type="submit" disabled={busy || !slug} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-6 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-50">
                  {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Submitting…</> : "Submit Enquiry"}
                </button>
                <p className="text-center text-xs text-slate-400">
                  Your details go directly to the school&apos;s admissions team. See our{" "}
                  <a href={`${platformOrigin()}/privacy`} className="underline hover:text-slate-600">Privacy Policy</a>.
                </p>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
