"use client";

import { useMemo, useState } from "react";
import { Pencil, Trash2, X } from "lucide-react";
import { api } from "@skolar/api";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { PhoneInput, isIndianPhone } from "@principal/components/forms";
import { DRIVER_AGE_MAX, DRIVER_AGE_MIN, LICENCE_INPUT_MAX, aadhaarProblem, driverAgeProblem, licenceProblem, normAadhaar, normLicence } from "@principal/lib/transport-rules";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type DriverData = {
  address?: string;
  aadhaar?: string;
  name: string;
  license: string;
  phone: string;
  email: string;
  age: string;
};

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

export default function DriverPage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state, so a refresh
  // threw the driver away.
  const store = useModuleRecords<DriverData>("transport-driver");
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [name, setName] = useState("");
  const [license, setLicense] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [age, setAge] = useState("");
  const [address, setAddress] = useState("");
  // The driver's identity proof (BUG-351).
  const [aadhaar, setAadhaar] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirmDel, setConfirmDel] = useState<{ id: string; name: string } | null>(null);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.license, r.phone, r.email, r.age, r.created].some((x) => String(x ?? "").toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function reset() {
    setName(""); setLicense(""); setPhone(""); setEmail(""); setAge(""); setAddress(""); setAadhaar("");
    setEditId(null); setError("");
  }

  async function submit() {
    setError("");
    if (!name.trim()) return setError("Name is required.");
    // An edit is checked on what it changes (as the API is).
    const was = editId ? rows.find((r) => r.id === editId) : undefined;
    const licenceMoved = !was || normLicence(String(was.license ?? "")) !== normLicence(license);
    // The licence as the Sarathi system writes it (BUG-250).
    const licenceWhy = licenceMoved ? licenceProblem(license) : null;
    if (licenceWhy) return setError(licenceWhy);
    // Required for a new driver; an old record without one is not refused for it.
    if (!was || normAadhaar(String(was.aadhaar ?? "")) !== normAadhaar(aadhaar)) {
      const why = !was || aadhaar.trim() ? aadhaarProblem(aadhaar) : null;
      if (why) return setError(why);
    }
    if (!age.trim()) return setError("Age is required.");
    // An adult, and a realistic age (Principal BUG-043); an old record is checked when the age changes.
    const ageWhy = !was || String(was.age ?? "") !== age.trim() ? driverAgeProblem(age) : null;
    if (ageWhy) return setError(ageWhy);
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("Enter a valid email address.");
    if (phone.trim() && (!was || String(was.phone ?? "") !== phone.trim()) && !isIndianPhone(phone)) return setError("Enter the driver's phone as a 10-digit mobile number.");
    // A licence identifies a driver, so the school cannot hold two records for
    // one — the route pages pick a driver by name off this list.
    const dup = licenceMoved && rows.find((r) => normLicence(String(r.license ?? "")) === normLicence(license) && r.id !== editId);
    if (dup) return setError(`Licence “${license.trim()}” is already on file for ${dup.name}.`);
    const data = {
      name: name.trim(), license: licenceMoved ? normLicence(license) : String(was?.license ?? license.trim()),
      phone: phone.trim() || "N/A", email: email.trim() || "N/A",
      age: age.trim(), address: address.trim(), aadhaar: normAadhaar(aadhaar),
    };
    try {
      if (editId) {
        // Routes hold the driver's name as text. They go first, so a failure leaves the
        // old name in place and saving again finishes the job.
        const was = String(rows.find((r) => r.id === editId)?.name ?? "").trim();
        if (was && was !== data.name) await api.renameTransportDriver(was, data.name);
        await store.update({ id: editId, data });
        notify("Driver updated ✓");
      }
      else { await store.create(data); notify("Driver saved ✓"); }
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the driver.");
    }
  }

  async function doDelete(id: string) {
    setConfirmDel(null);
    try { await store.remove(id); notify("Driver deleted ✓"); if (editId === id) reset(); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't delete the driver."); }
  }

  function startEdit(r: (typeof rows)[number]) {
    setEditId(r.id);
    setName(r.name ?? ""); setLicense(r.license ?? "");
    setPhone(r.phone === "N/A" ? "" : (r.phone ?? ""));
    setEmail(r.email === "N/A" ? "" : (r.email ?? ""));
    setAge(String(r.age ?? "")); setAddress(r.address ?? ""); setAadhaar(String(r.aadhaar ?? ""));
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Drivers"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">{editId ? `Edit Driver — ${name || "…"}` : "Add Driver Details"}</h2>
          {editId && <button onClick={reset} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-700"><X className="h-4 w-4" /> Cancel edit</button>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div><Lbl req>Name</Lbl><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter Name" className={inp} /></div>
          <div><Lbl req>Driving License No</Lbl><input value={license} onChange={(e) => { setLicense(e.target.value.toUpperCase().replace(/[^A-Z0-9 .\/-]/g, "")); setError(""); }} maxLength={LICENCE_INPUT_MAX} placeholder="e.g. MH14 20110012345" className={inp} /></div>
          <div><Lbl req>Aadhaar No</Lbl><input value={aadhaar} onChange={(e) => { setAadhaar(e.target.value.replace(/[^\d ]/g, "").slice(0, 14)); setError(""); }} inputMode="numeric" placeholder="12-digit Aadhaar number" className={inp} /></div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div><Lbl>Phone</Lbl><PhoneInput value={phone} onChange={setPhone} /></div>
          <div><Lbl>Email</Lbl><input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Enter Email" className={inp} /></div>
          <div><Lbl req>Age(Number)</Lbl><input value={age} onChange={(e) => { setAge(e.target.value.replace(/\D/g, "").slice(0, String(DRIVER_AGE_MAX).length)); setError(""); }} inputMode="numeric" placeholder={`${DRIVER_AGE_MIN} to ${DRIVER_AGE_MAX}`} className={inp} /></div>
        </div>
        <div className="mt-4"><Lbl>Address</Lbl><textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={3} placeholder="Enter Address" className={inp} /></div>
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}
        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{editId ? "Save Changes" : "Submit"}</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Driver List</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[800px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Driving License No</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Age</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn't load drivers." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} data-driver={r.name} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.license}</td>
                  <td className="px-4 py-3 text-ink-700">{r.phone}</td>
                  <td className="px-4 py-3 text-ink-700">{r.email}</td>
                  <td className="px-4 py-3 text-ink-700">{r.age}</td>
                  <td className="px-4 py-3 text-ink-700">{r.created}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => startEdit(r)} title={`Edit ${r.name}`} aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-brand-500 transition hover:bg-brand-50"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setConfirmDel({ id: r.id, name: r.name })} title={`Delete ${r.name}`} aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
              <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
            ))}
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>

      {confirmDel && (
        <ConfirmModal
          title="Delete this driver?"
          message={<>{confirmDel.name} will be removed from the driver list and can no longer be picked for a route.</>}
          confirmLabel="Delete" tone="danger"
          onClose={() => setConfirmDel(null)}
          onConfirm={() => doDelete(confirmDel.id)}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}
