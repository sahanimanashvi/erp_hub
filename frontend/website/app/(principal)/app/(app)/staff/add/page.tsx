"use client";

import { useRef, useState } from "react";
import Link from "@principal/link";
import { useRouter } from "@principal/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { CustomFieldInputs, customFieldErrors } from "@skolar/ui";
import { ArrowLeft, Plus, Save, Trash2, Upload, User, Briefcase, FileText, Loader2, ChevronDown, Eye, EyeOff, ListChecks, Phone } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { PageHeader } from "@principal/components/ui";
import { PhoneInput, isIndianPhone, LoginCredentialsModal } from "@principal/components/forms";
import {
  EMPTY, ROLES, accessForDesignation, accessForRole, loginRoleFor, LOGIN_ROLE_HINT, toCreatePayload, GENDERS, missingCustom, useSeedStaffCustom, useStaffCustomFields, joiningDateProblem, JoiningDateInput,
  type TeacherFormValue,
} from "../AddTeacherForm";
import { fileToDataUrl } from "@principal/components/PhotoPicker";
import { useDepartmentNames, useDesignationNames } from "@principal/lib/staff-masters";
import { useAuth } from "@principal/lib/auth";

// Photo rules: an image (JPG/PNG/WebP…) of at most 5 MB. It is downscaled and
// stored on the profile as a data URL (see PhotoPicker), so the cap is about
// what the browser can decode, not what the DB stores.
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const BLOOD = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];
// The documents a school collects from a teacher / employee at joining.
const EMPLOYEE_DOCS = [
  "Aadhaar Card",
  "PAN Card",
  "Resume / CV",
  "Educational Qualification Certificate",
  "Experience / Relieving Letter",
  "Passport-size Photograph",
  "Address Proof",
  "Bank Passbook / Cancelled Cheque",
  "Police Verification Certificate",
];

// Same mapping as the staff list uses to pick a login role from the form's role label.
const mapRole = (r: string) => {
  const s = (r || "").toLowerCase();
  if (s.includes("account")) return "accountant";
  if (s.includes("hr") || s.includes("human")) return "hr";
  if (s.includes("teacher") || s.includes("faculty")) return "teacher";
  return "staff";
};

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-red-500"> *</span>}</label>;
}
function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Card({ title, icon, back, children }: { title: string; icon: React.ReactNode; back?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex items-center gap-3">
        {back}
        <h2 className="flex items-center gap-2 text-base font-bold text-ink-900">{icon}{title}</h2>
      </div>
      {children}
    </section>
  );
}

/** The latest date of birth an employee can have: 18 years before today. */
const dobMax = (() => { const d = new Date(); return `${d.getFullYear() - 18}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();

export default function AddEmployeePage() {
  const router = useRouter();
  // Creating the login is the principal's (tenancy checks the role); an employee
  // here through an office module adds the record, and the principal the login.
  const { activeSchool } = useAuth();
  const isHead = activeSchool?.role === "principal" || activeSchool?.role === "superadmin";
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [v, setV] = useState<TeacherFormValue>({ ...EMPTY });
  const DEPARTMENTS = useDepartmentNames();
  const DESIGNATIONS = useDesignationNames();
  // Role is picked here now (sheet round 11, BUG-06); until it is picked by
  // hand it follows the designation, as the access did before (SET-007).
  const rolePicked = useRef(false);
  function pickDesignation(x: string) {
    setV((p) => ({ ...p, designation: x, ...(rolePicked.current ? {} : { role: accessForDesignation(x)?.role ?? EMPTY.role }) }));
    setErr("");
  }
  const [photoErr, setPhotoErr] = useState("");
  async function pickPhoto(f: File | undefined) {
    if (!f) return;
    setPhotoErr("");
    if (!f.type.startsWith("image/")) { setPhotoErr(`“${f.name}” is not an image — upload a JPG or PNG photo.`); return; }
    if (f.size > PHOTO_MAX_BYTES) { setPhotoErr(`That image is ${(f.size / 1024 / 1024).toFixed(1)} MB — the limit is 5 MB.`); return; }
    try { set("photoUrl", await fileToDataUrl(f)); }
    catch { setPhotoErr("Could not read that image. Try a different JPG or PNG."); }
  }
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [workedBefore, setWorkedBefore] = useState("");
  const [err, setErr] = useState("");
  const [docFiles, setDocFiles] = useState<Record<string, string>>({});
  const [creds, setCreds] = useState<{ email: string; password: string | null; emailed: boolean } | null>(null);
  // The login an earlier Save created, kept until the employee record is saved too.
  const provisioned = useRef<{ user_id: string; email: string; temp_password: string | null; emailed: boolean } | null>(null);
  // The school's own staff fields (Setup → Custom Fields). The API validates
  // them on this save, so they are collected here and sent as profile.custom
  // (toCreatePayload) — a required one no longer fails the save unseen.
  const customQ = useStaffCustomFields();
  useSeedStaffCustom(customQ.data, v.custom, (next) => setV((p) => ({ ...p, custom: next })));
  const [customErrors, setCustomErrors] = useState<Record<string, string>>({});
  // Same readable shape the server generates (Maple@4821), so a principal-set
  // password and an auto one are indistinguishable to the employee.
  function generatePassword() {
    const words = ["Cedar", "Maple", "Willow", "Aspen", "Birch", "Cypress", "Juniper", "Laurel", "Orchid", "Sage"];
    const pick = words[Math.floor(Math.random() * words.length)];
    setPassword(`${pick}@${1000 + Math.floor(Math.random() * 9000)}`);
    setShowPw(true);
  }
  // Checks this school's own employees. A login can also belong to another school,
  // which this screen cannot see, so a free answer still ends with "on save".
  const [checking, setChecking] = useState(false);
  async function checkAvail() {
    const name = username.trim().toLowerCase();
    const email = v.email.trim().toLowerCase();
    if (!name && !email) { setErr("Enter a user name or email first."); return; }
    setChecking(true);
    try {
      const staff = (await api.staff()).items;
      // Sign-in is by email, so a user name that is someone's email is just as taken.
      const wanted = [name, email].filter(Boolean);
      const emailTaken = staff.find((s) => wanted.includes((s.email ?? "").toLowerCase()));
      const nameTaken = staff.find((s) => wanted.includes(String((s.profile as { username?: unknown } | null)?.username ?? "").toLowerCase()));
      if (emailTaken) setErr(`That email is already used by ${emailTaken.first_name} ${emailTaken.last_name ?? ""}`.trim() + ".");
      else if (nameTaken) setErr(`That user name is already used by ${nameTaken.first_name} ${nameTaken.last_name ?? ""}`.trim() + ".");
      else notify("Not in use at this school. Other schools' logins are checked on save.");
    } catch {
      setErr("Could not check just now. Try again, or save: duplicate emails are rejected on save.");
    } finally {
      setChecking(false);
    }
  }
  const set = <K extends keyof TeacherFormValue>(k: K, val: TeacherFormValue[K]) => { setV((p) => ({ ...p, [k]: val })); setErr(""); };

  const save = useMutation({
    mutationFn: async () => {
      const wantsLogin = isHead && v.enableLogin && !!v.email.trim();
      // The Role picked decides the access: category, permission profile and
      // the login's role (sheet round 11, BUG-06; it follows the designation
      // until picked, SET-007).
      const f = { ...v, ...accessForRole(v.role) };
      // Credential-uniqueness gate first (409 → "already exists") before creating the
      // record. The backend generates a temp password and emails the credentials.
      let prov: { user_id: string; email: string; temp_password: string | null; emailed: boolean } | null = null;
      // A login made by an earlier attempt whose employee record was then
      // refused is reused: asking again answered "already exists", so after one
      // refused save the form could never be saved at all.
      const earlier = provisioned.current;
      if (wantsLogin && earlier && earlier.email.toLowerCase() === v.email.trim().toLowerCase()) {
        prov = earlier;
      } else if (wantsLogin) {
        // A password typed (or generated) here wins; blank lets the server make one.
        prov = await api.provisionMemberLogin({
          email: v.email.trim(), full_name: v.fullName.trim(),
          // ROLE decides the login's role; Designation is only the fallback.
          // This was the other way round, and Designation is a free-text list
          // the school maintains — so a new teacher picked Role = Teacher, the
          // form mapped her Designation ("administrator") instead, and the
          // login was created as `staff`, which is not scoped to a teacher's
          // own sections. Resetting a password already read Role first; the two
          // now agree.
          role: mapRole(f.role || f.designation),
          ...(password.trim() ? { password: password.trim() } : {}),
        });
        provisioned.current = prov;
      }
      const tempPw = prov?.temp_password ?? null;
      // Carry the chosen username + provisioned login onto the profile so the
      // roster's "Login Details" can show the credentials (sign-in is by email).
      // Link the staff record to the login user so the Staff portal can resolve
      // this employee's designation and gate their modules accordingly.
      const payload = toCreatePayload(f);
      // The record keeps WHO signs in, not what with. The password was stored
      // in clear text in this JSON and handed back by Login details, and since
      // auth keeps only a hash, that copy was the one place it existed in the
      // clear. It is shown once, on this screen, when it is created.
      const body = { ...payload, user_id: prov?.user_id ?? null, profile: { ...payload.profile, username: username.trim() || v.email.trim(), loginEmail: wantsLogin ? v.email.trim() : null, workedBefore: workedBefore || null } };
      await api.createStaff(body);
      provisioned.current = null;
      return prov;
    },
    onSuccess: (prov) => {
      // Reload the Employee Search list (global 60s staleTime would otherwise show a stale roster).
      qc.invalidateQueries({ queryKey: ["staff"] });
      if (prov) {
        // Show the generated User ID + password so the principal can hand them over.
        setCreds({ email: prov.email, password: prov.temp_password, emailed: prov.emailed });
      } else {
        notify(!isHead && v.enableLogin && v.email.trim() ? "Employee added. Only the principal can create their login." : "Employee added ✓");
        setTimeout(() => router.push("/staff"), 650);
      }
    },
    onError: (e) => {
      // A rejected custom field is shown on its own input, not only as one line.
      const fields = customFieldErrors(e);
      setCustomErrors(fields);
      const why = Object.keys(fields).length ? "Check the highlighted fields under Additional Information." : e instanceof Error ? e.message : "Could not save employee";
      // The login is made before the record; when only the record was refused,
      // say so, so the error is not read as nothing having been saved.
      const p = provisioned.current;
      setErr(p ? `${why} The employee was not saved. Their login (${p.email}) is ready and will be used when you save again.` : `${why} The employee was not saved.`);
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!v.fullName.trim()) return setErr("Name is required.");
    if (!v.email.trim()) return setErr("Email is required.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return setErr("Enter a valid email address.");
    if (!isIndianPhone(v.contact)) return setErr("Enter a valid 10-digit Indian mobile number.");
    if (v.emergencyContact.trim() && !isIndianPhone(v.emergencyContact)) return setErr("The emergency contact's phone must be a valid 10-digit Indian mobile.");
    if ((v.emergencyName.trim() || v.emergencyRelation.trim()) && !v.emergencyContact.trim()) return setErr("Add the emergency contact's phone number, or clear their name and relation.");
    if (!v.designation.trim()) return setErr("Designation is required.");
    if (!v.department.trim()) return setErr("Department is required.");
    if (!v.role.trim()) return setErr("Select a role.");
    if (!v.joiningDate) return setErr("Joining date is required.");
    { const why = joiningDateProblem(v.joiningDate, v.dob, v.joinedEarlier); if (why) return setErr(why); }
    // The server's own minimum, checked here so the answer arrives in this
    // form's words. A short password reached /members and came back as
    // "password: String should have at least 6 characters" — the server's raw
    // text, shown at the top of a long form whose password box is most of a
    // screen further down, which says neither what is wrong nor where.
    if (password.trim() && password.trim().length < 6)
      return setErr(`The password needs at least 6 characters — this one has ${password.trim().length}.`);
    const missing = missingCustom(customQ.data, v.custom);
    if (Object.keys(missing).length) {
      setCustomErrors(missing);
      return setErr("Fill in the highlighted fields under Additional Information.");
    }
    save.mutate();
  }

  const addExp = () => set("workExperience", [...v.workExperience, { employer: "", role: "", years: "" }]);
  const setExp = (i: number, k: "employer" | "role" | "years", val: string) =>
    set("workExperience", v.workExperience.map((x, j) => (j === i ? { ...x, [k]: val } : x)));
  const delExp = (i: number) => set("workExperience", v.workExperience.filter((_, j) => j !== i));

  // Attach a file against a named document type (one file per document). Read it
  // into a self-contained data URL so the actual file is stored on the record and
  // the principal can view it later — not just its name.
  const uploadDoc = (docType: string, files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { notify("File too large — max 2MB."); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      setDocFiles((m) => ({ ...m, [docType]: file.name }));
      setV((p) => ({ ...p, documents: [...p.documents.filter((d) => d.name !== docType), { name: docType, type: file.type, url }] }));
      setErr("");
    };
    reader.readAsDataURL(file);
  };
  const removeDoc = (docType: string) => {
    setDocFiles((m) => { const n = { ...m }; delete n[docType]; return n; });
    set("documents", v.documents.filter((d) => d.name !== docType));
  };

  return (
    <div className="w-full">
      {/* PageTitle alone renders nothing where it sits - it hands the heading
          to the top bar - so the line that says what this form does, and that
          names the "Enable login" tick below, comes from PageHeader. */}
      <PageHeader title="Add Staff" subtitle={'Create a staff record - turn on "Enable login" to email them credentials.'} />

      <form onSubmit={submit} className="space-y-5">
        <Card
          title="Employee"
          icon={<User className="h-4 w-4 text-brand-600" />}
          back={<Link href="/staff" aria-label="Back to employees" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-ink-800"><ArrowLeft className="h-4 w-4" /></Link>}
        >
          <div className="grid gap-5 lg:grid-cols-[220px_1fr]">
            {/* photo */}
            <div>
              <div className="grid aspect-square w-full max-w-[220px] place-items-center rounded-2xl border border-slate-200 bg-slate-50 text-slate-300">
                {v.photoUrl ? <img src={v.photoUrl} alt="" className="h-full w-full rounded-2xl object-cover" /> : <User className="h-20 w-20" />}
              </div>
              <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-200 py-2 text-sm font-semibold text-ink-700 transition hover:bg-slate-50">
                <Upload className="h-4 w-4" /> Photo
                <input type="file" accept="image/*" hidden data-testid="photo-input" onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              {photoErr ? <p className="mt-2 text-xs font-semibold text-red-600" role="alert" data-testid="photo-error">{photoErr}</p> : <p className="mt-2 text-xs text-slate-400">JPG or PNG, up to 5 MB.</p>}
            </div>
            {/* fields */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Lbl req>Name</Lbl><input value={v.fullName} onChange={(e) => set("fullName", e.target.value)} placeholder="Enter Name" className={inp} /></div>
              <div><Lbl req>Phone</Lbl><PhoneInput value={v.contact} onChange={(x) => set("contact", x)} /></div>
              <div><Lbl req>Email</Lbl><input type="email" value={v.email} onChange={(e) => set("email", e.target.value)} placeholder="Enter Email" className={inp} /></div>
              <div><Lbl>City</Lbl><input value={v.city} onChange={(e) => set("city", e.target.value)} placeholder="Enter City" className={inp} /></div>
              <div><Lbl>Address</Lbl><textarea value={v.address} onChange={(e) => set("address", e.target.value)} placeholder="Enter Address" rows={2} className={inp} /></div>
              <div><Lbl>Permanent Address</Lbl><textarea value={v.permanentAddress} onChange={(e) => set("permanentAddress", e.target.value)} placeholder="Enter Permanent Address" rows={2} className={inp} /></div>
              <div>
                <Lbl req>Joining Date</Lbl>
                <JoiningDateInput value={v.joiningDate} dob={v.dob} joinedEarlier={v.joinedEarlier} className={inp}
                  onChange={(x) => set("joiningDate", x)} onJoinedEarlier={(x) => set("joinedEarlier", x)} />
              </div>
              <div><Lbl>Employee Code</Lbl><input value={v.employeeId} onChange={(e) => set("employeeId", e.target.value)} placeholder="Enter Employee Code" className={inp} /></div>
              <div><Lbl req>Select Department</Lbl><Sel value={v.department} onChange={(x) => set("department", x)} options={DEPARTMENTS} placeholder="Select…" /></div>
              <div><Lbl req>Select Designation</Lbl><Sel value={v.designation} onChange={pickDesignation} options={DESIGNATIONS} placeholder="Select…" /></div>
              {/* The roles the Edit Employee form offers; each signs in with one
                  of the school's staff logins (loginRoleFor). */}
              <div>
                <Lbl req>Select Role</Lbl>
                <Sel value={v.role} onChange={(x) => { rolePicked.current = true; set("role", x); }} options={ROLES} placeholder="Select…" />
                {v.role && <p data-testid="role-hint" className="mt-1 text-xs text-slate-500">{LOGIN_ROLE_HINT[loginRoleFor(v.role)]}</p>}
              </div>
              <div><Lbl>Father&apos;s Name</Lbl><input value={v.fatherName} onChange={(e) => set("fatherName", e.target.value)} placeholder="Enter Father's Name" className={inp} /></div>
              <div><Lbl>{/^m/i.test(v.gender) ? "Wife's Name" : /^f/i.test(v.gender) ? "Husband's Name" : "Spouse's Name"}</Lbl><input value={v.husbandName} onChange={(e) => set("husbandName", e.target.value)} placeholder="Enter spouse's name" className={inp} /></div>
              <div><Lbl>Reporting To</Lbl><input value={v.reportingTo} onChange={(e) => set("reportingTo", e.target.value)} placeholder="Enter Reporting To" className={inp} /></div>
              <div><Lbl>Blood Group</Lbl><Sel value={v.bloodGroup} onChange={(x) => set("bloodGroup", x)} options={BLOOD} placeholder="Select…" /></div>
              <div><Lbl>RFID Card Number</Lbl><input value={v.rfid} onChange={(e) => set("rfid", e.target.value)} placeholder="Enter RFID Number" className={inp} /></div>
              <div><Lbl>Gender</Lbl><Sel value={v.gender} onChange={(x) => set("gender", x)} options={GENDERS} placeholder="Select…" /></div>
              {/* With a date of birth the joining date is also kept on or after the 18th birthday. */}
              <div><Lbl>Date of Birth</Lbl><input type="date" data-testid="dob" value={v.dob} max={dobMax} onChange={(e) => set("dob", e.target.value)} className={inp} /></div>
              <div className="sm:col-span-2"><Lbl>Qualification</Lbl><input value={v.qualification} onChange={(e) => set("qualification", e.target.value)} placeholder="Enter Qualification" className={inp} /></div>
            </div>
          </div>
        </Card>

        <Card title="Emergency Contact" icon={<Phone className="h-4 w-4 text-brand-600" />}>
          <div className="grid gap-4 sm:grid-cols-3">
            <div><Lbl>Contact Name</Lbl><input value={v.emergencyName} onChange={(e) => set("emergencyName", e.target.value)} placeholder="Who to call" className={inp} /></div>
            <div><Lbl>Relation</Lbl><input value={v.emergencyRelation} onChange={(e) => set("emergencyRelation", e.target.value)} placeholder="e.g. Spouse, Parent" className={inp} /></div>
            <div><Lbl>Phone</Lbl><PhoneInput value={v.emergencyContact} onChange={(x) => set("emergencyContact", x)} placeholder="10-digit mobile" /></div>
          </div>
          <p className="mt-2 text-xs text-slate-400">Optional. Printed on the back of the staff ID card.</p>
        </Card>

        <Card title="Work Experience Information" icon={<Briefcase className="h-4 w-4 text-brand-600" />}>
          <div className="space-y-3">
            <div className="max-w-xs">
              <Lbl>Has the employee worked before?</Lbl>
              <Sel value={workedBefore} onChange={setWorkedBefore} options={["Yes", "No"]} placeholder="Select…" />
            </div>
            {workedBefore === "No" && <p className="text-sm text-slate-400">No prior experience — you can skip the rows below.</p>}
            {v.workExperience.map((x, i) => (
              <div key={i} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
                <div><Lbl>Employer</Lbl><input value={x.employer} onChange={(e) => setExp(i, "employer", e.target.value)} placeholder="Previous Employer Name" className={inp} /></div>
                <div><Lbl>Role</Lbl><input value={x.role} onChange={(e) => setExp(i, "role", e.target.value)} placeholder="Enter Role" className={inp} /></div>
                <div><Lbl>Total Experience</Lbl><input value={x.years} onChange={(e) => setExp(i, "years", e.target.value)} placeholder="Enter Total Experience" className={inp} /></div>
                <button type="button" onClick={() => delExp(i)} className="grid h-11 w-11 place-items-center rounded-xl border border-slate-200 text-slate-400 transition hover:border-red-300 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
              </div>
            ))}
            <button type="button" onClick={addExp} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Add Experience</button>
          </div>
        </Card>

        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-1 flex items-center gap-2 text-base font-bold text-ink-900"><FileText className="h-4 w-4 text-brand-600" /> Employee Documents</h2>
          <p className="mb-4 text-xs text-slate-400">Upload each document below — PDF, DOC or JPEG, max 2MB each.</p>
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-2.5">Document Name</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">File</th><th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {EMPLOYEE_DOCS.map((doc) => {
                  const uploaded = v.documents.some((d) => d.name === doc);
                  const fname = docFiles[doc];
                  return (
                    <tr key={doc} className="border-b border-slate-50 last:border-0">
                      <td className="px-4 py-2.5 font-medium text-slate-700">{doc}</td>
                      <td className="px-4 py-2.5">
                        {uploaded
                          ? <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">Uploaded</span>
                          : <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">Pending</span>}
                      </td>
                      <td className="px-4 py-2.5">
                        {(() => { const d = v.documents.find((x) => x.name === doc); return d?.url
                          ? <a href={d.url} download={fname ?? doc} target="_blank" rel="noreferrer" className="text-sm font-semibold text-brand-600 hover:underline">{fname ?? "View"}</a>
                          : <span className="text-slate-500">{fname ?? "—"}</span>; })()}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {uploaded ? (
                          <button type="button" onClick={() => removeDoc(doc)} className="ml-auto grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                        ) : (
                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-100">
                            <Upload className="h-3.5 w-3.5" /> Upload
                            <input type="file" accept=".pdf,.doc,.docx,image/jpeg" hidden onChange={(e) => uploadDoc(doc, e.target.files)} />
                          </label>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {(customQ.data ?? []).some((d) => d.active) && (
          <Card title="Additional Information" icon={<ListChecks className="h-4 w-4 text-brand-600" />}>
            <CustomFieldInputs
              fields={customQ.data ?? []}
              values={v.custom}
              onChange={(next) => { set("custom", next); setCustomErrors({}); }}
              errors={customErrors}
              disabled={save.isPending}
            />
          </Card>
        )}

        <Card title="Login Details" icon={<User className="h-4 w-4 text-brand-600" />}>
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <Lbl>User Name</Lbl>
              <div className="flex gap-2">
                <input value={username} onChange={(e) => { setUsername(e.target.value); setErr(""); }} placeholder="Enter User Name" className={inp} />
                <button type="button" onClick={checkAvail} disabled={checking} className="disabled:opacity-60 shrink-0 rounded-xl border border-brand-200 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100">Check Availability</button>
              </div>
              <p className="mt-1 text-xs text-slate-400">Optional: sign-in is by email, and the email is used when this is left blank.</p>
            </div>
            <div>
              <Lbl>Password</Lbl>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input type={showPw ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Auto-generated &amp; emailed" className={`${inp} pr-11`} />
                  <button type="button" onClick={() => setShowPw((s) => !s)} title={showPw ? "Hide password" : "Show password"} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition hover:text-ink-700">
                    {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <button type="button" onClick={generatePassword} className="shrink-0 rounded-xl border border-brand-200 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100">Generate</button>
              </div>
              <p className="mt-1 text-xs text-slate-400">Whatever is set here becomes the employee&apos;s password and is shown under the key icon in All Staff. Leave blank to have one generated and emailed.</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-6">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input type="checkbox" checked={v.sendInvite} onChange={(e) => set("sendInvite", e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Send Email
            </label>
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input type="checkbox" checked={v.enableLogin} onChange={(e) => set("enableLogin", e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Enable login
            </label>
            <span className="text-xs text-slate-400">One credential per email — duplicates are rejected with “already exists”.</span>
          </div>
        </Card>

        {err && <p className="text-sm font-semibold text-red-600">{err}</p>}

        <div className="flex items-center justify-end gap-3 pb-4">
          <Link href="/staff" className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold leading-[2.75rem] text-slate-700 transition hover:bg-slate-50">Cancel</Link>
          <button type="submit" disabled={save.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save Employee
          </button>
        </div>
      </form>
      {creds && (
        <LoginCredentialsModal
          title="Employee login created"
          name={v.fullName.trim()}
          subtitle={v.designation || undefined}
          email={creds.email}
          password={creds.password ?? undefined}
          existingLogin={!creds.password}
          emailed={creds.password ? creds.emailed : null}
          onClose={() => { setCreds(null); router.push("/staff"); }}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
