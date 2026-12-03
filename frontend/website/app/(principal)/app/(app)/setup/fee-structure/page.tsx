"use client";

/**
 * Setup → Fee Structure (master spec §15, §16, §17).
 *
 * The configuration-driven fee engine: the components a school charges for, what
 * each costs for whom, the concessions it offers, and the two runs that turn all
 * of that into money — generating a period's invoices and adding late fees.
 *
 * Every amount and every rule is the school's. Nothing here is a fixed list, which
 * is §2's whole point: a school with a "Smart Class Fee" charged only to Class 9
 * Science in the second term expresses that here rather than asking for a release.
 */

import Link from "@principal/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, CalendarClock, CheckCircle2, IndianRupee, Layers, Loader2, Pencil, Percent,
  Plus, Save, Trash2, Wallet, X,
} from "lucide-react";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import {
  api,
  type FeeComponent,
  type FeeConcession,
  type FeeFrequency,
  type FeeStructure,
  type GenerateInvoicesResult,
  type LateFeeRunResult,
  type LateFeeType,
} from "@skolar/api";
import { Card, PageHeader } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const TABS = ["Components", "Structures", "Concessions", "Generate", "Late fees"] as const;
type Tab = (typeof TABS)[number];

const FREQUENCIES: { key: FeeFrequency; label: string }[] = [
  { key: "MONTHLY", label: "Monthly" },
  { key: "QUARTERLY", label: "Quarterly" },
  { key: "HALF_YEARLY", label: "Half-yearly" },
  { key: "YEARLY", label: "Yearly" },
  { key: "ONE_TIME", label: "One time" },
  { key: "CUSTOM", label: "Custom installments" },
];

const LATE_FEES: { key: LateFeeType; label: string }[] = [
  { key: "none", label: "No late fee" },
  { key: "fixed", label: "A fixed amount" },
  { key: "percent", label: "A percentage of what is owed" },
  { key: "per_day", label: "An amount per day late" },
];

const money = (v: string | number) => `₹${Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

export default function FeeStructurePage() {
  const { active } = useSchools();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("Components");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const componentsQ = useQuery({ queryKey: ["fee-components"], queryFn: () => api.feeComponents(true) });
  const structuresQ = useQuery({ queryKey: ["fee-structures"], queryFn: () => api.feeStructures({}) });
  const concessionsQ = useQuery({ queryKey: ["fee-concessions"], queryFn: () => api.feeConcessions(true) });
  const yearsQ = useQuery({ queryKey: ["years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  const components = componentsQ.data ?? [];
  const structures = structuresQ.data ?? [];
  const concessions = concessionsQ.data ?? [];
  const years = (yearsQ.data?.items ?? []).map((y) => ({ id: y.id, label: y.name, current: y.is_current }));
  const classes = (classesQ.data?.items ?? []).map((c) => ({ id: c.id, label: c.name }));
  const sections = useMemo(() => {
    const byClass = new Map(classes.map((c) => [c.id, c.label] as const));
    return (sectionsQ.data?.items ?? []).map((s) => ({
      id: s.id, label: `${byClass.get(s.class_id) ?? "—"} - ${s.name}`, class_id: s.class_id,
    }));
  }, [classes, sectionsQ.data]);

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Could not save that.");
  const ok = (message: string) => { setError(""); setNote(message); };

  return (
    <>
      <PageHeader
        title="Concessions"
      />

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-700" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </div>
      )}
      {note && !error && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> {note}
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t}
            data-feedback="off"
            onClick={() => { setTab(t); setError(""); setNote(""); }}
            className={`rounded-xl px-4 py-2 text-sm font-medium transition ${
              tab === t ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "bg-white text-ink-700 hover:bg-slate-100"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "Components" && (
        <ComponentsTab
          components={components}
          loading={componentsQ.isLoading}
          onCreate={(body) => api.createFeeComponent(body).then(() => {
            ok("Component added.");
            return qc.invalidateQueries({ queryKey: ["fee-components"] });
          }).catch(fail)}
          onToggle={(c) => api.updateFeeComponent(c.id, { is_active: !c.is_active }).then(() => {
            ok(c.is_active ? `${c.name} switched off.` : `${c.name} switched on.`);
            return qc.invalidateQueries({ queryKey: ["fee-components"] });
          }).catch(fail)}
          onRemove={(c) => api.deleteFeeComponent(c.id).then((r) => {
            ok(r.message ?? "Removed.");
            return qc.invalidateQueries({ queryKey: ["fee-components"] });
          }).catch(fail)}
          onUpdate={(c, body) => api.updateFeeComponent(c.id, body).then(() => {
            ok(`${body.name ?? c.name} saved.`);
            return qc.invalidateQueries({ queryKey: ["fee-components"] });
          }).catch(fail)}
          onRemoveMany={(list) => Promise.allSettled(list.map((c) => api.deleteFeeComponent(c.id))).then((rs) => {
            const done = rs.filter((r) => r.status === "fulfilled").length;
            ok(`${done} of ${list.length} component${list.length === 1 ? "" : "s"} removed or switched off.`);
            return qc.invalidateQueries({ queryKey: ["fee-components"] });
          })}
        />
      )}

      {tab === "Structures" && (
        <StructuresTab
          components={components.filter((c) => c.is_active)}
          structures={structures}
          years={years}
          classes={classes}
          sections={sections}
          loading={structuresQ.isLoading}
          onCreate={(body) => api.createFeeStructure(body).then(() => {
            ok("Priced. Invoices raised from now on will use it; ones already raised are unchanged.");
            return qc.invalidateQueries({ queryKey: ["fee-structures"] });
          }).catch(fail)}
          onRemove={(s) => api.deleteFeeStructure(s.id).then((r) => {
            ok(r.message ?? "Removed.");
            return qc.invalidateQueries({ queryKey: ["fee-structures"] });
          }).catch(fail)}
        />
      )}

      {tab === "Concessions" && (
        <ConcessionsTab
          concessions={concessions}
          components={components.filter((c) => c.is_active)}
          loading={concessionsQ.isLoading}
          onCreate={(body) => api.createFeeConcession(body).then(() => {
            ok("Concession added. Award it to a student from their Fees tab.");
            return qc.invalidateQueries({ queryKey: ["fee-concessions"] });
          }).catch(fail)}
          onToggle={(c) => api.updateFeeConcession(c.id, { is_active: !c.is_active }).then(() => {
            ok(c.is_active ? `${c.name} switched off.` : `${c.name} switched on.`);
            return qc.invalidateQueries({ queryKey: ["fee-concessions"] });
          }).catch(fail)}
        />
      )}

      {tab === "Generate" && (
        <GenerateTab years={years} classes={classes} sections={sections} components={components} onError={fail} />
      )}

      {tab === "Late fees" && <LateFeesTab onError={fail} />}
    </>
  );
}

/* ---------------------------------------------------------------- Components */

const EMPTY_COMPONENT = { code: "", name: "", category: "", taxable: false, tax_rate: "0", hsn_sac: "", refundable: false };

function ComponentsTab({
  components, loading, onCreate, onToggle, onRemove, onUpdate, onRemoveMany,
}: {
  components: FeeComponent[];
  loading: boolean;
  onCreate: (body: Parameters<typeof api.createFeeComponent>[0]) => void;
  onToggle: (c: FeeComponent) => void;
  onRemove: (c: FeeComponent) => void;
  onUpdate: (c: FeeComponent, body: Parameters<typeof api.updateFeeComponent>[1]) => Promise<unknown>;
  onRemoveMany: (list: FeeComponent[]) => Promise<unknown>;
}) {
  const [form, setForm] = useState(EMPTY_COMPONENT);
  const [err, setErr] = useState("");
  // Edit loads a component into the form beside the list (its short code is
  // fixed once made: reports group by it); select-all removes several at once
  // (sheet round 9, BUG-35: the list offered only on/off and Delete).
  const [editing, setEditing] = useState<FeeComponent | null>(null);
  const sel = useBulkSelection(components.map((c) => c.id), "fee-components");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  function startEdit(c: FeeComponent) {
    setEditing(c);
    setForm({ code: c.code, name: c.name, category: c.category ?? "", taxable: !!c.taxable, tax_rate: String(c.tax_rate ?? 0), hsn_sac: c.hsn_sac ?? "", refundable: !!c.refundable });
    setErr("");
  }
  function cancelEdit() { setEditing(null); setForm(EMPTY_COMPONENT); setErr(""); }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <Card>
        <p className="mb-3 border-b border-slate-100 pb-3 text-sm font-bold text-ink-900">
          What this school charges for
        </p>
        {loading && <p className="py-6 text-sm text-slate-400">Loading…</p>}
        {!loading && components.length === 0 && (
          <p className="py-6 text-sm text-slate-500">
            None yet. Add the heads this school bills under — tuition, transport, examination,
            whatever they are called here.
          </p>
        )}
        {components.length > 0 && (
          <div className="mb-2 flex items-center gap-3">
            <SelectCheckbox checked={sel.pageState === "all"} indeterminate={sel.pageState === "some"} onChange={sel.togglePage} label="Select every component" />
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Select all</span>
          </div>
        )}
        {sel.count(components.length) > 0 && (
          <div className="mb-3">
            <BulkActionBar selection={sel} total={components.length} noun="components">
              <BulkDeleteButton onClick={() => setBulkOpen(true)} />
            </BulkActionBar>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <tbody>
              {components.map((c) => (
                <tr key={c.id} className={`border-b border-slate-50 last:border-0 ${editing?.id === c.id ? "bg-brand-50/50" : ""}`}>
                  <td className="w-8 py-3 pr-2"><SelectCheckbox checked={sel.isSelected(c.id)} onChange={() => sel.toggle(c.id)} label={`Select ${c.name}`} /></td>
                  <td className="py-3 pr-3">
                    <p className="font-semibold text-ink-800">{c.name}</p>
                    <p className="font-mono text-xs text-slate-400">{c.code}{c.category ? ` · ${c.category}` : ""}</p>
                  </td>
                  <td className="py-3 pr-3 text-xs text-slate-500">
                    {c.taxable ? `Taxed at ${c.tax_rate}%${c.hsn_sac ? ` · HSN/SAC ${c.hsn_sac}` : ""}` : "No tax"}
                    <br />
                    {c.refundable ? "Refundable" : "Not refundable"}
                  </td>
                  <td className="py-3 pr-3">
                    <button
                      data-feedback="off"
                      onClick={() => onToggle(c)}
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${c.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}
                    >
                      {c.is_active ? "Active" : "Off"}
                    </button>
                  </td>
                  <td className="py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                    <button
                      data-feedback="off"
                      onClick={() => startEdit(c)}
                      aria-label={`Edit ${c.name}`}
                      title="Edit"
                      className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      data-feedback="off"
                      onClick={() => onRemove(c)}
                      className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                      title="Switches it off if any fee or invoice refers to it."
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="h-fit">
        <p className="mb-3 flex items-center gap-2 text-sm font-bold text-ink-900">
          <Wallet className="h-4 w-4 text-brand-600" /> {editing ? `Edit ${editing.name}` : "Add a component"}
          {editing && <button type="button" onClick={cancelEdit} className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-700"><X className="h-3.5 w-3.5" /> Cancel</button>}
        </p>
        <div className="space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Name</label>
            <input value={form.name} onChange={(e) => { setForm({ ...form, name: e.target.value }); setErr(""); }} placeholder="Tuition fee" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Short code</label>
            <input value={form.code} onChange={(e) => { setForm({ ...form, code: e.target.value.toUpperCase() }); setErr(""); }} placeholder="TUITION" readOnly={!!editing} title={editing ? "The short code is fixed once the component is made: reports group by it." : undefined} className={`${inp} font-mono text-xs ${editing ? "bg-slate-50 text-slate-500" : ""}`} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Group (for your reports)</label>
            <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Academic" className={inp} />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={form.taxable} onChange={(e) => setForm({ ...form, taxable: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
            Charge tax on it
          </label>
          {form.taxable && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Tax rate (%)</label>
              <input type="number" min={0} max={100} step="0.01" value={form.tax_rate} onChange={(e) => setForm({ ...form, tax_rate: e.target.value })} className={inp} />
              <label className="mb-1.5 mt-3 block text-xs font-medium text-slate-500">HSN / SAC code</label>
              <input value={form.hsn_sac} onChange={(e) => setForm({ ...form, hsn_sac: e.target.value.replace(/\D/g, "").slice(0, 8) })} inputMode="numeric" placeholder="e.g. 999293" className={inp} />
            </div>
          )}
          <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={form.refundable} onChange={(e) => setForm({ ...form, refundable: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
            Can be refunded
          </label>
          {err && <p className="text-xs font-semibold text-red-600">{err}</p>}
          <button
            onClick={() => {
              if (!form.name.trim()) return setErr("Give the component a name.");
              if (editing) {
                void onUpdate(editing, {
                  name: form.name.trim(), category: form.category.trim() || null,
                  taxable: form.taxable, tax_rate: form.taxable ? form.tax_rate : 0,
                  hsn_sac: form.taxable && form.hsn_sac ? form.hsn_sac : null,
                  refundable: form.refundable,
                }).then(cancelEdit);
                return;
              }
              if (!form.code.trim()) return setErr("Give it a short code — it is how reports group it.");
              onCreate({
                code: form.code.trim(), name: form.name.trim(),
                category: form.category.trim() || null,
                taxable: form.taxable, tax_rate: form.taxable ? form.tax_rate : 0,
                hsn_sac: form.taxable && form.hsn_sac ? form.hsn_sac : null,
                refundable: form.refundable,
              });
              setForm({ code: "", name: "", category: "", taxable: false, tax_rate: "0", hsn_sac: "", refundable: false });
            }}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-sm font-semibold text-white transition hover:brightness-95"
          >
            {editing ? <><Save className="h-4 w-4" /> Save component</> : <><Plus className="h-4 w-4" /> Add component</>}
          </button>
        </div>
      </Card>
      {bulkOpen && (
        <BulkDeleteDialog
          count={sel.count(components.length)}
          noun="components"
          consequence="A component any fee or invoice refers to is switched off instead, so old invoices keep what their lines were for."
          allMatching={sel.allMatching}
          busy={bulkBusy}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => {
            const ids = new Set(sel.allMatching ? components.map((c) => c.id) : sel.ids);
            setBulkBusy(true);
            void onRemoveMany(components.filter((c) => ids.has(c.id))).finally(() => { setBulkBusy(false); setBulkOpen(false); sel.clear(); });
          }}
        />
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Structures */

function StructuresTab({
  components, structures, years, classes, sections, loading, onCreate, onRemove,
}: {
  components: FeeComponent[];
  structures: FeeStructure[];
  years: { id: string; label: string; current?: boolean }[];
  classes: { id: string; label: string }[];
  sections: { id: string; label: string }[];
  loading: boolean;
  onCreate: (body: Parameters<typeof api.createFeeStructure>[0]) => void;
  onRemove: (s: FeeStructure) => void;
}) {
  const [form, setForm] = useState({
    component_id: "", academic_year_id: "", class_id: "", section_id: "",
    student_category: "", frequency: "MONTHLY" as FeeFrequency, amount: "",
    due_day: "", late_fee_type: "none" as LateFeeType, late_fee_value: "",
    late_fee_cap: "", grace_days: "0",
  });
  const [err, setErr] = useState("");
  const byId = new Map(components.map((c) => [c.id, c] as const));
  const label = (list: { id: string; label: string }[], id: string | null) =>
    id ? list.find((x) => x.id === id)?.label ?? "—" : "Any";

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <Card>
        <p className="mb-3 border-b border-slate-100 pb-3 text-sm font-bold text-ink-900">
          What each component costs
          <span className="ml-2 font-normal text-slate-400">
            — the most specific match wins, so a class price overrides a school-wide one
          </span>
        </p>
        {loading && <p className="py-6 text-sm text-slate-400">Loading…</p>}
        {!loading && structures.length === 0 && (
          <p className="py-6 text-sm text-slate-500">
            Nothing is priced yet. Add a price and invoices can be generated from it.
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                <th className="py-3 pr-3 font-medium">Component</th>
                <th className="py-3 pr-3 font-medium">Applies to</th>
                <th className="py-3 pr-3 font-medium">How often</th>
                <th className="py-3 pr-3 text-right font-medium">Amount</th>
                <th className="py-3 pr-3 font-medium">Late fee</th>
                <th className="py-3" />
              </tr>
            </thead>
            <tbody>
              {structures.map((s) => (
                <tr key={s.id} className="border-b border-slate-50 last:border-0">
                  <td className="py-3 pr-3 font-semibold text-ink-800">
                    {s.component_name ?? byId.get(s.component_id)?.name ?? "—"}
                  </td>
                  <td className="py-3 pr-3 text-xs text-slate-600">
                    {label(years, s.academic_year_id)} · {label(classes, s.class_id)}
                    {s.section_id && ` · ${label(sections, s.section_id)}`}
                    {s.student_category && ` · ${s.student_category}`}
                  </td>
                  <td className="py-3 pr-3 text-xs text-slate-600">
                    {FREQUENCIES.find((f) => f.key === s.frequency)?.label ?? s.frequency}
                    {s.installments.length > 0 && ` (${s.installments.length})`}
                  </td>
                  <td className="py-3 pr-3 text-right font-medium text-ink-800">{money(s.amount)}</td>
                  <td className="py-3 pr-3 text-xs text-slate-600">
                    {s.late_fee_type === "none" ? "—" : (
                      <>
                        {s.late_fee_type === "percent" ? `${s.late_fee_value}%`
                          : s.late_fee_type === "per_day" ? `${money(s.late_fee_value)}/day`
                          : money(s.late_fee_value)}
                        {s.grace_days > 0 && ` after ${s.grace_days} days`}
                      </>
                    )}
                  </td>
                  <td className="py-3 text-right">
                    <button
                      data-feedback="off"
                      onClick={() => onRemove(s)}
                      className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                      title="Switches it off if any invoice was priced from it."
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="h-fit">
        <p className="mb-3 flex items-center gap-2 text-sm font-bold text-ink-900">
          <Layers className="h-4 w-4 text-brand-600" /> Price a component
        </p>
        <div className="space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Component</label>
            <select value={form.component_id} onChange={(e) => { setForm({ ...form, component_id: e.target.value }); setErr(""); }} className={inp}>
              <option value="">Select…</option>
              {components.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Session</label>
            <select value={form.academic_year_id} onChange={(e) => setForm({ ...form, academic_year_id: e.target.value })} className={inp}>
              <option value="">Every session</option>
              {years.map((y) => <option key={y.id} value={y.id}>{y.label}{y.current ? " (current)" : ""}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Class</label>
              <select value={form.class_id} onChange={(e) => setForm({ ...form, class_id: e.target.value, section_id: "" })} className={inp}>
                <option value="">Every class</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Section</label>
              <select value={form.section_id} onChange={(e) => setForm({ ...form, section_id: e.target.value })} className={inp}>
                <option value="">Every section</option>
                {sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">How often</label>
              <select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value as FeeFrequency })} className={inp}>
                {FREQUENCIES.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Amount each time</label>
              <input type="number" min={0} step="0.01" value={form.amount} onChange={(e) => { setForm({ ...form, amount: e.target.value }); setErr(""); }} placeholder="2000" className={inp} />
            </div>
          </div>
          {/* Said explicitly: a monthly fee of 2,000 is 2,000 a month, not a year
              divided by twelve — the difference is the recurring rounding argument. */}
          <p className="text-xs text-slate-400">
            The amount is what falls due each time. A monthly fee of ₹2,000 bills ₹2,000 a month.
          </p>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Due on day of month</label>
            <input type="number" min={1} max={31} value={form.due_day} onChange={(e) => setForm({ ...form, due_day: e.target.value })} placeholder="10" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Late fee</label>
            <select value={form.late_fee_type} onChange={(e) => setForm({ ...form, late_fee_type: e.target.value as LateFeeType })} className={inp}>
              {LATE_FEES.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
            </select>
          </div>
          {form.late_fee_type !== "none" && (
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-500">{form.late_fee_type === "percent" ? "Percent" : "Amount"}</label>
                <input type="number" min={0} step="0.01" value={form.late_fee_value} onChange={(e) => setForm({ ...form, late_fee_value: e.target.value })} className={inp} />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-500">Cap</label>
                <input type="number" min={0} step="0.01" value={form.late_fee_cap} onChange={(e) => setForm({ ...form, late_fee_cap: e.target.value })} placeholder="0 = none" className={inp} />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-500">Grace days</label>
                <input type="number" min={0} max={180} value={form.grace_days} onChange={(e) => setForm({ ...form, grace_days: e.target.value })} className={inp} />
              </div>
            </div>
          )}
          {err && <p className="text-xs font-semibold text-red-600">{err}</p>}
          <button
            onClick={() => {
              if (!form.component_id) return setErr("Choose the component this prices.");
              if (!form.amount || Number(form.amount) < 0) return setErr("Enter the amount.");
              if (form.frequency === "CUSTOM") {
                return setErr("Custom installments need their own dates — price it as monthly, quarterly or yearly here.");
              }
              onCreate({
                component_id: form.component_id,
                academic_year_id: form.academic_year_id || null,
                class_id: form.class_id || null,
                section_id: form.section_id || null,
                student_category: form.student_category || null,
                frequency: form.frequency,
                amount: form.amount,
                due_day: form.due_day ? Number(form.due_day) : null,
                late_fee_type: form.late_fee_type,
                late_fee_value: form.late_fee_value || 0,
                late_fee_cap: form.late_fee_cap || 0,
                grace_days: Number(form.grace_days) || 0,
              });
              setForm({ ...form, amount: "", late_fee_value: "" });
            }}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-sm font-semibold text-white transition hover:brightness-95"
          >
            <Plus className="h-4 w-4" /> Save price
          </button>
        </div>
      </Card>
    </div>
  );
}

/* --------------------------------------------------------------- Concessions */

function ConcessionsTab({
  concessions, components, loading, onCreate, onToggle,
}: {
  concessions: FeeConcession[];
  components: FeeComponent[];
  loading: boolean;
  onCreate: (body: Parameters<typeof api.createFeeConcession>[0]) => void;
  onToggle: (c: FeeConcession) => void;
}) {
  const [form, setForm] = useState({
    code: "", name: "", kind: "discount" as FeeConcession["kind"],
    value_type: "percent" as "percent" | "fixed", value: "", max_amount: "",
    component_id: "", needs_approval: true,
  });
  const [err, setErr] = useState("");

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <Card>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-3">
          <p className="text-sm font-bold text-ink-900">
            What this school takes off
            <span className="ml-2 font-normal text-slate-400">
              — awarded per student, and only an approved award reduces a bill
            </span>
          </p>
          {/* Student Concessions left the menu (sheet round 9, BUG-45); awarding
              and approving still happen there, so it opens from here. */}
          <Link href="/fees/concessions" className="text-sm font-semibold text-brand-700 hover:underline">Award to students</Link>
        </div>
        {loading && <p className="py-6 text-sm text-slate-400">Loading…</p>}
        {!loading && concessions.length === 0 && (
          <p className="py-6 text-sm text-slate-500">
            None yet. Add the discounts, scholarships and sibling rules this school offers.
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <tbody>
              {concessions.map((c) => (
                <tr key={c.id} className="border-b border-slate-50 last:border-0">
                  <td className="py-3 pr-3">
                    <p className="font-semibold text-ink-800">{c.name}</p>
                    <p className="font-mono text-xs text-slate-400">{c.code} · {c.kind.replace("_", " ")}</p>
                  </td>
                  <td className="py-3 pr-3 text-ink-700">
                    {c.value_type === "percent" ? `${c.value}%` : money(c.value)}
                    {Number(c.max_amount) > 0 && (
                      <span className="block text-xs text-slate-400">up to {money(c.max_amount)}</span>
                    )}
                  </td>
                  <td className="py-3 pr-3 text-xs text-slate-500">
                    {c.component_id
                      ? components.find((x) => x.id === c.component_id)?.name ?? "one component"
                      : "Every component"}
                    <span className="block">{c.needs_approval ? "Needs approval" : "Applies at once"}</span>
                  </td>
                  <td className="py-3 text-right">
                    <button
                      data-feedback="off"
                      onClick={() => onToggle(c)}
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${c.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}
                    >
                      {c.is_active ? "Active" : "Off"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="h-fit">
        <p className="mb-3 flex items-center gap-2 text-sm font-bold text-ink-900">
          <Percent className="h-4 w-4 text-brand-600" /> Add a concession
        </p>
        <div className="space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Name</label>
            <input value={form.name} onChange={(e) => { setForm({ ...form, name: e.target.value }); setErr(""); }} placeholder="Sibling discount" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Short code</label>
            <input value={form.code} onChange={(e) => { setForm({ ...form, code: e.target.value.toUpperCase() }); setErr(""); }} placeholder="SIBLING" className={`${inp} font-mono text-xs`} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Kind</label>
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as FeeConcession["kind"] })} className={inp}>
              {(["discount", "scholarship", "sibling", "staff_ward", "waiver", "other"] as const).map((k) => (
                <option key={k} value={k}>{k.replace("_", " ")}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Taken off as</label>
              <select value={form.value_type} onChange={(e) => setForm({ ...form, value_type: e.target.value as "percent" | "fixed" })} className={inp}>
                <option value="percent">A percentage</option>
                <option value="fixed">A fixed amount</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">{form.value_type === "percent" ? "Percent" : "Amount"}</label>
              <input type="number" min={0} step="0.01" value={form.value} onChange={(e) => { setForm({ ...form, value: e.target.value }); setErr(""); }} className={inp} />
            </div>
          </div>
          {form.value_type === "percent" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Cap the discount at</label>
              <input type="number" min={0} step="0.01" value={form.max_amount} onChange={(e) => setForm({ ...form, max_amount: e.target.value })} placeholder="0 = no cap" className={inp} />
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Applies to</label>
            <select value={form.component_id} onChange={(e) => setForm({ ...form, component_id: e.target.value })} className={inp}>
              <option value="">Every component</option>
              {components.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={form.needs_approval} onChange={(e) => setForm({ ...form, needs_approval: e.target.checked })} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600" />
            <span>
              Somebody must approve each award
              <span className="block text-xs text-slate-400">
                Recommended — a waiver that happened because a clerk picked it from a dropdown is
                not a decision anybody made.
              </span>
            </span>
          </label>
          {err && <p className="text-xs font-semibold text-red-600">{err}</p>}
          <button
            onClick={() => {
              if (!form.name.trim()) return setErr("Give the concession a name.");
              if (!form.code.trim()) return setErr("Give it a short code.");
              if (!form.value || Number(form.value) <= 0) return setErr("Enter how much comes off.");
              if (form.value_type === "percent" && Number(form.value) > 100) {
                return setErr("A percentage cannot be more than 100.");
              }
              onCreate({
                code: form.code.trim(), name: form.name.trim(), kind: form.kind,
                value_type: form.value_type, value: form.value,
                max_amount: form.max_amount || 0,
                component_id: form.component_id || null,
                needs_approval: form.needs_approval,
              });
              setForm({ ...form, code: "", name: "", value: "", max_amount: "" });
            }}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-sm font-semibold text-white transition hover:brightness-95"
          >
            <Plus className="h-4 w-4" /> Add concession
          </button>
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ Generate */

function GenerateTab({
  years, classes, sections, components, onError,
}: {
  years: { id: string; label: string; current?: boolean }[];
  classes: { id: string; label: string }[];
  sections: { id: string; label: string }[];
  components: FeeComponent[];
  onError: (e: unknown) => void;
}) {
  const thisMonth = new Date().toISOString().slice(0, 7);
  const [form, setForm] = useState({
    academic_year_id: years.find((y) => y.current)?.id ?? "",
    class_id: "", section_id: "", period: thisMonth, due_date: "",
  });
  const [result, setResult] = useState<GenerateInvoicesResult | null>(null);
  const [err, setErr] = useState("");

  const run = useMutation({
    mutationFn: (dry: boolean) => api.generateInvoices({
      academic_year_id: form.academic_year_id,
      class_id: form.class_id || null,
      section_id: form.section_id || null,
      period: form.period || null,
      due_date: form.due_date || null,
      dry_run: dry,
    }),
    onSuccess: (r) => { setResult(r); setErr(""); },
    onError: (e) => { setErr(e instanceof Error ? e.message : "Could not generate."); onError(e); },
  });

  return (
    <div className="space-y-4">
      <Card>
        <p className="mb-3 flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-ink-900">
          <IndianRupee className="h-4 w-4 text-brand-600" /> Raise this period&apos;s invoices
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Session</label>
            <select value={form.academic_year_id} onChange={(e) => setForm({ ...form, academic_year_id: e.target.value })} className={inp}>
              <option value="">Select…</option>
              {years.map((y) => <option key={y.id} value={y.id}>{y.label}{y.current ? " (current)" : ""}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Class</label>
            <select value={form.class_id} onChange={(e) => setForm({ ...form, class_id: e.target.value, section_id: "" })} className={inp}>
              <option value="">Every class</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Section</label>
            <select value={form.section_id} onChange={(e) => setForm({ ...form, section_id: e.target.value })} className={inp}>
              <option value="">Every section</option>
              {sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Month to bill</label>
            <input type="month" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} className={inp} />
            <p className="mt-1 text-xs text-slate-400">Clear it to bill the whole session at once.</p>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Due date</label>
            <input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} className={inp} />
            <p className="mt-1 text-xs text-slate-400">Leave blank to use the fee&apos;s own due day.</p>
          </div>
        </div>
        {err && <p className="mt-3 rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700">{err}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {/* The dry run is offered first and deliberately looks like the main
              action: a generation run touches every family in a class. */}
          <button
            onClick={() => { if (!form.academic_year_id) return setErr("Choose the session."); run.mutate(true); }}
            disabled={run.isPending}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
          >
            {run.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Check what would be billed
          </button>
          {result?.dry_run && result.created > 0 && (
            <button
              onClick={() => run.mutate(false)}
              disabled={run.isPending}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
            >
              Raise {result.created} invoice(s) for {money(result.total_amount)}
            </button>
          )}
        </div>
      </Card>

      {result && (
        <Card>
          <p className="mb-3 border-b border-slate-100 pb-3 text-sm font-bold text-ink-900">
            {result.dry_run ? "What would happen" : "What happened"} — {result.created} invoice(s),{" "}
            {money(result.total_amount)}
            {result.skipped > 0 && `, ${result.skipped} skipped`}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-3 pr-3 font-medium">Student</th>
                  <th className="py-3 pr-3 font-medium">Period</th>
                  <th className="py-3 pr-3 text-right font-medium">Discount</th>
                  <th className="py-3 pr-3 text-right font-medium">Payable</th>
                  <th className="py-3 pr-3 font-medium">Due</th>
                </tr>
              </thead>
              <tbody>
                {result.invoices.map((row, i) => (
                  <tr key={String(row.invoice_id ?? row.student_id ?? i)} className="border-b border-slate-50 last:border-0">
                    <td className="py-3 pr-3 font-medium text-ink-800">{String(row.student_name ?? "—")}</td>
                    <td className="py-3 pr-3 text-ink-700">{String(row.period ?? "—")}</td>
                    <td className="py-3 pr-3 text-right text-slate-600">{money(String(row.discount ?? 0))}</td>
                    <td className="py-3 pr-3 text-right font-semibold text-ink-800">{money(String(row.amount ?? 0))}</td>
                    <td className="py-3 pr-3 text-xs text-slate-500">{String(row.due_date ?? "—")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.skipped_students.length > 0 && (
            <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50 p-3.5">
              <p className="text-xs font-semibold text-slate-600">Left out</p>
              <ul className="mt-1 space-y-0.5 text-xs text-slate-500">
                {result.skipped_students.slice(0, 12).map((s) => (
                  <li key={s.student_id}>{s.student_name} — {s.reason}</li>
                ))}
                {result.skipped_students.length > 12 && <li>…and {result.skipped_students.length - 12} more</li>}
              </ul>
            </div>
          )}
        </Card>
      )}

      {components.length === 0 && (
        <Card className="text-sm text-slate-500">
          Nothing is priced yet — add a component and a price first, on the tabs above.
        </Card>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- Late fees */

function LateFeesTab({ onError }: { onError: (e: unknown) => void }) {
  const [asOf, setAsOf] = useState(new Date().toISOString().slice(0, 10));
  const [result, setResult] = useState<LateFeeRunResult | null>(null);

  const run = useMutation({
    mutationFn: (dry: boolean) => api.applyLateFees({ as_of: asOf, dry_run: dry }),
    onSuccess: (r) => setResult(r),
    onError,
  });

  return (
    <div className="space-y-4">
      <Card>
        <p className="mb-3 flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-ink-900">
          <CalendarClock className="h-4 w-4 text-brand-600" /> Add late fees to overdue invoices
        </p>
        <p className="mb-4 text-sm text-slate-500">
          Each invoice is charged by the rule on the fees it was priced from, after its grace
          period, once per day at most. An invoice already charged today is left alone.
        </p>
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">As of</label>
            <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className={inp} />
          </div>
          <button
            onClick={() => run.mutate(true)}
            disabled={run.isPending}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
          >
            {run.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Check what would be charged
          </button>
          {result?.dry_run && result.charged > 0 && (
            <button
              onClick={() => run.mutate(false)}
              disabled={run.isPending}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
            >
              Charge {result.charged} invoice(s), {money(result.total)}
            </button>
          )}
        </div>
      </Card>

      {result && (
        <Card>
          <p className="mb-3 border-b border-slate-100 pb-3 text-sm font-bold text-ink-900">
            {result.dry_run ? "What would be charged" : "Charged"} — {result.charged} invoice(s),{" "}
            {money(result.total)}
            {result.skipped > 0 && `, ${result.skipped} left alone`}
          </p>
          {result.charged === 0 ? (
            <p className="py-4 text-sm text-slate-500">
              Nothing is due a late fee — either nothing is overdue past its grace period, or the
              fees involved carry no late-fee rule.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="py-3 pr-3 font-medium">Invoice</th>
                    <th className="py-3 pr-3 font-medium">Student</th>
                    <th className="py-3 pr-3 font-medium">Was due</th>
                    <th className="py-3 pr-3 text-right font-medium">Late fee</th>
                  </tr>
                </thead>
                <tbody>
                  {result.invoices.map((row, i) => (
                    <tr key={String(row.invoice_id ?? i)} className="border-b border-slate-50 last:border-0">
                      <td className="py-3 pr-3 font-mono text-xs text-slate-600">{String(row.invoice_no ?? "—")}</td>
                      <td className="py-3 pr-3 font-medium text-ink-800">{String(row.student_name ?? "—")}</td>
                      <td className="py-3 pr-3 text-xs text-slate-500">{String(row.was_due ?? "—")}</td>
                      <td className="py-3 pr-3 text-right font-semibold text-ink-800">{money(String(row.late_fee ?? 0))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
