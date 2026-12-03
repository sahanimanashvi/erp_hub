"use client";

/**
 * Profile — the school's details, its logo and the principal's own password,
 * on one form. Writes the same `general` settings document Setup → General
 * does (merged over what is stored, never replacing it), and the password
 * through the same change-password call Settings uses.
 */

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ImageUp, X } from "lucide-react";
import { api } from "@skolar/api";
import { isEmailish, isIndianPhone } from "@principal/components/forms";
import { LOGO_MAX_BYTES, LOGO_TYPES } from "@principal/lib/school-branding";
import { useAuth } from "@principal/lib/auth";
import { SearchSelect } from "@principal/components/SearchSelect";
import { STATE_OPTIONS, cityOptions } from "@principal/lib/admission-options";
import { SCHOOL_CODE_RULE, profileProblem, withCanonicalProfile } from "@principal/lib/school-profile";
import { useSchools } from "@principal/lib/schools";
import { Block, Field, Notice, Select, StageFooter, errText, inputCls, useRefresh } from "./kit";

const BOARDS = ["CBSE", "ICSE", "State Board", "IB", "IGCSE"];

type Profile = {
  schoolName: string; schoolCode: string; board: string; regNo: string; principalName: string;
  address: string; city: string; state: string; country: string;
  phone: string; email: string; website: string;
  logoUrl: string; logoName: string;
};

const FIELDS: (keyof Profile)[] = ["schoolName", "schoolCode", "board", "regNo", "principalName", "address", "city", "state", "country", "phone", "email", "website", "logoUrl", "logoName"];

export function ProfileStage() {
  const { active } = useSchools();
  const { renameActiveSchool } = useAuth();
  const refresh = useRefresh();
  const q = useQuery({ queryKey: ["setting", "general"], queryFn: () => api.getSetting<Record<string, unknown>>("general") });
  const stored = (q.data?.value ?? {}) as Record<string, unknown>;

  const [form, setForm] = useState<Profile | null>(null);
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  // Renaming a school renames it for everyone in it, so a changed name is saved
  // only on a second, deliberate Save. Signed into the wrong school by mistake,
  // a principal once renamed it without any warning.
  const [renameAsked, setRenameAsked] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Hydrate once from the stored document.
  useEffect(() => {
    if (form || q.isLoading) return;
    const s = (k: keyof Profile, d = "") => String(stored[k] ?? d);
    setForm(withCanonicalProfile({
      schoolName: s("schoolName", active.name), schoolCode: s("schoolCode"), board: s("board"), regNo: s("regNo"), principalName: s("principalName"),
      address: s("address"), city: s("city"), state: s("state"), country: s("country", "India"),
      phone: s("phone"), email: s("email"), website: s("website"),
      logoUrl: s("logoUrl"), logoName: s("logoName"),
    }));
  }, [q.isLoading, form, stored, active.name]);

  if (!form) return <Notice>Loading the school profile…</Notice>;

  const set = (k: keyof Profile, v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const profileDirty = FIELDS.some((k) => String(stored[k] ?? (k === "schoolName" ? active.name : k === "country" ? "India" : "")) !== form[k]);
  const pwDirty = !!(pw.current || pw.next || pw.confirm);
  // The school's own record holds the name the portal shows everywhere; the
  // settings document only feeds the printed documents. Both must agree.
  const nameStale = form.schoolName.trim() !== active.name;

  const pickLogo = (file?: File) => {
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) return setError("The logo must be a PNG, JPG, WebP, SVG or GIF image.");
    if (file.size > LOGO_MAX_BYTES) return setError("The logo must be 512 KB or smaller.");
    const reader = new FileReader();
    reader.onload = () => setForm((f) => (f ? { ...f, logoUrl: String(reader.result ?? ""), logoName: file.name } : f));
    reader.readAsDataURL(file);
  };

  const save = async (): Promise<boolean> => {
    setError(null);
    if (!form.schoolName.trim()) return fail("Enter the school name.");
    if (form.email && !isEmailish(form.email)) return fail("Enter a valid email address.");
    if (form.phone && !isIndianPhone(form.phone)) return fail("Enter a 10-digit mobile number.");
    // The API's profile rules (app/setting_rules.py): required fields on a first
    // save, then what changes; a city of another state is refused (BUG-292 to BUG-297).
    const why = profileProblem({ ...stored, ...form }, stored);
    if (why) return fail(why);
    const newName = form.schoolName.trim();
    if (active.name && newName !== active.name && renameAsked !== newName) {
      setRenameAsked(newName);
      return false;
    }
    if (pwDirty) {
      if (!pw.current) return fail("Enter the one-time password you were given.");
      if (pw.next.length < 8) return fail("The new password must be at least 8 characters.");
      if (pw.next !== pw.confirm) return fail("The new passwords do not match.");
    }
    try {
      if (profileDirty) {
        // The document holds more than this form edits; merge, never replace.
        const latest = await api.getSetting<Record<string, unknown>>("general");
        await api.putSetting("general", { ...(latest.value ?? {}), ...form });
        refresh(["setting", "general"]);
      }
      if (profileDirty || nameStale) {
        const name = form.schoolName.trim();
        await api.updateSchool(active.id, { name, phone: form.phone || null, city: form.city || null, address: form.address || null });
        refresh(["school", active.id]);
        renameActiveSchool(name);
        setRenameAsked(null);
      }
      if (pwDirty) {
        await api.changePassword({ current_password: pw.current, new_password: pw.next });
        setPw({ current: "", next: "", confirm: "" });
      }
      return true;
    } catch (e) {
      return fail(errText(e));
    }
  };
  function fail(msg: string) {
    setError(msg);
    return false;
  }

  return (
    <div className="space-y-5">
      {error && <Notice tone="error">{error}</Notice>}
      {renameAsked && renameAsked === form.schoolName.trim() && (
        <Notice tone="error">
          This renames <b>{active.name}</b> to <b>{renameAsked}</b> for everyone in the school, on every portal and
          document. Check that you are signed in to the school you mean, then press Save again to rename it.
        </Notice>
      )}

      <Block title="School details">
        <div className="grid gap-5 lg:grid-cols-[180px_minmax(0,1fr)]">
          <div>
            <input ref={fileRef} type="file" accept={LOGO_TYPES.join(",")} className="hidden" onChange={(e) => pickLogo(e.target.files?.[0])} />
            {form.logoUrl ? (
              <div className="relative grid h-[180px] place-items-center rounded-xl border border-slate-200 bg-slate-50 p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={form.logoUrl} alt="School logo" className="max-h-full max-w-full object-contain" />
                <button type="button" onClick={() => setForm({ ...form, logoUrl: "", logoName: "" })} aria-label="Remove logo" className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-white text-slate-500 shadow hover:text-red-600">
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => fileRef.current?.click()} className="grid h-[180px] w-full place-items-center rounded-xl border-[1.5px] border-dashed border-slate-300 bg-slate-50 text-center transition hover:border-brand-400 hover:bg-brand-50/40">
                <span>
                  <span className="mx-auto mb-2 grid h-10 w-10 place-items-center rounded-full bg-brand-50 text-brand-600"><ImageUp className="h-5 w-5" /></span>
                  <span className="block text-sm font-semibold text-brand-700">Upload logo</span>
                  <span className="block px-3 text-xs text-slate-500">PNG, JPG or SVG, up to 512 KB</span>
                </span>
              </button>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {/* Required fields carry a * and are checked whole on every save, as on
                School Profile & Branding (Principal BUG-293, BUG-296, round 2). */}
            <Field label="School name" required className="xl:col-span-2">
              <input className={inputCls} value={form.schoolName} onChange={(e) => set("schoolName", e.target.value)} />
            </Field>
            <Field label="School code" required>
              <input className={inputCls} value={form.schoolCode} onChange={(e) => set("schoolCode", e.target.value.toUpperCase().replace(/[^A-Z0-9/-]/g, ""))} maxLength={15} placeholder="e.g. DPS01 or 12345" title={SCHOOL_CODE_RULE} />
            </Field>
            <Field label="Board" required>
              <Select value={form.board} onChange={(v) => set("board", v)} options={BOARDS} placeholder="Choose" />
            </Field>
            <Field label="Address" required className="sm:col-span-2 xl:col-span-3">
              <input className={inputCls} value={form.address} onChange={(e) => set("address", e.target.value)} placeholder="Building, street, area" />
            </Field>
            <Field label="Country" required><input className={inputCls} value={form.country} onChange={(e) => set("country", e.target.value)} /></Field>
            {/* A searchable state list, then that state's cities or "Other" (BUG-292, round 2). */}
            <Field label="State" required>{form.country.trim().toLowerCase() === "india" ? (
              <SearchSelect value={form.state} onChange={(v) => setForm((f) => (f ? { ...f, state: v, city: cityOptions(v).some((c) => c.value.toLowerCase() === f.city.trim().toLowerCase()) ? f.city : "" } : f))} options={STATE_OPTIONS} showUnlisted placeholder="Choose" searchPlaceholder="Type to search states…" />
            ) : <input className={inputCls} value={form.state} onChange={(e) => set("state", e.target.value)} />}</Field>
            <Field label="City" required>{form.country.trim().toLowerCase() === "india" ? (
              <SearchSelect value={form.city} onChange={(v) => set("city", v)} options={cityOptions(form.state)} allowCustom customLabel="Other (type the city)" disabled={!form.state} placeholder={form.state ? "Choose" : "Choose the state first"} searchPlaceholder="Type to search cities…" />
            ) : <input className={inputCls} value={form.city} onChange={(e) => set("city", e.target.value)} />}</Field>
            <Field label="Phone" required><input className={inputCls} value={form.phone} onChange={(e) => set("phone", e.target.value.replace(/\D/g, "").slice(0, 10))} maxLength={10} placeholder="10 digits" inputMode="numeric" /></Field>
            <Field label="Email" required><input className={inputCls} type="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="office@school.in" /></Field>
            <Field label="Website" optional><input className={inputCls} value={form.website} onChange={(e) => set("website", e.target.value)} placeholder="https://" /></Field>
            <Field label="Principal's name" required><input className={inputCls} value={form.principalName} onChange={(e) => set("principalName", e.target.value)} /></Field>
            <Field label="Registration no." optional><input className={inputCls} value={form.regNo} onChange={(e) => set("regNo", e.target.value)} /></Field>
          </div>
        </div>
      </Block>

      <Block title="Change your one-time password">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="One-time password"><input className={inputCls} type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New password"><input className={inputCls} type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} placeholder="At least 8 characters" /></Field>
          <Field label="Confirm new password"><input className={inputCls} type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
        </div>
      </Block>

      <StageFooter onSave={save} dirty={profileDirty || nameStale || pwDirty} />
    </div>
  );
}
