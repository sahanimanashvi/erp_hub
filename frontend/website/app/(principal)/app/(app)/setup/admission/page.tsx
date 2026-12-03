"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check, Hash, Save, Tag, IndianRupee, Armchair, ChevronRight, UserPlus, Wallet, BadgeCheck,
} from "lucide-react";
import { api } from "@skolar/api";
import { Card, PageHeader, StatCard, StatsBar } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";
import { Toast, useToast } from "@principal/components/actions";
import { compareClasses } from "@principal/lib/class-order";
import { REQUIRE_AADHAAR_KEY, requiresAadhaar } from "@principal/lib/aadhaar";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function SectionHead({ step, icon, accent, title, subtitle }: { step?: number; icon: React.ReactNode; accent: string; title: string; subtitle?: string }) {
  return (
    <div className="mb-5 flex items-center gap-3">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${accent}`}>{icon}</span>
      <div>
        {step != null && <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Step {step}</p>}
        <h2 className="font-semibold text-ink-900">{title}</h2>
        {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
      </div>
    </div>
  );
}

/**
 * Admission Settings — only what something actually reads.
 *
 * `admission_settings` is read by lib/admission-fee.ts (`fee`, invoiced on
 * admission, and `classFees`, a class's own fee by class name, typed in Seat
 * Intake by Class: it wins over `fee`, and a blank box means the default), by
 * payment-service's fee estimate (the same two), and by the enquiry's Payments & Seat (`formFee`, `registrationFee`,
 * `seatFee`: the amounts it offers before the child is a student). Earlier keys in the same document (categories, sources, documents,
 * dates, flags, workflow stages…) had no reader; their editors are gone, but a
 * save merges into the stored document so nothing already there is dropped.
 *
 * The admission NUMBER is not configured here any more. It is issued by the
 * server from the numbering engine's "admission" series (Settings → Numbering),
 * which takes a lock and only moves forward. This page used to save the
 * counter from whatever it had loaded, which could push it backwards and hand
 * out the same number twice. The series it used to keep here seeds the
 * engine's rule the first time a number is issued, so nothing restarts.
 */
export default function AdmissionSettingsPage() {
  const { active } = useSchools();
  const [fee, setFee] = useState("0");
  const [formFee, setFormFee] = useState("0");
  const [registrationFee, setRegistrationFee] = useState("0");
  const [seatFee, setSeatFee] = useState("0");
  // Each class's own admission fee, by class name; a class left blank pays `fee`.
  const [classFees, setClassFees] = useState<Record<string, string>>({});
  // A welcome message to the family when an enquiry is recorded (app/enquiry_ack.py).
  const [enquiryAck, setEnquiryAck] = useState(false);
  // Require Aadhaar at admission (lib/aadhaar.ts, erp-service app/aadhaar_rule.py):
  // on unless the school turns it off, because Aadhaar cannot be compulsory
  // for admission everywhere in India.
  const [requireAadhaar, setRequireAadhaar] = useState(true);

  const [saved, setSaved] = useState(false);
  const [toast, notify] = useToast();

  const qc = useQueryClient();
  const settingsQ = useQuery({ queryKey: ["setting", "admission_settings"], queryFn: () => api.getSetting("admission_settings") });
  const nextNoQ = useQuery({ queryKey: ["next-admission-no"], queryFn: () => api.nextAdmissionNo() });
  useEffect(() => {
    const v = settingsQ.data?.value as Record<string, unknown> | undefined;
    if (!v) return;
    if (typeof v.fee === "string") setFee(v.fee);
    if (typeof v.formFee === "string") setFormFee(v.formFee);
    if (typeof v.registrationFee === "string") setRegistrationFee(v.registrationFee);
    if (typeof v.seatFee === "string") setSeatFee(v.seatFee);
    if (v.classFees && typeof v.classFees === "object") {
      setClassFees(Object.fromEntries(Object.entries(v.classFees as Record<string, unknown>).map(([k, x]) => [k, x == null ? "" : String(x)])));
    }
    setEnquiryAck(v.enquiry_ack === true);
    setRequireAadhaar(requiresAadhaar(v));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsQ.data]);

  const saveMut = useMutation({
    mutationFn: async () => {
      // Merge into the latest stored document (other clients keep keys of their
      // own here). A failed read stops the save rather than writing defaults.
      const current = await api.getSetting("admission_settings");
      const rest = (current?.value ?? {}) as Record<string, unknown>;
      // Blank boxes are left out, so those classes keep following the default.
      const ownFees = Object.fromEntries(Object.entries(classFees).filter(([, x]) => x.trim() !== ""));
      return api.putSetting("admission_settings", { ...rest, fee, formFee, registrationFee, seatFee, classFees: ownFees, enquiry_ack: enquiryAck, [REQUIRE_AADHAAR_KEY]: requireAadhaar });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["setting", "admission_settings"] }); setSaved(true); setTimeout(() => setSaved(false), 2200); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn’t save settings"),
  });

  // The real academic structure: the current session's classes, their
  // sections (capacity), and how many students each section already holds.
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const currentYear = (yearsQ.data?.items ?? []).find((y) => y.is_current);
  const classesQ = useQuery({
    queryKey: ["classes", currentYear?.id ?? "all"],
    queryFn: () => api.classes(currentYear?.id),
    enabled: yearsQ.isFetched,
  });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const countsQ = useQuery({ queryKey: ["section-student-counts"], queryFn: () => api.sectionStudentCounts() });
  const haveCounts = countsQ.isSuccess;

  const intake = useMemo(() => {
    const counts = new Map((countsQ.data ?? []).map((c) => [c.section_id, c.count]));
    const sections = sectionsQ.data?.items ?? [];
    return [...(classesQ.data?.items ?? [])]
      .sort(compareClasses)
      .map((c) => {
        const secs = sections.filter((s) => s.class_id === c.id);
        const capacity = secs.reduce((a, s) => a + (s.capacity || 0), 0);
        const filled = secs.reduce((a, s) => a + (counts.get(s.id) ?? 0), 0);
        return { id: c.id, cls: c.name, sections: secs.length, capacity, filled, vacant: Math.max(0, capacity - filled) };
      });
  }, [classesQ.data, sectionsQ.data, countsQ.data]);
  const intakeLoading = classesQ.isLoading || sectionsQ.isLoading || yearsQ.isLoading;

  const totalSections = intake.reduce((a, s) => a + s.sections, 0);
  const totalCapacity = intake.reduce((a, s) => a + s.capacity, 0);
  const totalFilled = intake.reduce((a, s) => a + s.filled, 0);
  const totalVacant = intake.reduce((a, s) => a + s.vacant, 0);
  const ownFeeCount = intake.filter((s) => (classFees[s.cls] ?? "").trim() !== "").length;

  function save(e: React.FormEvent) { e.preventDefault(); saveMut.mutate(); }

  // Two cards, not four: capacity, enrolled and vacant were three cards repeating
  // the Total row of Seat Intake below, and squeezed the Save button off the row.
  // The seats card reads as one figure, with the rest under it.
  const stats: { label: string; value: string; hint?: string }[] = [
    {
      label: ownFeeCount ? "Default Admission Fee" : "Admission Fee",
      value: `₹${Number(fee || 0).toLocaleString("en-IN")}`,
      hint: ownFeeCount ? `${ownFeeCount} ${ownFeeCount === 1 ? "class has" : "classes have"} their own` : undefined,
    },
    haveCounts
      ? { label: "Seats Filled", value: `${totalFilled.toLocaleString("en-IN")} / ${totalCapacity.toLocaleString("en-IN")}`, hint: `${totalVacant.toLocaleString("en-IN")} vacant this session` }
      : { label: "Total Capacity", value: `${totalCapacity.toLocaleString("en-IN")} seats` },
  ];

  return (
    <>
    <form onSubmit={save}>
      <PageHeader title="Admission Settings" subtitle={`Configure admissions for ${active?.name ?? "your school"}.`} />

      {/* KPIs, with the page's actions beside them */}
      <StatsBar
        actions={
          <div className="flex items-center gap-3">
            {settingsQ.isError && <span className="text-sm text-rose-600">Couldn&apos;t load the saved settings — reload before saving.</span>}
            <button type="submit" data-feedback="off" disabled={saveMut.isPending || !settingsQ.isSuccess} className={`inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white transition disabled:opacity-60 ${saved ? "bg-emerald-600" : "bg-gradient-to-r from-accent-400 to-accent-500 hover:brightness-95"}`}>
              {saved ? <><Check className="h-4 w-4" /> Saved</> : <><Save className="h-4 w-4" /> Save Settings</>}
            </button>
          </div>
        }
      >
        {stats.map((s) => <StatCard key={s.label} label={s.label} value={s.value} hint={s.hint} />)}
      </StatsBar>

      {/* The page follows an admission from first enquiry to the fee billed,
          so each setting sits at the step where it takes effect. */}
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        {/* Step 1: the enquiry */}
        <Card>
          <SectionHead step={1} icon={<UserPlus className="h-5 w-5" />} accent="bg-emerald-50 text-emerald-600" title="Enquiry" subtitle="When a family first asks about admission." />
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-100 p-3.5">
            <input type="checkbox" checked={enquiryAck} onChange={(e) => setEnquiryAck(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600" />
            <span>
              <span className="block text-sm font-medium text-ink-800">Welcome message on every new enquiry</span>
              <span className="block text-xs text-slate-500">
                Thanks the family as soon as an enquiry is added here or through your public admission form: by WhatsApp or SMS
                where this server has them set up (the family&apos;s preferred contact first), otherwise by e-mail if they gave one.
              </span>
            </span>
          </label>
          <Link href="/admissions/source" className="mt-4 flex items-center gap-3 rounded-xl border border-slate-100 p-3.5 transition hover:bg-slate-50">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-600"><Tag className="h-4 w-4" /></span>
            <span className="flex-1">
              <span className="block text-sm font-medium text-ink-800">Enquiry Sources</span>
              <span className="block text-xs text-slate-500">Where enquiries come from. Managed under Admissions → Enquiry Sources.</span>
            </span>
            <ChevronRight className="h-4 w-4 text-slate-400" />
          </Link>
        </Card>

        {/* Step 2: payments taken while the child is still an enquiry */}
        <Card>
          <SectionHead step={2} icon={<Wallet className="h-5 w-5" />} accent="bg-violet-50 text-violet-600" title="Before admission" subtitle="Collected on the enquiry, under Admission Enquiry → Payments & Seat." />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {([
              ["Application Form Fee", formFee, setFormFee],
              ["Registration Fee", registrationFee, setRegistrationFee],
              ["Seat Confirmation", seatFee, setSeatFee],
            ] as const).map(([label, val, set]) => (
              <div key={label}>
                <label className="mb-1.5 block text-xs font-medium text-slate-500">{label}</label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-slate-400">₹</span>
                  <input value={val} onChange={(e) => set(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" className={`${inp} pl-8`} />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Leave a fee at 0 if you do not charge it. A seat confirmation paid here is taken off the admission fee when the child is admitted.
          </p>
        </Card>

        {/* Step 3: what happens on New Admission or Admit */}
        <Card className="xl:col-span-2">
          <SectionHead step={3} icon={<BadgeCheck className="h-5 w-5" />} accent="bg-brand-50 text-brand-600" title="At admission" subtitle="Applied when a child is admitted through New Admission or Admit from the pipeline." />
          <div className="grid gap-5 lg:grid-cols-3">
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-500"><Hash className="h-3.5 w-3.5" /> Admission number</p>
              <div className="rounded-xl border border-dashed border-brand-200 bg-brand-50/50 px-4 py-3">
                <p className="text-xs text-slate-500">Next number</p>
                <p className="mt-0.5 font-mono text-lg font-bold tracking-wide text-brand-700">
                  {nextNoQ.isLoading ? "…" : nextNoQ.data?.admission_no ?? "—"}
                </p>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Given when Admission No is left blank.{" "}
                <Link href="/setup/numbering" className="inline-flex items-center font-semibold text-brand-600 hover:underline">
                  Change the series in Numbering <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </p>
            </div>
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-500"><IndianRupee className="h-3.5 w-3.5" /> Default Admission Fee</p>
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-slate-400">₹</span>
                <input value={fee} onChange={(e) => setFee(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" aria-label="Default Admission Fee" className={`${inp} pl-8`} />
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Invoiced on admission, less any seat confirmation paid. Classes with their own fee in{" "}
                <a href="#class-fees" className="font-semibold text-brand-600 hover:underline">step 4</a> are charged that instead.
                Leave it at 0 to raise nothing.
              </p>
            </div>
            <label className="flex cursor-pointer items-start gap-3 self-start rounded-xl border border-slate-100 p-3.5">
              <input type="checkbox" checked={requireAadhaar} onChange={(e) => setRequireAadhaar(e.target.checked)} data-testid="require-aadhaar" className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600" />
              <span>
                <span className="block text-sm font-medium text-ink-800">Require Aadhaar at admission</span>
                <span className="block text-xs text-slate-500">
                  On: New Admission and Students &gt; Add Student will not save a student without the student&apos;s, father&apos;s
                  and mother&apos;s 12-digit Aadhaar numbers. Off: the numbers are optional. Aadhaar cannot be compulsory for
                  admission in every state, so check your state&apos;s rules. Excel uploads are not blocked.
                </span>
              </span>
            </label>
          </div>
        </Card>

        {/* Step 4: seats and each class's own admission fee */}
        <Card className="xl:col-span-2">
          <div id="class-fees" className="scroll-mt-24" />
          <SectionHead
            step={4}
            icon={<Armchair className="h-5 w-5" />}
            accent="bg-sky-50 text-sky-600"
            title="Fee per class & seat intake"
            subtitle={`${currentYear ? `Session ${currentYear.name} · ` : ""}Type a class's own admission fee, or leave it blank to charge the default from step 3. Capacity comes from each section (Academics → Add Class → Sections).`}
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="py-2.5 pr-3">Class</th>
                  <th className="py-2.5 pr-3">Sections</th>
                  <th className="py-2.5 pr-3">Capacity</th>
                  {haveCounts && <th className="py-2.5 pr-3">Enrolled</th>}
                  {haveCounts && <th className="py-2.5 pr-3">Vacant Seats</th>}
                  <th className="w-44 py-2.5 pr-3">Admission Fee</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums text-slate-700">
                {intakeLoading && (
                  <tr><td colSpan={haveCounts ? 6 : 4} className="py-8 text-center text-sm text-slate-400">Loading classes…</td></tr>
                )}
                {!intakeLoading && intake.length === 0 && (
                  <tr><td colSpan={haveCounts ? 6 : 4} className="py-8 text-center text-sm text-slate-400">No classes set up yet. Add classes and sections under Academics → Add Class.</td></tr>
                )}
                {intake.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/60">
                    <td className="py-3 pr-3 font-medium text-ink-800">{s.cls}</td>
                    <td className="py-3 pr-3">{s.sections}</td>
                    <td className="py-3 pr-3">{s.capacity}</td>
                    {haveCounts && <td className="py-3 pr-3">{s.filled}</td>}
                    {haveCounts && <td className="py-3 pr-3">{s.vacant}</td>}
                    <td className="py-2 pr-3">
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">₹</span>
                        <input
                          value={classFees[s.cls] ?? ""}
                          onChange={(e) => { const x = e.target.value.replace(/[^0-9]/g, ""); setClassFees((m) => ({ ...m, [s.cls]: x })); }}
                          inputMode="numeric"
                          placeholder={`${Number(fee || 0).toLocaleString("en-IN")} (default)`}
                          aria-label={`Admission fee for ${s.cls}`}
                          data-class-fee={s.cls}
                          className="w-full rounded-lg border border-slate-200 py-1.5 pl-7 pr-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                        />
                      </div>
                    </td>
                  </tr>
                ))}
                {intake.length > 0 && (
                  <tr className="border-t-2 border-slate-200 font-bold text-brand-700">
                    <td className="py-3 pr-3">Total</td>
                    <td className="py-3 pr-3">{totalSections}</td>
                    <td className="py-3 pr-3">{totalCapacity}</td>
                    {haveCounts && <td className="py-3 pr-3">{totalFilled}</td>}
                    {haveCounts && <td className="py-3 pr-3">{totalVacant}</td>}
                    <td className="py-3 pr-3" />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
      <p className="mt-4 text-center text-xs text-slate-500">Changes on this page apply once you press Save Settings.</p>
    </form>

      <Toast message={toast} />
    </>
  );
}
