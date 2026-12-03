"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "@principal/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";
import Link from "@principal/link";
import { ArrowLeft, ChevronDown, Loader2, Save } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { PhoneInput, isIndianPhone, isEmailish } from "@principal/components/forms";
import { useSessionNames, useClassNames, useSessionLabel } from "@principal/lib/academics";
import { SOURCE_LABEL, sourceSlug } from "@principal/lib/admissions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { todayIso } from "@principal/lib/finance-ledger";

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const GENDERS = ["Male", "Female", "Other"];
const RELIGIONS = ["Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jain", "Other"];
const CATEGORIES = ["General", "OBC", "SC", "ST", "EWS"];
const SOURCES = ["website", "walk_in", "referral", "campaign", "other"];

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-red-500"> *</span>}</label>;
}
function Sel({ value, onChange, options, labelOf }: { value: string; onChange: (v: string) => void; options: string[]; labelOf?: (v: string) => string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">Select…</option>
        {[...new Set(options)].map((o) => <option key={o} value={o} className="text-ink-800">{labelOf ? labelOf(o) : o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Card({ title, back, children }: { title: string; back?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex items-center gap-3 border-b border-slate-100 pb-3">
        {back}
        <h2 className="text-base font-bold text-ink-900">{title}</h2>
      </div>
      {children}
    </section>
  );
}

const EMPTY = {
  fatherName: "", phone: "", email: "", city: "", state: "", country: "",
  studentName: "", dob: "", gender: "", religion: "", category: "", caste: "",
  motherName: "", fatherOcc: "", motherOcc: "", fatherQual: "", motherQual: "", currentAddress: "",
  applySession: "", applyClass: "", prevSchool: "", prevClass: "", regFee: "No",
  assignedTo: "", followUpDate: "", followUpTime: "", source: "", remarks: "",
  contactMode: "", campaignId: "", pincode: "",
};
// Every "add an enquiry" button opens this one form (Enquiry Board, Admissions Pipeline, Admission Enquiry) and
// comes back to where it was opened (sheet round 9, BUG-57, BUG-59).
const BACK_TO = ["/admissions/enquiry", "/enquiries", "/admissions"];
const CONTACT_MODES: Array<[string, string]> = [["call", "Phone call"], ["whatsapp", "WhatsApp"], ["sms", "SMS"], ["email", "Email"], ["any", "Any"]];

/** New Enquiry: the full enquiry form, opened from the Admission Enquiry list. */
export default function NewAdmissionEnquiryPage() {
  const SESSIONS = useSessionNames();
  const sessionLabelOf = useSessionLabel();
  const CLASSES = useClassNames();
  const router = useRouter();
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [v, setV] = useState({ ...EMPTY });
  const [err, setErr] = useState("");
  const [back, setBack] = useState(BACK_TO[0]!);
  useEffect(() => {
    const b = new URLSearchParams(window.location.search).get("back") ?? "";
    if (BACK_TO.includes(b)) setBack(b);
  }, []);
  const set = (k: keyof typeof v, val: string) => { setV((p) => ({ ...p, [k]: val })); setErr(""); };

  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const campaignsQ = useQuery({ queryKey: ["admission-campaigns"], queryFn: () => api.admissionCampaigns() });
  const campaigns = (campaignsQ.data ?? []).filter((c) => c.active);
  // Enquiry Sources added under Admissions → Enquiry Sources join the
  // five built-ins, stored as a lower-case slug (the backend accepts any slug).
  const sourcesQ = useQuery({ queryKey: ["records", "enquiry-sources"], queryFn: () => api.moduleRecords("enquiry-sources") });
  // Offered as WORDS. The list showed the storage spelling — website, walk_in,
  // qa_tab_insta — while the pipeline beside it said "Walk-in", so the same
  // five sources read as two different sets of names depending on the page.
  // `sourceSlug` turns the pick back into what the API stores, and it is the
  // same transformation Add Enquiry Source used to make the slug, so a
  // school-defined "QA-TAB Insta" round-trips to qa_tab_insta.
  const sourceOptions: Array<{ label: string; slug: string }> = [
    ...SOURCES.map((slug) => ({ slug, label: SOURCE_LABEL[slug] ?? slug })),
    ...(sourcesQ.data ?? [])
      .filter((r) => String((r.data as Record<string, unknown>).status ?? "Active") !== "Inactive")
      .map((r) => String((r.data as Record<string, unknown>).name ?? "").trim())
      .filter(Boolean)
      .map((name) => ({ name, slug: sourceSlug(name) }))
      .filter((x) => x.slug && !SOURCES.includes(x.slug))
      .map((x) => ({ slug: x.slug, label: x.name })),
  ].filter((x, i, a) => a.findIndex((y) => y.slug === x.slug) === i);
  // The school's own staff. Three invented names ("Front Office", …) stood in
  // when the list was empty, and an enquiry could be assigned to nobody real.
  const assignees = (staffQ.data?.items ?? []).filter((s) => s.status !== "inactive").map((s) => `${s.first_name} ${s.last_name ?? ""}`.trim()).filter(Boolean);

  // Pincode: six digits look the place up (India Post, through the server) and
  // fill City, State and Country; a pincode that does not exist is said so at
  // the field and stops the save (Principal BUG-52, BUG-54).
  const pinOk = /^[1-9][0-9]{5}$/.test(v.pincode);
  const pinQ = useQuery({
    queryKey: ["pincode", v.pincode],
    queryFn: () => api.pincode(v.pincode),
    enabled: pinOk,
    retry: false,
    staleTime: Infinity,
  });
  const pinMissing = pinQ.isError && pinQ.error instanceof ApiClientError && pinQ.error.status === 404;
  // What the lookup last wrote, so a later pincode replaces its own fill but
  // never a city the office typed.
  const filled = useRef({ city: "", state: "", country: "" });
  useEffect(() => {
    const d = pinQ.data;
    if (!d) return;
    setV((p) => {
      const take = (k: "city" | "state" | "country", val: string) => (!p[k].trim() || p[k] === filled.current[k] ? val : p[k]);
      const next = { ...p, city: take("city", d.city), state: take("state", d.state), country: take("country", d.country) };
      filled.current = { city: d.city, state: d.state, country: d.country };
      return next;
    });
  }, [pinQ.data]);
  const pin: { tone: "ok" | "bad" | "warn" | "muted"; text: string } =
    !v.pincode ? { tone: "muted", text: "" }
    : v.pincode.length < 6 ? { tone: "muted", text: `${6 - v.pincode.length} more digit${v.pincode.length === 5 ? "" : "s"}` }
    : !pinOk ? { tone: "bad", text: "A pincode does not start with 0." }
    : pinQ.isFetching ? { tone: "muted", text: "Looking up…" }
    : pinQ.data ? { tone: "ok", text: `${pinQ.data.city}, ${pinQ.data.state}` }
    : pinMissing ? { tone: "bad", text: `Pincode ${v.pincode} was not found. Check the number.` }
    : pinQ.isError ? { tone: "warn", text: "Could not look it up just now; type the city and state." }
    : { tone: "muted", text: "" };

  // Core columns map to the real admissions pipeline; the richer enquiry fields
  // (backend has no columns for them) are folded into notes so nothing is lost.
  //
  // Built here rather than inside the mutation so the length check on submit
  // measures the very string that is posted. Checking the Remarks box alone
  // would pass a form whose folded-in extras push it over the column's 512.
  function buildNotes(): string {
    const extra = [
        v.dob && `DOB: ${v.dob}`, v.gender && `Gender: ${v.gender}`, v.religion && `Religion: ${v.religion}`,
        v.category && `Category: ${v.category}`, v.caste && `Caste: ${v.caste}`, v.motherName && `Mother: ${v.motherName}`,
        v.fatherOcc && `Father occ: ${v.fatherOcc}`, v.motherOcc && `Mother occ: ${v.motherOcc}`,
        v.fatherQual && `Father qual: ${v.fatherQual}`, v.motherQual && `Mother qual: ${v.motherQual}`,
        v.prevSchool && `Prev school: ${v.prevSchool}`, v.prevClass && `Prev class: ${v.prevClass}`,
        `Reg fee: ${v.regFee}`, v.assignedTo && `Assigned: ${v.assignedTo}`,
        (v.followUpDate || v.followUpTime) && `Follow-up: ${v.followUpDate} ${v.followUpTime}`.trim(),
        [v.currentAddress, v.city, v.state, v.country].filter(Boolean).join(", "),
    ].filter(Boolean).join(" · ");
    return [v.remarks.trim(), extra].filter(Boolean).join("\n");
  }

  const submit = useMutation({
    mutationFn: async () => {
      const notes = buildNotes();
      return api.createAdmission({
        applicant_name: v.studentName.trim(), academic_year: v.applySession, class_applied: v.applyClass,
        parent_name: v.fatherName.trim(), phone: v.phone.trim(), email: v.email.trim(),
        source: v.source, stage: "enquiry", notes,
        // The follow-up date becomes the enquiry's next action, which the list shows and sorts by.
        follow_status: "new",
        ...(v.assignedTo ? { assigned_to: v.assignedTo } : {}),
        ...(v.contactMode ? { contact_mode: v.contactMode as "call" | "whatsapp" | "sms" | "email" | "any" } : {}),
        ...(v.campaignId ? { campaign_id: v.campaignId } : {}),
        // Where the family lives, for the catchment map.
        ...(v.city.trim() ? { city: v.city.trim() } : {}),
        ...(pinOk ? { pincode: v.pincode } : {}),
        ...(v.currentAddress.trim() ? { locality: v.currentAddress.trim().slice(0, 200) } : {}),
        ...(v.followUpDate ? { next_action: `Follow up${v.assignedTo ? ` (${v.assignedTo})` : ""}${v.followUpTime ? ` at ${v.followUpTime}` : ""}`, next_action_on: v.followUpDate } : {}),
      });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admissions"] }); qc.invalidateQueries({ queryKey: ["admissions-summary"] }); notify("Enquiry added ✓"); setTimeout(() => router.push(back), 600); },
    onError: (e) => setErr(e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Could not save enquiry"),
  });

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const miss = !v.fatherName.trim() ? "Father Name" : !v.phone.trim() ? "Phone" : !v.studentName.trim() ? "Student Name"
      : !v.applySession ? "Apply For Session" : !v.applyClass ? "Apply For Class" : !v.assignedTo ? "Assigned To"
      : !v.source ? "Enquiry Source" : !v.remarks.trim() ? "Remarks" : "";
    if (miss) return setErr(`${miss} is required.`);
    if (!isIndianPhone(v.phone)) return setErr("Enter a valid 10-digit Indian mobile number.");
    // An email of "notanemail" saved as typed: an enquiry that exists and can
    // never be followed up, which is the worst of both.
    if (v.email.trim() && !isEmailish(v.email)) return setErr("Enter a valid email address.");
    if (v.pincode && !pinOk) return setErr("A pincode is 6 digits and does not start with 0, or leave it blank.");
    if (pinMissing) return setErr(`Pincode ${v.pincode} was not found. Correct it, or leave it blank.`);
    // admission_applications.notes is 512 characters. Over that, Postgres
    // refused the insert and the page showed "An unexpected error occurred" —
    // a server error for someone typing too much, with the enquiry lost.
    if (buildNotes().length > 512)
      return setErr(`Remarks are too long — the enquiry can hold 512 characters and this is ${buildNotes().length}. Shorten the remarks.`);
    submit.mutate();
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"New Admission Enquiry"}</PageTitle>
      <form onSubmit={onSubmit} className="space-y-6">
        {/* Student, then both parents together, then the address: the father's
            name and phone sat in "Basic Information" while the mother and both
            parents' occupations were under "Student Information". */}
        <Card
          title="Student Information"
          back={<Link href={back} aria-label="Back" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-ink-800"><ArrowLeft className="h-4 w-4" /></Link>}
        >
          <div className="grid gap-4 lg:grid-cols-3">
            <div><Lbl req>Student Name</Lbl><input value={v.studentName} onChange={(e) => set("studentName", e.target.value)} placeholder="Enter Student Name" className={inp} /></div>
            <div><Lbl>Student DOB</Lbl><input type="date" value={v.dob} max={todayIso()} onChange={(e) => set("dob", e.target.value)} className={inp} /></div>
            <div><Lbl>Gender</Lbl><Sel value={v.gender} onChange={(x) => set("gender", x)} options={GENDERS} /></div>
            <div><Lbl>Religion</Lbl><Sel value={v.religion} onChange={(x) => set("religion", x)} options={RELIGIONS} /></div>
            <div><Lbl>Category</Lbl><Sel value={v.category} onChange={(x) => set("category", x)} options={CATEGORIES} /></div>
            <div><Lbl>Caste</Lbl><input value={v.caste} onChange={(e) => set("caste", e.target.value)} placeholder="Enter Caste" className={inp} /></div>
          </div>
        </Card>

        <Card title="Parent Information">
          <div className="grid gap-4 lg:grid-cols-3">
            <div><Lbl req>Father Name</Lbl><input value={v.fatherName} onChange={(e) => set("fatherName", e.target.value)} placeholder="Enter Father Name" className={inp} /></div>
            <div><Lbl>Father Occupation</Lbl><input value={v.fatherOcc} onChange={(e) => set("fatherOcc", e.target.value)} placeholder="Enter Father Occupation" className={inp} /></div>
            <div><Lbl>Father Qualification</Lbl><input value={v.fatherQual} onChange={(e) => set("fatherQual", e.target.value)} placeholder="Enter Father Qualification" className={inp} /></div>
            <div><Lbl>Mother Name</Lbl><input value={v.motherName} onChange={(e) => set("motherName", e.target.value)} placeholder="Enter Mother Name" className={inp} /></div>
            <div><Lbl>Mother Occupation</Lbl><input value={v.motherOcc} onChange={(e) => set("motherOcc", e.target.value)} placeholder="Enter Mother Occupation" className={inp} /></div>
            <div><Lbl>Mother Qualification</Lbl><input value={v.motherQual} onChange={(e) => set("motherQual", e.target.value)} placeholder="Enter Mother Qualification" className={inp} /></div>
            <div><Lbl req>Phone</Lbl><PhoneInput value={v.phone} onChange={(x) => set("phone", x)} /></div>
            <div><Lbl>Email</Lbl><input type="email" value={v.email} onChange={(e) => set("email", e.target.value)} placeholder="Enter Email" className={inp} /></div>
          </div>
        </Card>

        <Card title="Address">
          <div className="grid gap-4 lg:grid-cols-4">
            <div className="lg:col-span-4"><Lbl>Current Address</Lbl><textarea value={v.currentAddress} onChange={(e) => set("currentAddress", e.target.value)} rows={2} placeholder="House, street, locality" className={inp} /></div>
            <div>
              <Lbl>Pincode</Lbl>
              <input value={v.pincode} onChange={(e) => set("pincode", e.target.value.replace(/[^0-9]/g, "").slice(0, 6))} inputMode="numeric" placeholder="6-digit pincode" aria-invalid={pin.tone === "bad"} className={`${inp} ${pin.tone === "bad" ? "border-rose-300 focus:border-rose-400 focus:ring-rose-100" : ""}`} />
              {pin.text && <p className={`mt-1 text-xs ${pin.tone === "bad" ? "text-rose-600" : pin.tone === "ok" ? "text-emerald-700" : pin.tone === "warn" ? "text-amber-700" : "text-slate-400"}`} role={pin.tone === "bad" ? "alert" : undefined}>{pin.text}</p>}
            </div>
            <div><Lbl>City</Lbl><input value={v.city} onChange={(e) => set("city", e.target.value)} placeholder="Filled from the pincode" className={inp} /></div>
            <div><Lbl>State</Lbl><input value={v.state} onChange={(e) => set("state", e.target.value)} placeholder="Filled from the pincode" className={inp} /></div>
            <div><Lbl>Country</Lbl><input value={v.country} onChange={(e) => set("country", e.target.value)} placeholder="Filled from the pincode" className={inp} /></div>
          </div>
        </Card>

        <Card title="Admission Information">
          <div className="grid gap-4 lg:grid-cols-4">
            <div><Lbl req>Apply For Session</Lbl><Sel value={v.applySession} onChange={(x) => set("applySession", x)} options={SESSIONS} labelOf={sessionLabelOf} /></div>
            <div><Lbl req>Apply For Class</Lbl><Sel value={v.applyClass} onChange={(x) => set("applyClass", x)} options={CLASSES} /></div>
            <div><Lbl>Previous School</Lbl><input value={v.prevSchool} onChange={(e) => set("prevSchool", e.target.value)} placeholder="Enter Previous School" className={inp} /></div>
            <div><Lbl>Previous Class</Lbl><input value={v.prevClass} onChange={(e) => set("prevClass", e.target.value)} placeholder="Enter Previous Class" className={inp} /></div>
          </div>
          <div className="mt-4">
            <Lbl>Registration Fee Payment Required</Lbl>
            <div className="flex items-center gap-6">
              {["No", "Yes"].map((o) => (
                <button key={o} type="button" onClick={() => set("regFee", o)} className="flex items-center gap-2 text-sm font-medium text-slate-700">
                  <span className={`grid h-5 w-5 place-items-center rounded-full border-2 ${v.regFee === o ? "border-emerald-500" : "border-slate-300"}`}>{v.regFee === o && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}</span>{o}
                </button>
              ))}
            </div>
          </div>
        </Card>

        <Card title="Enquiry Information">
          <div className="grid gap-4 lg:grid-cols-3">
            <div><Lbl req>Assigned To</Lbl><Sel value={v.assignedTo} onChange={(x) => set("assignedTo", x)} options={assignees} /></div>
            <div>
              <Lbl>Next FollowUp Date</Lbl>
              <div className="flex gap-2">
                <input type="date" value={v.followUpDate} onChange={(e) => set("followUpDate", e.target.value)} className={inp} />
                <input type="time" value={v.followUpTime} onChange={(e) => set("followUpTime", e.target.value)} className="w-32 rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
              </div>
            </div>
            <div>
              <Lbl>Preferred Contact</Lbl>
              <select value={v.contactMode} onChange={(e) => set("contactMode", e.target.value)} className={inp}>
                <option value="">Not asked</option>
                {CONTACT_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>
            <div>
              <Lbl>Campaign</Lbl>
              <select value={v.campaignId} onChange={(e) => set("campaignId", e.target.value)} className={inp}>
                <option value="">None</option>
                {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div><Lbl req>Enquiry Source</Lbl><Sel value={SOURCE_LABEL[v.source] ?? sourceOptions.find((o) => o.slug === v.source)?.label ?? v.source} onChange={(label) => set("source", sourceOptions.find((o) => o.label === label)?.slug ?? sourceSlug(label))} options={sourceOptions.map((o) => o.label)} /></div>
            <div className="lg:col-span-3"><Lbl req>Remarks</Lbl><textarea value={v.remarks} onChange={(e) => set("remarks", e.target.value)} rows={2} placeholder="Enter Enquiry Remarks" className={inp} /></div>
          </div>
        </Card>

        {err && <p className="text-sm font-semibold text-red-600">{err}</p>}
        <div className="flex justify-end">
          <button type="submit" disabled={submit.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {submit.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Submit
          </button>
        </div>
      </form>
      <Toast message={toast} />
    </div>
  );
}
