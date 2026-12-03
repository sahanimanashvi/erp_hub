"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import {
  DASHBOARD_SETTING_KEY,
  DASHBOARD_WIDGETS,
  type DashboardConfigRow,
  useDashboardConfig,
} from "@principal/lib/dashboard-config";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

// The widgets the dashboard actually has. The old list named things the
// dashboard has never shown — "SMS Balance", "Current Month Due Payment" — so
// configuring one could not change anything even if it had saved.
const DASHBOARD_ITEMS = [...DASHBOARD_WIDGETS];

type Config = DashboardConfigRow;

function Sel({ value, onChange, options, placeholder, invalid }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string; invalid?: boolean }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"} ${invalid ? "border-rose-400 ring-2 ring-rose-100" : ""}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"}`}>
        {checked && <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

export default function DashboardConfigPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const cfg = useDashboardConfig();
  const rows = cfg.rows;
  const save = useMutation({
    mutationFn: (next: Config[]) => api.putSetting(DASHBOARD_SETTING_KEY, { rows: next }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["setting", DASHBOARD_SETTING_KEY] });
    },
  });

  const [name, setName] = useState("");
  const [designation, setDesignation] = useState("");
  const [employee, setEmployee] = useState("");
  const [item, setItem] = useState("");
  const [enabled, setEnabled] = useState(true);
  // The row being edited (BUG-337), and the one asked about before deleting.
  const [editId, setEditId] = useState<number | null>(null);
  const [confirmDel, setConfirmDel] = useState<Config | null>(null);
  // Which required fields were left empty on Submit: shown red on the field (BUG-336).
  const [missing, setMissing] = useState<{ name?: boolean; item?: boolean }>({});

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const { data } = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  // Each person once, told apart by employee number when two share a name
  // ("Anjali sharma" and "anjali sharma", BUG-335), and filtered by the
  // designation chosen; picking a person fills their designation (BUG-334, BUG-338).
  const staff = useMemo(() => {
    const list = (data?.items ?? []).filter((x) => x.status !== "inactive").map((x) => ({
      name: `${x.first_name} ${x.last_name ?? ""}`.replace(/\s+/g, " ").trim(),
      designation: (x.designation ?? "").replace(/\s+/g, " ").trim(),
      no: x.employee_no ?? "",
    })).filter((x) => x.name);
    const count = new Map<string, number>();
    for (const x of list) count.set(x.name.toLowerCase(), (count.get(x.name.toLowerCase()) ?? 0) + 1);
    return list.map((x) => ({ ...x, label: (count.get(x.name.toLowerCase()) ?? 0) > 1 && x.no ? `${x.name} (${x.no})` : x.name }));
  }, [data]);
  const designations = useMemo(
    () => [...new Map(staff.filter((x) => x.designation).map((x) => [x.designation.toLowerCase(), x.designation] as const)).values()].sort(),
    [staff],
  );
  const staffOptions = staff.filter((x) => !designation || x.designation.toLowerCase() === designation.toLowerCase()).map((x) => x.label);
  const pickEmployee = (label: string) => {
    setEmployee(label);
    const who = staff.find((x) => x.label === label);
    if (who?.designation) setDesignation(who.designation);
  };
  const pickDesignation = (d: string) => {
    setDesignation(d);
    const who = staff.find((x) => x.label === employee);
    if (who && d && who.designation.toLowerCase() !== d.toLowerCase()) setEmployee("");
  };
  // Items already configured on another row are not offered again (one row per item).
  const itemOptions = DASHBOARD_ITEMS.filter((i) => !rows.some((r) => r.item === i && r.id !== editId));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.designation, r.employee, r.item].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function reset() {
    setName(""); setDesignation(""); setEmployee(""); setItem(""); setEnabled(true); setEditId(null); setMissing({});
  }

  async function submit() {
    const miss = { name: !name.trim(), item: !item };
    setMissing(miss);
    if (miss.name || miss.item) return;
    const prev = editId != null ? rows.find((r) => r.id === editId) : undefined;
    const row: Config = {
      id: prev?.id ?? Math.max(0, ...rows.map((r) => r.id)) + 1,
      name: name.trim(),
      designation: designation || "N/A",
      employee: employee || "N/A",
      item,
      createDate: prev?.createDate ?? new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).replace(/(\d{4}),?/, "$1"),
      enabled,
    };
    // One row per item: configuring the same widget twice would leave the
    // dashboard obeying whichever copy the reader happened to hit first.
    const next = prev
      ? rows.map((r) => (r.id === prev.id ? row : r)).filter((r) => r.id === prev.id || r.item !== item)
      : [row, ...rows.filter((r) => r.item !== item)];
    try {
      await save.mutateAsync(next);
      notify(enabled ? `“${item}” will show on the dashboard ✓` : `“${item}” is now hidden from the dashboard ✓`);
      reset();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save the configuration");
    }
  }

  async function remove(row: Config) {
    setConfirmDel(null);
    try {
      await save.mutateAsync(rows.filter((r) => r.id !== row.id));
      notify(`“${row.item}” is back to its default (shown)`);
      if (editId === row.id) reset();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't delete the configuration");
    }
  }

  function startEdit(r: Config) {
    setEditId(r.id); setName(r.name); setItem(r.item); setEnabled(r.enabled); setMissing({});
    setDesignation(r.designation === "N/A" ? "" : r.designation); setEmployee(r.employee === "N/A" ? "" : r.employee);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function toggle(row: Config) {
    try {
      await save.mutateAsync(rows.map((r) => (r.id === row.id ? { ...r, enabled: !r.enabled } : r)));
      notify(row.enabled ? `“${row.item}” hidden from the dashboard ✓` : `“${row.item}” shown on the dashboard ✓`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save the configuration");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Dashboard Layout"}</PageTitle>

      {/* Add / Update */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          {editId != null ? "Edit Dashboard Layout" : "Add Dashboard Layout"}
          {editId != null && <button type="button" onClick={reset} className="text-xs font-semibold text-slate-500 hover:text-slate-700">Cancel edit</button>}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Lbl req>Name</Lbl>
            <input value={name} onChange={(e) => { setName(e.target.value); setMissing((m) => ({ ...m, name: false })); }} maxLength={80} placeholder="Enter Name" aria-invalid={missing.name} className={`${inp} ${missing.name ? "border-rose-400 ring-2 ring-rose-100" : ""}`} />
            {missing.name && <p className="mt-1 text-xs font-medium text-rose-600">Name is required.</p>}
          </div>
          <div><Lbl>Select Designation</Lbl><Sel value={designation} onChange={pickDesignation} options={designations} placeholder="Any designation" /></div>
          <div><Lbl>Select Employee</Lbl><Sel value={employee} onChange={pickEmployee} options={staffOptions} placeholder={designation ? `Any ${designation}` : "Any employee"} /></div>
          <div>
            <Lbl req>Select Dashboard Item</Lbl>
            <Sel value={item} onChange={(v) => { setItem(v); setMissing((m) => ({ ...m, item: false })); }} options={itemOptions} placeholder="Select…" invalid={missing.item} />
            {missing.item && <p className="mt-1 text-xs font-medium text-rose-600">Pick the dashboard item this configuration controls.</p>}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <div className="flex flex-wrap items-center gap-8">
            <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />
          </div>
          <button onClick={submit} disabled={save.isPending} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{editId != null ? "Save Changes" : "Submit"}</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Dashboard Configuration List</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Designation Name</th><th className="px-4 py-3">Employee Name</th><th className="px-4 py-3">Dashboard Item Name</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">{cfg.isLoading ? "Loading…" : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.designation}</td>
                  <td className="px-4 py-3 text-ink-700">{r.employee}</td>
                  <td className="px-4 py-3 text-ink-700">{r.item}</td>
                  <td className="px-4 py-3 text-ink-700">{r.createDate}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="space-x-1.5 px-4 py-3 text-right">
                    <button onClick={() => startEdit(r)} aria-label={`Edit ${r.item}`} className="inline-flex h-8 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50">Edit</button>
                    <button onClick={() => setConfirmDel(r)} aria-label={`Delete ${r.item}`} className="inline-flex h-8 items-center rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-600 transition hover:bg-rose-50">Delete</button>
                    <button
                      onClick={() => toggle(r)}
                      disabled={save.isPending}
                      aria-label={`${r.enabled ? "Disable" : "Enable"} ${r.item}`}
                      className="inline-flex h-8 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                    >
                      {r.enabled ? "Disable" : "Enable"}
                    </button>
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
          title="Delete this configuration?"
          message={<>“{confirmDel.name}” is removed and “{confirmDel.item}” goes back to showing on the dashboard.</>}
          confirmLabel="Delete"
          tone="danger"
          busy={save.isPending}
          onClose={() => setConfirmDel(null)}
          onConfirm={() => void remove(confirmDel)}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
