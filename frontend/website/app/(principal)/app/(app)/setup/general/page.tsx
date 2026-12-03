"use client";

import Link from "@principal/link";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";
import {
  Building2, CalendarCheck, CalendarDays, Check, CheckCircle2, Circle, ClipboardCheck,
  Clock, FileText, Globe, GraduationCap, Image as ImageIcon, LocateFixed, MapPin, Palette, Save, ShieldCheck,
  Trash2, Upload, Loader2, AlertTriangle,
} from "lucide-react";
import { Card, PageHeader } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";
import { LOGO_MAX_BYTES, LOGO_TYPES } from "@principal/lib/school-branding";
import { useUnsavedChanges } from "@principal/lib/unsaved-changes";
import { useAuth } from "@principal/lib/auth";
import { SearchSelect } from "@principal/components/SearchSelect";
import { STATE_OPTIONS, cityOptions } from "@principal/lib/admission-options";
import { COUNTRY_CURRENCY, CURRENCIES, SCHOOL_CODE_RULE, formatTiming, locationProblem, missingProfile, parseTiming, profileFieldProblem, withCanonicalProfile } from "@principal/lib/school-profile";
import { PinNote, usePincodeCheck } from "@principal/lib/pincode-check";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const WORK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// A to Z, with Other last (Principal BUG-038).
const COUNTRIES = [
  "India", "United Arab Emirates", "Singapore", "United States", "United Kingdom", "Canada",
  "Australia", "New Zealand", "Ireland", "Qatar", "Saudi Arabia", "Kuwait", "Bahrain", "Oman",
  "Nepal", "Bhutan", "Bangladesh", "Sri Lanka", "Pakistan", "Malaysia", "Indonesia", "Thailand",
  "Philippines", "Vietnam", "China", "Hong Kong", "Japan", "South Korea", "South Africa", "Kenya",
  "Nigeria", "Ghana", "Tanzania", "Egypt", "Germany", "France", "Netherlands", "Switzerland",
  "Sweden", "Norway", "Denmark", "Spain", "Italy", "Portugal", "Brazil", "Mexico", "Mauritius",
].sort((a, b) => a.localeCompare(b)).concat("Other");

type GeneralSettings = {
  schoolName: string; schoolCode: string; board: string; regNo: string; email: string; phone: string;
  website: string; address: string; city: string; state: string; country: string; principalName: string;
  /** The school's own pincode and map location, optional: the Admissions catchment map measures distances
   *  from them (sheet round 10, BUG-68). The location is two decimal numbers, kept as typed until saved. */
  pincode: string; latitude: string; longitude: string;
  timezone: string; dateFormat: string; language: string; currency: string; numberFormat: string; timeFormat: string;
  academicYear: string; sessionStartsIn: string; terms: string; weekStartsOn: string; workingDays: string[];
  classTiming: string; attendanceType: string; resultFormat: string; passingMarks: string; passingGrade: string;
  primaryColor: string; secondaryColor: string; letterhead: string; idCard: string; certificate: string; showOnDocs: boolean;
  /** The uploaded logo, inline as a data URL, plus the file it came from. */
  logoUrl: string; logoName: string;
};

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

function Field({ label, full, req, error, hint, children }: { label: string; full?: boolean; req?: boolean; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className={full ? "sm:col-span-2" : ""}>
      <label className="mb-1.5 block text-xs font-medium text-slate-500">{label}{req && <span className="text-rose-500"> *</span>}</label>
      <div className={error ? "rounded-xl ring-2 ring-rose-300" : ""}>{children}</div>
      {error ? <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{error}</p> : hint ? <p className="mt-1 text-[11px] text-slate-400">{hint}</p> : null}
    </div>
  );
}

const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));

/** A time of day picked from hour, minute and AM/PM lists, never typed (BUG-300). Value: "HH:MM", 24-hour. */
function TimeSelect({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [h24, mm] = (value || "").split(":").map(Number);
  const has = Number.isFinite(h24) && Number.isFinite(mm);
  const h12 = has ? String(((h24! + 11) % 12) + 1).padStart(2, "0") : "";
  const min = has ? String(mm).padStart(2, "0") : "";
  const ap = has ? (h24! >= 12 ? "PM" : "AM") : "";
  const put = (h: string, m: string, a: string) => {
    if (!h || !m || !a) return;
    onChange(`${String((Number(h) % 12) + (a === "PM" ? 12 : 0)).padStart(2, "0")}:${m}`);
  };
  const sel = "rounded-xl border border-slate-200 bg-white px-2.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <select aria-label={`${label}: hour`} value={h12} onChange={(e) => put(e.target.value, min || "00", ap || "AM")} className={sel}>
        {!h12 && <option value="">--</option>}
        {HOURS.map((x) => <option key={x}>{x}</option>)}
      </select>
      <span className="text-slate-400">:</span>
      <select aria-label={`${label}: minute`} value={min} onChange={(e) => put(h12 || "08", e.target.value, ap || "AM")} className={sel}>
        {!min && <option value="">--</option>}
        {(min && !MINUTES.includes(min) ? [min, ...MINUTES] : MINUTES).map((x) => <option key={x}>{x}</option>)}
      </select>
      <select aria-label={`${label}: AM or PM`} value={ap} onChange={(e) => put(h12 || "08", min || "00", e.target.value)} className={sel}>
        {!ap && <option value="">--</option>}
        <option>AM</option><option>PM</option>
      </select>
    </div>
  );
}

/** A grouped section band — teal left-accent + tinted header bar (reference style). */
function Band({ title }: { title: string }) {
  return (
    <div className="mb-5 mt-8 flex items-center rounded-r-md border-l-4 border-brand-500 bg-brand-50/50 px-4 py-2.5 first:mt-0">
      <h3 className="text-sm font-bold uppercase tracking-wide text-slate-700">{title}</h3>
    </div>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: () => void }) {
  return (
    <button type="button" data-feedback="off" onClick={onChange} className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? "bg-brand-600" : "bg-slate-200"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${on ? "left-[1.375rem]" : "left-0.5"}`} />
    </button>
  );
}

function Radio({ options, value, onChange }: { options: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-6 pt-1">
      {options.map((o) => (
        <button key={o} type="button" data-feedback="off" onClick={() => onChange(o)} className="flex items-center gap-2 text-sm text-slate-700">
          <span className={`grid h-4 w-4 place-items-center rounded-full border-2 ${value === o ? "border-brand-600" : "border-slate-300"}`}>{value === o && <span className="h-2 w-2 rounded-full bg-brand-600" />}</span>
          {o}
        </button>
      ))}
    </div>
  );
}

export default function GeneralSettingsPage() {
  const { active } = useSchools();
  const { renameActiveSchool } = useAuth();
  const qc = useQueryClient();

  // A new school starts with its own name and nothing invented: the registration
  // number, contact details and address used to be sample values (and a
  // "Dev Principal") that a fresh school would save as its own.
  const defaults: GeneralSettings = {
    schoolName: active.name, schoolCode: "", board: "", regNo: "",
    email: "", phone: "", website: "",
    address: "", city: "", state: "",
    country: "India", principalName: "",
    pincode: "", latitude: "", longitude: "",
    timezone: "Asia/Kolkata (UTC +05:30)", dateFormat: "DD-MM-YYYY", language: "English",
    currency: "Indian Rupee (₹)", numberFormat: "1,23,456.78", timeFormat: "12-Hour (02:30 PM)",
    academicYear: "", sessionStartsIn: "April", terms: "2 Terms", weekStartsOn: "Monday",
    workingDays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], classTiming: "08:30 AM - 02:30 PM",
    attendanceType: "Daily", resultFormat: "Percentage", passingMarks: "33", passingGrade: "D",
    primaryColor: "#6C4BFF", secondaryColor: "#10B981", letterhead: "Default Letterhead",
    idCard: "Default ID Card", certificate: "Academic Certificate", showOnDocs: true,
    logoUrl: "", logoName: "",
  };

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["setting", "general"],
    queryFn: () => api.getSetting<Partial<GeneralSettings>>("general"),
  });

  // The current session is the academic-years table's, where promotion, fees and
  // attendance read it; this page shows it rather than keeping a second copy.
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const currentYear = (yearsQ.data?.items ?? []).find((y) => y.is_current) ?? null;

  const [form, setForm] = useState<GeneralSettings>(defaults);
  const [validationError, setValidationError] = useState("");
  // The field a refused save points at, outlined on the form (BUG-293, BUG-296).
  const [badField, setBadField] = useState("");
  const [saved, setSaved] = useState(false);
  const hydrated = useRef(false);
  // The logo is part of the saved document, not a preview that evaporates: it
  // is what the top bar and the printed letterhead show.
  const logo = form.logoUrl ? { url: form.logoUrl, name: form.logoName || "School logo" } : null;

  function onLogoPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) {
      setValidationError(`${file.name} is not an image the portal can use — choose a PNG, JPG, WEBP, GIF or SVG.`);
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setValidationError(`${file.name} is ${(file.size / 1024).toFixed(0)} KB — the logo must be under ${LOGO_MAX_BYTES / 1024} KB.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setValidationError("");
      setForm((f) => ({ ...f, logoUrl: String(reader.result ?? ""), logoName: file.name }));
    };
    reader.readAsDataURL(file);
  }

  // Seed the form once when the persisted document arrives (merge over defaults).
  useEffect(() => {
    if (!hydrated.current && data) {
      hydrated.current = true;
      if (data.value && Object.keys(data.value).length > 0) {
        setForm((f) => withCanonicalProfile({ ...f, ...data.value }));
      }
    }
  }, [data]);

  // A long form with an explicit Save: leaving it half-filled used to throw the
  // work away silently.
  const savedDoc = data?.value && Object.keys(data.value).length > 0
    ? withCanonicalProfile({ ...defaults, ...data.value }) : null;
  useUnsavedChanges(!!savedDoc && JSON.stringify(form) !== JSON.stringify(savedDoc));

  function set<K extends keyof GeneralSettings>(key: K, value: GeneralSettings[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setValidationError("");
    setBadField("");
  }
  const india = form.country === "India";
  const errFor = (k: string) => (badField === k ? validationError : undefined);
  // The pincode against India Post's directory, as Start Admission checks a family's (sheet round 10, BUG-68).
  const pinCheck = usePincodeCheck(india ? form.pincode : "", form.state, form.city);

  // "Use my current location": the browser's position, asked for only when the button is pressed.
  const [locating, setLocating] = useState(false);
  const [locNote, setLocNote] = useState("");
  function fillMyLocation() {
    setLocNote("");
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocNote("This browser cannot share its location. Type the latitude and longitude instead.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const { latitude, longitude, accuracy } = pos.coords;
        setForm((f) => ({ ...f, latitude: latitude.toFixed(6), longitude: longitude.toFixed(6) }));
        setValidationError("");
        setBadField("");
        setLocNote(`Filled in from this device, accurate to about ${Math.max(1, Math.round(accuracy))} m. Check it on the map, then Save Changes.`);
      },
      (err) => {
        setLocating(false);
        setLocNote(err.code === err.PERMISSION_DENIED
          ? "Location access was refused. Allow it for this site in the browser, or type the latitude and longitude."
          : "Could not find this device's location just now. Type the latitude and longitude instead.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }
  const located = !locationProblem(form) && !!form.latitude.trim() && !!form.longitude.trim();

  const saveMut = useMutation({
    mutationFn: async (value: GeneralSettings) => {
      await api.putSetting("general", value);
      // The name every portal shows is the school's own record, not this
      // document: a rename here was saved and never seen (BUG-302).
      const name = value.schoolName.trim();
      if (name && name !== active.name) {
        await api.updateSchool(active.id, { name, phone: value.phone || null, city: value.city || null, address: value.address || null });
        renameActiveSchool(name);
        qc.invalidateQueries({ queryKey: ["school", active.id] });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["setting", "general"] });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2200);
    },
  });

  function save(e: React.FormEvent) {
    e.preventDefault();
    // The API's own rules (app/setting_rules.py), on the whole profile at every
    // save: a profile stored before them used to save with its email, phone and
    // address still empty because nobody had touched those boxes (BUG-292 to BUG-297).
    const problem = profileFieldProblem(form);
    if (problem) {
      setBadField(problem.field);
      return setValidationError(problem.message);
    }
    // The school's pincode and map location, optional, as the API checks them (sheet round 10, BUG-68).
    const where = locationProblem(form);
    if (where) {
      setBadField(where.field);
      return setValidationError(where.message);
    }
    setBadField("");
    if (india && pinCheck.blocks) {
      setBadField("pincode");
      return setValidationError(pinCheck.text);
    }
    if (form.resultFormat === "Percentage") {
      const pm = Number(form.passingMarks);
      if (form.passingMarks === "" || Number.isNaN(pm) || pm < 0 || pm > 100) return setValidationError("Passing marks must be between 0 and 100.");
    }
    const t = parseTiming(form.classTiming);
    if (form.classTiming && (!t.start || !t.end)) return setValidationError("Give the class timing as a start and end time.");
    if (t.start && t.end && t.end <= t.start) return setValidationError("The school day has to end after it starts.");
    if (form.workingDays.length === 0) return setValidationError("Select at least one working day.");
    saveMut.mutate(form);
  }

  const checklist = [
    // Done when every required field is filled, not when the name alone is (BUG-294).
    { title: "Complete school profile", sub: missingProfile(savedDoc ?? {}).length ? `Still to fill: ${missingProfile(savedDoc ?? {}).join(", ")}` : profileFieldProblem(savedDoc ?? {})?.message ?? "Add all basic school details", icon: <Building2 className="h-5 w-5" />, done: !!savedDoc && profileFieldProblem(savedDoc) === null },
    { title: "Set academic year and terms", sub: "Configure session and terms", icon: <CalendarDays className="h-5 w-5" />, done: !!currentYear },
    { title: "Configure working days", sub: "Set week start and working days", icon: <CalendarCheck className="h-5 w-5" />, done: form.workingDays.length > 0 },
    { title: "Add branding assets", sub: "Upload logo and choose theme", icon: <Palette className="h-5 w-5" />, done: !!form.primaryColor },
    { title: "Review templates", sub: "Configure letterhead & certificates", icon: <FileText className="h-5 w-5" />, done: true },
    { title: "Save before publishing portals", sub: "Ensure all settings are saved", icon: <Globe className="h-5 w-5" />, done: !!data?.updated_at },
  ];

  if (isError) {
    return (
      <>
        <PageHeader title="General Settings" />
        <Card className="flex flex-col items-center gap-3 py-16 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-500"><AlertTriangle className="h-6 w-6" /></span>
          <p className="font-semibold text-ink-800">Couldn’t load settings</p>
          <p className="max-w-sm text-sm text-slate-500">{errMsg(error)}</p>
          <button data-feedback="off" onClick={() => refetch()} className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">Retry</button>
        </Card>
      </>
    );
  }

  return (
    <form onSubmit={save}>
      <PageHeader
        title="General Settings"
        action={
          <button data-feedback="off" type="submit" disabled={saveMut.isPending || isLoading} className={`inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white transition disabled:opacity-60 ${saved ? "bg-emerald-600" : "bg-gradient-to-r from-accent-400 to-accent-500 hover:brightness-95"}`}>
            {saveMut.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : saved ? <><Check className="h-4 w-4" /> Saved</> : <><Save className="h-4 w-4" /> Save Changes</>}
          </button>
        }
      />

      {isLoading ? (
        <Card className="flex items-center justify-center gap-3 py-20 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading settings…</Card>
      ) : (
        <Card>
          {/* School profile (top block — no band, like the reference) */}
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <Field label="School Name" req error={errFor("schoolName")}><input value={form.schoolName} onChange={(e) => set("schoolName", e.target.value)} maxLength={120} className={inp} /></Field>
            {/* Upper case, letters and digits, at least one digit (BUG-297). */}
            <Field label="School Code" req error={errFor("schoolCode")} hint={`${SCHOOL_CODE_RULE}.`}><input value={form.schoolCode} onChange={(e) => set("schoolCode", e.target.value.toUpperCase().replace(/[^A-Z0-9/-]/g, ""))} maxLength={15} placeholder="e.g. DPS01 or 12345" className={inp} /></Field>
            <Field label="Address" full req error={errFor("address")}><textarea rows={2} value={form.address} onChange={(e) => set("address", e.target.value)} maxLength={300} className={inp} /></Field>
            {/* Exactly 10 digits in India: nothing but digits can be typed (BUG-297). */}
            <Field label="Phone" req error={errFor("phone")}>{india ? (
              <input value={form.phone} onChange={(e) => set("phone", e.target.value.replace(/\D/g, "").slice(0, 10))} maxLength={10} inputMode="numeric" placeholder="10-digit number" className={inp} />
            ) : (
              <input value={form.phone} onChange={(e) => set("phone", e.target.value.replace(/[^0-9+]/g, "").replace(/(?!^)\+/g, "").slice(0, 16))} maxLength={16} inputMode="tel" placeholder="7 to 15 digits, + in front allowed" className={inp} />
            )}</Field>
            <Field label="Contact Email" req error={errFor("email")}><input type="email" value={form.email} onChange={(e) => set("email", e.target.value.trim())} maxLength={120} placeholder="office@school.edu.in" className={inp} /></Field>
            <Field label="Affiliation Board" req error={errFor("board")}><select value={form.board} onChange={(e) => set("board", e.target.value)} className={inp}><option value="">Select board…</option>{["CBSE", "ICSE", "State Board", "IB", "IGCSE"].map((b) => <option key={b}>{b}</option>)}</select></Field>
            <Field label="Registration No." error={errFor("regNo")}><input value={form.regNo} onChange={(e) => set("regNo", e.target.value)} maxLength={40} className={inp} /></Field>
            <Field label="Website" error={errFor("website")}><input value={form.website} onChange={(e) => set("website", e.target.value.trim())} maxLength={120} placeholder="www.school.edu.in" className={inp} /></Field>
            <Field label="Principal Name" req error={errFor("principalName")}><input value={form.principalName} onChange={(e) => set("principalName", e.target.value)} maxLength={80} className={inp} /></Field>
            {/* Country, then its state, then a city of that state (BUG-292, BUG-295, BUG-298, BUG-299). */}
            <Field label="Country" req error={errFor("country")}><select value={form.country} onChange={(e) => {
              const country = e.target.value;
              setForm((f) => ({
                ...f, country,
                // A state of another country does not travel with the change.
                ...(country !== f.country ? { state: "", city: "", pincode: "" } : {}),
                // Fees are billed in the country's own currency.
                ...(COUNTRY_CURRENCY[country] ? { currency: COUNTRY_CURRENCY[country]! } : {}),
              }));
              setValidationError("");
              setBadField("");
            }} className={inp}>{COUNTRIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
            {/* India: a searchable list of the 36 states and union territories (BUG-292). */}
            <Field label="State" req error={errFor("state")}>{india ? (
              <SearchSelect
                value={form.state}
                onChange={(st) => setForm((f) => ({ ...f, state: st, city: cityOptions(st).some((c) => c.value.toLowerCase() === f.city.trim().toLowerCase()) ? f.city : "" }))}
                options={STATE_OPTIONS}
                showUnlisted
                placeholder="Select state…"
                searchPlaceholder="Type to search states…"
              />
            ) : <input value={form.state} onChange={(e) => set("state", e.target.value)} maxLength={80} className={inp} />}</Field>
            {/* India: the chosen state's cities, or Other to type a town the list does not
                carry; a city of another state is refused here and by the API (BUG-292). */}
            <Field label="City" req error={errFor("city")} hint={india && form.state ? `Not listed? Choose “Other” and type it: it must be a town in ${form.state}.` : undefined}>{india ? (
              <SearchSelect
                value={form.city}
                onChange={(c) => set("city", c)}
                options={cityOptions(form.state)}
                allowCustom
                customLabel="Other (type the city)"
                disabled={!form.state}
                placeholder={form.state ? "Select city…" : "Choose the state first"}
                searchPlaceholder="Type to search cities…"
              />
            ) : <input value={form.city} onChange={(e) => set("city", e.target.value)} maxLength={80} placeholder="City" className={inp} />}</Field>
            {/* The school's own pincode and map location, both optional: the Admissions catchment map
                measures every family's distance from them (sheet round 10, BUG-68). */}
            {india && (
              <Field label="Pincode" error={errFor("pincode")} hint={pinCheck.text ? undefined : "6 digits. Optional: places the school on the catchment map when no map location is set."}>
                <input value={form.pincode} onChange={(e) => set("pincode", e.target.value.replace(/\D/g, "").slice(0, 6))} maxLength={6} inputMode="numeric" placeholder="e.g. 110001" aria-label="Pincode" className={inp} />
                {!errFor("pincode") && <PinNote check={pinCheck} />}
              </Field>
            )}
            <Field label="Map Location" full error={errFor("latitude") ?? errFor("longitude")}
              hint="Optional. The school gate as latitude and longitude, used for exact distances on the Admissions catchment map. Press Use my current location while at the school, or copy the two numbers from a map (right-click the gate on Google Maps).">
              <div className="flex flex-wrap items-center gap-2">
                <input value={form.latitude} onChange={(e) => set("latitude", e.target.value.replace(/[^0-9.+-]/g, "").slice(0, 12))} inputMode="decimal" placeholder="Latitude, e.g. 28.613900" aria-label="Latitude" className={`${inp} sm:w-52`} />
                <input value={form.longitude} onChange={(e) => set("longitude", e.target.value.replace(/[^0-9.+-]/g, "").slice(0, 12))} inputMode="decimal" placeholder="Longitude, e.g. 77.209000" aria-label="Longitude" className={`${inp} sm:w-52`} />
                <button type="button" data-feedback="off" onClick={fillMyLocation} disabled={locating} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-brand-600 transition hover:bg-slate-50 disabled:opacity-60">
                  {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" />} Use my current location
                </button>
                {located && (
                  <a href={`https://www.openstreetmap.org/?mlat=${encodeURIComponent(form.latitude.trim())}&mlon=${encodeURIComponent(form.longitude.trim())}#map=17/${encodeURIComponent(form.latitude.trim())}/${encodeURIComponent(form.longitude.trim())}`}
                    target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">
                    <MapPin className="h-3.5 w-3.5" /> Check on the map
                  </a>
                )}
              </div>
              {locNote && <p className="mt-1 text-xs text-slate-500" role="status">{locNote}</p>}
            </Field>
            <Field label="School Logo" full>
              <div className="flex items-center gap-3">
                <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white text-brand-600">
                  {logo ? <img loading="lazy" decoding="async" src={logo.url} alt="School logo" className="h-full w-full object-cover" /> : <GraduationCap className="h-6 w-6" />}
                </span>
                <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-brand-600 transition hover:bg-slate-50"><Upload className="h-4 w-4" /> {logo ? "Change Logo" : "Upload Logo"}<input type="file" accept="image/*" className="hidden" onChange={onLogoPick} /></label>
                {logo && <span className="max-w-[160px] truncate text-xs text-slate-500" title={logo.name}>{logo.name}</span>}
                <button type="button" data-feedback="off" onClick={() => setForm((f) => ({ ...f, logoUrl: "", logoName: "" }))} disabled={!logo} className="grid h-10 w-10 place-items-center rounded-xl border border-slate-200 text-slate-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-400"><Trash2 className="h-4 w-4" /></button>
              </div>
            </Field>
          </div>

          {/* LOCALIZATION */}
          <Band title="Localization" />
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Timezone"><select value={form.timezone} onChange={(e) => set("timezone", e.target.value)} className={inp}><option>Asia/Kolkata (UTC +05:30)</option><option>Asia/Dubai (UTC +04:00)</option><option>Asia/Singapore (UTC +08:00)</option></select></Field>
            <Field label="Date Format"><select value={form.dateFormat} onChange={(e) => set("dateFormat", e.target.value)} className={inp}>{["DD-MM-YYYY", "MM-DD-YYYY", "YYYY-MM-DD", "DD MMM YYYY"].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Language"><select value={form.language} onChange={(e) => set("language", e.target.value)} className={inp}>{["English", "Hindi", "Marathi", "Tamil"].map((c) => <option key={c}>{c}</option>)}</select></Field>
            {/* The country's own currency, filled in from it; chosen only for a country not listed (BUG-300). */}
            <Field label="Currency" hint={COUNTRY_CURRENCY[form.country] ? `Set from the country (${form.country}).` : undefined}>{COUNTRY_CURRENCY[form.country] ? (
              <div className={`${inp} bg-slate-50 text-ink-800`} aria-readonly="true">{COUNTRY_CURRENCY[form.country]}</div>
            ) : (
              <select value={form.currency} onChange={(e) => set("currency", e.target.value)} className={inp}>{(CURRENCIES.includes(form.currency) ? CURRENCIES : [form.currency, ...CURRENCIES]).map((c) => <option key={c}>{c}</option>)}</select>
            )}</Field>
            <Field label="Number Format"><select value={form.numberFormat} onChange={(e) => set("numberFormat", e.target.value)} className={inp}>{["1,23,456.78", "123,456.78", "123456.78"].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Time Format"><select value={form.timeFormat} onChange={(e) => set("timeFormat", e.target.value)} className={inp}>{["12-Hour (02:30 PM)", "24-Hour (14:30)"].map((c) => <option key={c}>{c}</option>)}</select></Field>
          </div>

          {/* ACADEMIC CONFIGURATION */}
          <Band title="Academic Configuration" />
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Current Academic Year">
              <div className={`${inp} flex items-center justify-between bg-slate-50`}>
                <span className={currentYear ? "text-ink-800" : "text-slate-400"}>
                  {yearsQ.isLoading ? "Loading…" : yearsQ.isError ? "Couldn't load sessions" : currentYear?.name ?? "No current session"}
                </span>
                <Link href="/setup/academic-year" className="text-xs font-semibold text-brand-700 hover:underline">Change</Link>
              </div>
            </Field>
            <Field label="Session Starts In"><select value={form.sessionStartsIn} onChange={(e) => set("sessionStartsIn", e.target.value)} className={inp}>{["January", "April", "June", "July"].map((m) => <option key={m}>{m}</option>)}</select></Field>
            <Field label="Number of Terms"><select value={form.terms} onChange={(e) => set("terms", e.target.value)} className={inp}>{["2 Terms", "3 Terms", "4 Terms"].map((m) => <option key={m}>{m}</option>)}</select></Field>
            <Field label="Week Starts On"><select value={form.weekStartsOn} onChange={(e) => set("weekStartsOn", e.target.value)} className={inp}>{["Monday", "Sunday"].map((m) => <option key={m}>{m}</option>)}</select></Field>
            {/* Two time pickers (hour, minute, AM/PM lists), nothing typed (BUG-300). */}
            <Field label="Default Class Timing" full>
              <div className="flex flex-wrap items-center gap-2">
                <Clock className="h-4 w-4 shrink-0 text-slate-400" />
                <TimeSelect label="Day starts" value={parseTiming(form.classTiming).start} onChange={(t) => set("classTiming", formatTiming(t, parseTiming(form.classTiming).end || t))} />
                <span className="text-xs text-slate-400">to</span>
                <TimeSelect label="Day ends" value={parseTiming(form.classTiming).end} onChange={(t) => set("classTiming", formatTiming(parseTiming(form.classTiming).start || t, t))} />
              </div>
            </Field>
            <Field label="Working Days" full>
              <div className="flex flex-wrap gap-2">
                {WORK_DAYS.map((d) => {
                  const on = form.workingDays.includes(d);
                  return <button type="button" key={d} data-feedback="off" onClick={() => set("workingDays", on ? form.workingDays.filter((x) => x !== d) : [...form.workingDays, d])} className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${on ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "border border-slate-200 text-ink-700 hover:bg-slate-50"}`}>{d}</button>;
                })}
              </div>
            </Field>
            <Field label="Attendance Type"><Radio options={["Daily", "Period-wise"]} value={form.attendanceType} onChange={(v) => set("attendanceType", v)} /></Field>
            {/* The result format first, then the pass line in that format (BUG-301). */}
            <Field label="Result Format"><Radio options={["Percentage", "Grade"]} value={form.resultFormat} onChange={(v) => set("resultFormat", v)} /></Field>
            {form.resultFormat === "Grade" ? (
              <Field label="Passing Grade"><select value={form.passingGrade} onChange={(e) => set("passingGrade", e.target.value)} className={inp}>{["A", "B", "C", "D", "E"].map((g) => <option key={g}>{g}</option>)}</select></Field>
            ) : (
              <Field label="Passing Marks (%)"><input value={form.passingMarks} onChange={(e) => set("passingMarks", e.target.value.replace(/[^0-9]/g, "").slice(0, 3))} type="number" min={0} max={100} inputMode="numeric" className={inp} /></Field>
            )}
          </div>

          {/* BRANDING & DOCUMENTS */}
          <Band title="Branding &amp; Documents" />
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Primary Theme Color">
              <div className="flex items-center gap-2">
                <input type="color" value={form.primaryColor} onChange={(e) => set("primaryColor", e.target.value)} className="h-10 w-11 shrink-0 cursor-pointer rounded-lg border border-slate-200 bg-white p-1" />
                <input value={form.primaryColor.toUpperCase()} onChange={(e) => set("primaryColor", e.target.value)} className={inp} />
              </div>
            </Field>
            <Field label="Secondary Color">
              <div className="flex items-center gap-2">
                <input type="color" value={form.secondaryColor} onChange={(e) => set("secondaryColor", e.target.value)} className="h-10 w-11 shrink-0 cursor-pointer rounded-lg border border-slate-200 bg-white p-1" />
                <input value={form.secondaryColor.toUpperCase()} onChange={(e) => set("secondaryColor", e.target.value)} className={inp} />
              </div>
            </Field>
            <Field label="Letterhead Template"><select value={form.letterhead} onChange={(e) => set("letterhead", e.target.value)} className={inp}>{["Default Letterhead", "Minimal", "Formal Crest"].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="ID Card Template"><select value={form.idCard} onChange={(e) => set("idCard", e.target.value)} className={inp}>{["Default ID Card", "Vertical", "Landscape"].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Certificate Template"><select value={form.certificate} onChange={(e) => set("certificate", e.target.value)} className={inp}>{["Academic Certificate", "Merit", "Participation"].map((c) => <option key={c}>{c}</option>)}</select></Field>
          </div>
          <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-sm text-slate-700">
            <Toggle on={form.showOnDocs} onChange={() => set("showOnDocs", !form.showOnDocs)} />
            Show logo &amp; branding on all printable documents
          </label>

          {(validationError || saveMut.isError) && (
            <p className="mt-6 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-600">{validationError || errMsg(saveMut.error)}</p>
          )}
          <div className="mt-6 flex items-start gap-2.5 rounded-xl bg-blue-50 px-4 py-3 text-sm text-blue-700">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            These settings apply across the system and all portals. Review carefully, then click Save Changes.
          </div>

          {/* Bottom Save (mirrors the header action) */}
          <div className="mt-6 flex justify-end border-t border-slate-100 pt-5">
            <button data-feedback="off" type="submit" disabled={saveMut.isPending} className={`inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white transition disabled:opacity-60 ${saved ? "bg-emerald-600" : "bg-gradient-to-r from-accent-400 to-accent-500 hover:brightness-95"}`}>
              {saveMut.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : saved ? <><Check className="h-4 w-4" /> Saved</> : <><Save className="h-4 w-4" /> Save Changes</>}
            </button>
          </div>
        </Card>
      )}
    </form>
  );
}
