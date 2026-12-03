"use client";

/**
 * Buses, Drivers and Stops: one short form and the list beneath it. Each
 * writes the record its Transport screen writes (Manage Vehicle / Driver /
 * Stoppage Detail), with the same required fields and the same duplicate rule,
 * so a row added here is a row there.
 */

import { useState } from "react";
import { Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { PhoneInput, isIndianPhone } from "@principal/components/forms";
import { ConfirmModal } from "@principal/components/actions";
import type { ModuleRow } from "@principal/lib/records";
import { Block, Field, Notice, errText, inputCls } from "@principal/components/school-setup/kit";
import { StepFooter } from "./StepFooter";
import { blank, type DriverData, type StoppageData, type TransportData, type VehicleData } from "./data";
import { DRIVER_AGE_MAX, DRIVER_AGE_MIN, LICENCE_INPUT_MAX, SEATS_MAX, aadhaarProblem, driverAgeProblem, licenceProblem, nameProblem, normAadhaar, normLicence, normVehicleNo, seatsProblem, vehicleNoProblem } from "@principal/lib/transport-rules";

/**
 * `numeric`: a number box (whole numbers from `min` to `max`), not a text box (BUG-248).
 * `allow`: the characters the box takes; `maxLength`: how many (Principal BUG-042, BUG-043).
 */
type FieldDef = { key: string; label: string; placeholder: string; optional?: boolean; phone?: boolean; numeric?: boolean; min?: number; max?: number; allow?: RegExp; maxLength?: number; upper?: boolean };

/** What a box keeps of what was typed or pasted. */
const keep = (fd: FieldDef, raw: string) => {
  let v = fd.upper ? raw.toUpperCase() : raw;
  if (fd.numeric) v = v.replace(/[^0-9]/g, "");
  if (fd.allow) v = Array.from(v).filter((c) => fd.allow!.test(c)).join("");
  return fd.maxLength ? v.slice(0, fd.maxLength) : v;
};

/** On an edit, whether the form changes this field of the stored record. */
const moved = (f: Record<string, string>, was: Record<string, unknown> | undefined, k: string) =>
  !was || String(f[k] ?? "").trim() !== String(was[k] ?? "").trim();

type Kind<T> = {
  title: string;
  noun: string;
  fields: FieldDef[];
  /** A message when the form cannot be saved, else null. */
  check: (f: Record<string, string>, rows: ModuleRow<T>[], editId: string | null) => string | null;
  /** The record exactly as the Transport screen stores it, keeping what this form does not show. */
  toData: (f: Record<string, string>, prev?: T) => T;
  toForm: (d: T) => Record<string, string>;
  line: (d: T) => { main: string; sub: string };
};

const same = (a: unknown, b: string) => String(a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

export const BUSES: Kind<VehicleData> = {
  title: "Your buses",
  noun: "bus",
  fields: [
    { key: "name", label: "Name", placeholder: "Bus 1" },
    { key: "number", label: "Vehicle number", placeholder: "KA01-AB-1234" },
    { key: "seats", label: "Seats", placeholder: "40", numeric: true, min: 1, max: SEATS_MAX },
    { key: "model", label: "Model", placeholder: "Tata Starbus", optional: true },
    // Shown to parents with the driver (Parent BUG-083).
    { key: "attendantName", label: "Attendant / conductor", placeholder: "Name", optional: true },
    { key: "attendantPhone", label: "Attendant phone", placeholder: "10-digit mobile number", phone: true, optional: true },
  ],
  // The same shapes the API holds (BUG-249); an edit is checked on what it changes.
  check: (f, rows, editId) => {
    const was = editId ? rows.find((r) => r.id === editId)?.data as Record<string, unknown> | undefined : undefined;
    if (!f.name?.trim()) return "Name is required.";
    if (moved(f, was, "number")) { const why = vehicleNoProblem(f.number ?? ""); if (why) return why; }
    if (moved(f, was, "seats")) { const why = seatsProblem(f.seats ?? ""); if (why) return why; }
    if (f.attendantName?.trim() && moved(f, was, "attendantName")) { const why = nameProblem(f.attendantName, "Attendant's name"); if (why) return why; }
    if (f.attendantPhone?.trim() && moved(f, was, "attendantPhone") && !isIndianPhone(f.attendantPhone)) return "Enter the attendant's phone as a 10-digit mobile number.";
    const dup = moved(f, was, "number") && rows.find((r) => normVehicleNo(String(r.data.number ?? "")) === normVehicleNo(f.number!) && r.id !== editId);
    return dup ? `Vehicle number “${f.number!.trim()}” already exists (${dup.data.name}).` : null;
  },
  toData: (f, prev) => ({
    // A route names its bus by this number, so a number the edit leaves alone keeps its spelling.
    name: f.name!.trim(), number: prev && normVehicleNo(String(prev.number ?? "")) === normVehicleNo(f.number!) ? prev.number : normVehicleNo(f.number!), model: f.model?.trim() || "N/A",
    gpsId: prev?.gpsId ?? "N/A", seats: Number(f.seats), enabled: prev?.enabled ?? true,
    attendantName: f.attendantName?.trim() || "N/A", attendantPhone: f.attendantPhone?.trim() || "N/A",
  }),
  toForm: (d) => ({ name: d.name ?? "", number: d.number ?? "", seats: String(d.seats ?? ""), model: blank(d.model), attendantName: blank(d.attendantName), attendantPhone: blank(d.attendantPhone) }),
  line: (d) => ({ main: `${d.name} · ${d.number}`, sub: `${d.seats} seats${blank(d.model) ? ` · ${d.model}` : ""}` }),
};

export const DRIVERS: Kind<DriverData> = {
  title: "Your drivers",
  noun: "driver",
  fields: [
    { key: "name", label: "Name", placeholder: "Ramesh Kumar" },
    { key: "phone", label: "Phone", placeholder: "10-digit mobile number", phone: true, optional: true },
    { key: "license", label: "Driving licence no.", placeholder: "MH14 20110012345", allow: /[A-Z0-9 .\/-]/, maxLength: LICENCE_INPUT_MAX, upper: true },
    { key: "aadhaar", label: "Aadhaar no.", placeholder: "12 digits", allow: /[0-9 ]/, maxLength: 14 },
    { key: "age", label: "Age", placeholder: `${DRIVER_AGE_MIN} to ${DRIVER_AGE_MAX}`, numeric: true, min: DRIVER_AGE_MIN, max: DRIVER_AGE_MAX, maxLength: String(DRIVER_AGE_MAX).length },
  ],
  check: (f, rows, editId) => {
    const was = editId ? rows.find((r) => r.id === editId)?.data as Record<string, unknown> | undefined : undefined;
    if (!f.name?.trim()) return "Name is required.";
    // The licence as the Sarathi system writes it (BUG-250).
    if (moved(f, was, "license")) { const why = licenceProblem(f.license ?? ""); if (why) return why; }
    // Identity proof, required for a new driver (BUG-351).
    if (moved(f, was, "aadhaar") && (!was || f.aadhaar?.trim())) { const why = aadhaarProblem(f.aadhaar ?? ""); if (why) return why; }
    if (f.phone?.trim() && moved(f, was, "phone") && !isIndianPhone(f.phone)) return "Enter the driver's phone as a 10-digit mobile number.";
    if (!f.age?.trim()) return "Age is required.";
    // An adult, and a realistic age (Principal BUG-043).
    if (moved(f, was, "age")) { const why = driverAgeProblem(f.age); if (why) return why; }
    const dup = moved(f, was, "license") && rows.find((r) => normLicence(String(r.data.license ?? "")) === normLicence(f.license!) && r.id !== editId);
    return dup ? `Licence “${f.license!.trim()}” is already on file for ${dup.data.name}.` : null;
  },
  toData: (f, prev) => ({
    name: f.name!.trim(), license: prev && normLicence(String(prev.license ?? "")) === normLicence(f.license!) ? prev.license : normLicence(f.license!), phone: f.phone?.trim() || "N/A",
    email: prev?.email ?? "N/A", age: f.age!.trim(), address: prev?.address ?? "", aadhaar: normAadhaar(f.aadhaar ?? ""),
  }),
  toForm: (d) => ({ name: d.name ?? "", phone: blank(d.phone), license: d.license ?? "", aadhaar: d.aadhaar ?? "", age: d.age ?? "" }),
  line: (d) => ({ main: d.name, sub: [blank(d.phone), `Licence ${d.license}`].filter(Boolean).join(" · ") }),
};

export const STOPS: Kind<StoppageData> = {
  title: "Your stops",
  noun: "stop",
  fields: [{ key: "name", label: "Stop name", placeholder: "Green Park" }],
  check: (f, rows, editId) => {
    if (!f.name?.trim()) return "Stop name is required.";
    const dup = rows.find((r) => same(r.data.name, f.name!) && r.id !== editId);
    return dup ? `A stop called “${f.name!.trim()}” already exists.` : null;
  },
  toData: (f, prev) => ({ name: f.name!.trim(), lat: prev?.lat ?? "N/A", lng: prev?.lng ?? "N/A", enabled: prev?.enabled ?? true }),
  toForm: (d) => ({ name: d.name ?? "" }),
  line: (d) => ({ main: d.name, sub: "" }),
};

export function MasterStage<T extends Record<string, unknown>>({ kind, store, intro }: {
  kind: Kind<T>;
  store: TransportData["vehicles"] | TransportData["drivers"] | TransportData["stoppages"];
  intro: string;
}) {
  const s = store as unknown as {
    rows: ModuleRow<T>[]; isLoading: boolean; saving: boolean;
    create: (d: T) => Promise<unknown>; update: (a: { id: string; data: T }) => Promise<unknown>; remove: (id: string) => Promise<unknown>;
  };
  const empty = Object.fromEntries(kind.fields.map((f) => [f.key, ""]));
  const [f, setF] = useState<Record<string, string>>(empty);
  const [editId, setEditId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reset = () => { setF(empty); setEditId(null); setError(null); };

  const save = async () => {
    setError(null);
    const bad = kind.check(f, s.rows, editId);
    if (bad) return setError(bad);
    try {
      const prev = editId ? s.rows.find((r) => r.id === editId)?.data : undefined;
      const data = kind.toData(f, prev);
      if (editId) await s.update({ id: editId, data });
      else await s.create(data);
      reset();
    } catch (e) {
      setError(errText(e));
    }
  };

  // confirm() is blocked in some browsers and frames; ask in the page.
  const [confirmRow, setConfirmRow] = useState<ModuleRow<T> | null>(null);
  const remove = async (row: ModuleRow<T>) => {
    try { await s.remove(row.id); if (editId === row.id) reset(); } catch (e) { setError(errText(e)); }
    setConfirmRow(null);
  };

  return (
    <div className="space-y-5">
      <Notice>{intro}</Notice>

      <Block title={editId ? `Edit ${kind.noun}` : `Add a ${kind.noun}`} action={editId ? (
        <button type="button" onClick={reset} className="inline-flex items-center gap-1 text-[13px] font-semibold text-slate-500 hover:text-ink-900"><X className="h-4 w-4" /> Cancel</button>
      ) : undefined}>
        <form
          onSubmit={(e) => { e.preventDefault(); void save(); }}
          className="grid items-end gap-3"
          style={{ gridTemplateColumns: `repeat(${Math.min(kind.fields.length, 4)}, minmax(0,1fr)) auto` }}
        >
          {kind.fields.map((fd) => (
            <Field key={fd.key} label={fd.label} optional={fd.optional}>
              {fd.phone ? (
                <PhoneInput value={f[fd.key] ?? ""} onChange={(v: string) => setF({ ...f, [fd.key]: v })} placeholder={fd.placeholder} />
              ) : (
                <input
                  value={f[fd.key] ?? ""}
                  onChange={(e) => setF({ ...f, [fd.key]: keep(fd, e.target.value) })}
                  type={fd.numeric ? "number" : "text"} min={fd.min} max={fd.max} step={fd.numeric ? 1 : undefined}
                  inputMode={fd.numeric ? "numeric" : undefined}
                  placeholder={fd.placeholder}
                  className={inputCls}
                />
              )}
            </Field>
          ))}
          <button type="submit" disabled={s.saving} className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60">
            {s.saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} {editId ? "Save" : "Add"}
          </button>
        </form>
        {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
      </Block>

      <Block title={`${kind.title} (${s.rows.length})`}>
        {s.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : s.rows.length === 0 ? (
          <p className="text-sm text-slate-500">None yet. Add your first {kind.noun} above.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {s.rows.map((r) => {
              const l = kind.line(r.data);
              return (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink-900">{l.main}</p>
                    {l.sub && <p className="truncate text-xs text-slate-500">{l.sub}</p>}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button type="button" onClick={() => { setEditId(r.id); setF(kind.toForm(r.data)); setError(null); }} aria-label={`Edit ${l.main}`} className="grid h-8 w-8 place-items-center rounded-lg text-brand-600 transition hover:bg-brand-50"><Pencil className="h-4 w-4" /></button>
                    <button type="button" onClick={() => setConfirmRow(r)} aria-label={`Remove ${l.main}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Block>

      {confirmRow && (
        <ConfirmModal
          title={`Remove this ${kind.noun}?`}
          message={<>“{kind.line(confirmRow.data).main}” will be removed.</>}
          confirmLabel="Remove"
          tone="danger"
          busy={s.saving}
          onClose={() => setConfirmRow(null)}
          onConfirm={() => void remove(confirmRow)}
        />
      )}

      <StepFooter />
    </div>
  );
}
