"use client";

import Link from "@principal/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Info, RefreshCw, Users } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type PayrollRules, type StaffRecord } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { useModuleRecords } from "@principal/lib/records";
import { activeStatutory, boxOf, computeStructure, coveredBy, inr, isDeduction, statutoryClashes, STATUTORY_LABELS, type StructureData } from "@principal/lib/salary-structure";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { PayrollRulesBadge, activeRuleNames } from "@principal/components/PayrollPreview";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The salary flow, in order; the step without a link is this page. */
const FLOW: Array<[string, string | null]> = [
  ["Salary Heads", "/employee-salary/salary-head"],
  ["Salary Structure", "/employee-salary/salary-structure"],
  ["Assign Structure", null],
  ["Payroll Rules", "/employee-salary/payroll-rules"],
  ["Run Payroll", "/employee-salary/create-payment"],
  ["Pay Salaries", "/employee-salary/payment-process"],
  ["Payslips", "/employee-salary/print-payslip"],
];

/** "2026-11": the month this is, as the Month Effective From input speaks it. */
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const monthName = (m: string) => { const d = new Date(`${m}-01T00:00:00`); return Number.isNaN(d.getTime()) ? m : d.toLocaleDateString("en-IN", { month: "short", year: "numeric" }); };

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

// Coerce a text input into a finite non-negative number (payroll engine needs numbers, not strings).
const num = (s: string) => {
  const n = Number(String(s).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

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
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

type StructureRow = {
  id: string; employeeName: string; employeeNo: string; template: string; basic: number; allowances: number; deductions: number;
  createDate: string; effectiveFrom: string; remarks: string;
};

// Existing payroll object stored on staff.profile (all fields optional).
type PayrollProfile = {
  basicSalary?: number;
  allowances?: unknown;
  deductions?: unknown;
  components?: Record<string, unknown>;
  template?: string;
  effectiveFrom?: string;
  remarks?: string;
  updatedAt?: string;
};
const payrollOf = (s?: StaffRecord): PayrollProfile | undefined =>
  ((s?.profile as Record<string, unknown> | undefined)?.payroll as PayrollProfile | undefined) ?? undefined;
const nameOf = (s: StaffRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();
/** A structure has been assigned: the payroll record carries figures, not only bank or statutory details. */
const hasStructure = (p?: PayrollProfile) =>
  !!p && ((p.components && Object.keys(p.components).length > 0) || Number(p.basicSalary) > 0);
const n0 = (v: unknown) => Number(v) || 0;

export default function AssignSalaryStructurePage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();

  const { data } = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staffItems = useMemo(() => data?.items ?? [], [data]);

  // The templates this school actually built on Salary Structure, so the one
  // just created there is assignable here rather than a frozen sample list.
  const structures = useModuleRecords<StructureData>("hr-salary-structure");
  const templates = useMemo(() => {
    const own = structures.rows.map((r) => r.data).filter((t) => t?.name && t.enabled !== false);
    return own.map((t) => t.name);
  }, [structures.rows]);

  // The employees this assignment is for: one or many (Principal BUG-020).
  const [ids, setIds] = useState<string[]>([]);
  const [template, setTemplate] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(thisMonth());
  const [remarks, setRemarks] = useState("");
  const [basic, setBasic] = useState("");
  const [hra, setHra] = useState("");
  const [da, setDa] = useState("");
  const [otherAllow, setOtherAllow] = useState("");
  const [deductions, setDeductions] = useState("");

  // The school's Payroll Rules, and what they take from these figures, shown
  // before saving: this page showed only gross minus the structure's own
  // deductions, so the rules looked as if they did nothing (sheet round 9, BUG-85).
  const rulesQ = useQuery({ queryKey: ["setting", "payroll_rules"], queryFn: () => api.getSetting("payroll_rules").catch(() => null) });
  const rulesActive = useMemo(() => activeStatutory((rulesQ.data?.value ?? null) as PayrollRules | null), [rulesQ.data]);
  const previewBody = useMemo(() => ({
    basic: num(basic), hra: num(hra), da: num(da), other_allowances: num(otherAllow), deductions: num(deductions),
    staff_id: ids.length === 1 ? ids[0] : undefined,
    month: /^\d{4}-\d{2}$/.test(effectiveFrom) ? effectiveFrom : undefined,
  }), [basic, hra, da, otherAllow, deductions, ids, effectiveFrom]);
  const [previewFor, setPreviewFor] = useState(previewBody);
  useEffect(() => {
    const t = setTimeout(() => setPreviewFor(previewBody), 350);
    return () => clearTimeout(t);
  }, [previewBody]);
  const previewQ = useQuery({
    queryKey: ["payroll-preview", previewFor],
    queryFn: () => api.structurePayPreview(previewFor),
    enabled: rulesActive.size > 0 && previewFor.basic > 0,
    retry: false,
  });
  const statutoryLines = (previewQ.data?.lines ?? []).filter((l) => l.kind === "deduction" && ["pf", "esi", "pt", "tds"].includes(l.code));

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  function resetForm() {
    setIds([]); setTemplate(""); setEffectiveFrom(thisMonth()); setRemarks("");
    setBasic(""); setHra(""); setDa(""); setOtherAllow(""); setDeductions("");
  }

  // Pre-fill the form from one employee's existing profile.payroll (if any).
  function fillFrom(id: string) {
    const p = payrollOf(staffItems.find((s) => s.id === id));
    if (!p) { setTemplate(""); setEffectiveFrom(thisMonth()); setRemarks(""); setBasic(""); setHra(""); setDa(""); setOtherAllow(""); setDeductions(""); return; }
    const c = p.components ?? {};
    const str = (v: unknown) => (v === undefined || v === null || v === "" ? "" : String(v));
    setBasic(str(c.basic) || str(p.basicSalary));
    setHra(str(c.hra));
    setDa(str(c.da));
    setOtherAllow(str(c.otherAllowances));
    setDeductions(str(c.deductions) || (typeof p.deductions === "number" ? String(p.deductions) : ""));
    setTemplate(typeof p.template === "string" ? p.template : "");
    setEffectiveFrom(typeof p.effectiveFrom === "string" && p.effectiveFrom ? p.effectiveFrom : thisMonth());
    setRemarks(typeof p.remarks === "string" ? p.remarks : "");
  }

  /** Choosing a template fills the component boxes from its head amounts, so
      the payslip that comes out reconciles against the template by construction. */
  function pickTemplate(next: string) {
    setTemplate(next);
    const def = structures.rows.map((r) => r.data).find((t) => t?.name === next);
    if (!def) return;
    const t = computeStructure(def.heads, def.amounts ?? {});
    // Each earning goes to the box its name says, fixed or percentage. Gross and
    // net come out exactly as the template's; only the split changes, and with
    // it what payroll treats as basic + DA (sheet round 9, BUG-99).
    const box = { basic: 0, hra: 0, da: 0, other: 0 };
    const earning = def.heads.filter((h) => !isDeduction(h));
    const namedBasic = earning.some((h) => boxOf(h) === "basic");
    for (const h of earning) {
      let b = boxOf(h);
      // A template with no head called Basic keeps the old reading: its other
      // fixed-amount earnings are the basic the percentages are taken on.
      if (b === "other" && !namedBasic && (def.amounts?.[h]?.mode ?? "amount") === "amount") b = "basic";
      box[b] += t.valueOf(h);
    }
    // A PF / ESI / PT / TDS head the Payroll Rules calculate is left out of the
    // deductions, or the salary run would take it twice (sheet round 9, BUG-84).
    let dedN = 0;
    const leftOut: string[] = [];
    for (const h of def.heads.filter(isDeduction)) {
      if (coveredBy(h, rulesActive)) leftOut.push(h.split(" [")[0] ?? h);
      else dedN += t.valueOf(h);
    }
    setBasic(String(box.basic));
    setHra(String(box.hra));
    setDa(String(box.da));
    setOtherAllow(String(box.other));
    setDeductions(String(dedN));
    if (leftOut.length) notify(`${leftOut.join(", ")} left out of Deductions: Payroll Rules calculate it on the salary run`);
  }

  // Edit on a row: just that employee, with their current structure filled in,
  // and the form brought into view (it is above the list).
  const formRef = useRef<HTMLElement>(null);
  function editEmployee(id: string) {
    setIds([id]);
    fillFrom(id);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // Salary Revisions links here for an employee with no structure
  // (?staff=<id>), so the form opens on them (Principal TEST 3 BUG-100).
  const openedFor = useRef(false);
  useEffect(() => {
    if (openedFor.current || !staffItems.length) return;
    openedFor.current = true;
    let want: string | null = null;
    try { want = new URLSearchParams(window.location.search).get("staff"); } catch { /* no query */ }
    if (want && staffItems.some((s) => s.id === want)) { setIds([want]); fillFrom(want); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffItems]);

  // The Payroll Rules in force (rulesQ above), for the clash warning below.
  const rulesOn = activeRuleNames(rulesQ.data?.value as PayrollRules | undefined);
  const chosenDef = structures.rows.map((r) => r.data).find((t) => t?.name === template);
  const clashes = chosenDef ? statutoryClashes(chosenDef.heads, rulesOn) : [];

  // Payslips generated before this assignment and not paid yet keep the old
  // figures. After saving, they are listed with one button to bring them up to
  // the new structure (the same regeneration as Refresh Payslips, for just
  // these employees); paid salaries are never touched.
  const [stale, setStale] = useState<Array<{ staff_id: string; month: string; name: string }>>([]);
  async function findStale(staffIds: string[], from: string) {
    const months: string[] = [];
    for (let m = from; m <= thisMonth() && months.length < 12; ) {
      months.push(m);
      const y = Number(m.slice(0, 4)), mm = Number(m.slice(5, 7));
      m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, "0")}`;
    }
    const want = new Set(staffIds);
    const found: Array<{ staff_id: string; month: string; name: string }> = [];
    for (const m of months) {
      try {
        for (const p of await api.payslips(m)) {
          if (want.has(p.staff_id) && p.status !== "paid") {
            const st = staffItems.find((x) => x.id === p.staff_id);
            found.push({ staff_id: p.staff_id, month: m, name: st ? nameOf(st) : p.staff_id });
          }
        }
      } catch { /* a month that cannot be read is simply not offered */ }
    }
    setStale(found);
  }
  const refreshMut = useMutation({
    mutationFn: async (items: Array<{ staff_id: string; month: string; name: string }>) => {
      const failed: string[] = [];
      for (const it of items) {
        try { await api.runPayroll(it.month, { staff_id: it.staff_id, replace: true }); }
        catch (e) { failed.push(`${it.name} ${monthName(it.month)} (${errMsg(e)})`); }
      }
      return { done: items.length - failed.length, failed };
    },
    onSuccess: ({ done, failed }) => {
      qc.invalidateQueries({ queryKey: ["payslips"] });
      setStale([]);
      notify(failed.length ? `Updated ${done}; not ${failed.join(", ")}` : `${done} pending payslip${done === 1 ? "" : "s"} updated to the new structure`);
    },
    onError: (e) => notify(errMsg(e)),
  });

  // Many employees given the same structure in one go (Principal BUG-42). Each
  // keeps the rest of their own payroll record; only the structure is written.
  // One list with search, designation and Select all, rather than one employee
  // plus "also" boxes ticked one by one (Principal BUG-020).
  const [pickQuery, setPickQuery] = useState("");
  const [pickDesignation, setPickDesignation] = useState("");
  // Inactive employees are left out, unless one was opened with Edit.
  const active = useMemo(() => staffItems.filter((s) => s.status !== "inactive" || ids.includes(s.id)), [staffItems, ids]);
  const designations = useMemo(
    () => Array.from(new Set(active.map((s) => (s.designation ?? "").trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [active],
  );
  const shown = useMemo(() => {
    const t = pickQuery.trim().toLowerCase();
    return active.filter((s) =>
      (!pickDesignation || (s.designation ?? "").trim() === pickDesignation)
      && (!t || `${nameOf(s)} ${s.employee_no ?? ""} ${s.designation ?? ""}`.toLowerCase().includes(t)));
  }, [active, pickQuery, pickDesignation]);
  const allShownPicked = shown.length > 0 && shown.every((s) => ids.includes(s.id));
  const formUntouched = !template && !basic && !hra && !da && !otherAllow && !deductions;
  function toggle(id: string, on: boolean) {
    // The first employee ticked into an empty form brings their current structure with them.
    if (on && ids.length === 0 && formUntouched) fillFrom(id);
    setIds((p) => (on ? [...p, id] : p.filter((x) => x !== id)));
  }
  // Select all / clear work on the employees the search and designation show.
  function pickAllShown(on: boolean) {
    const shownIds = new Set(shown.map((s) => s.id));
    setIds((p) => (on ? [...p, ...shown.map((s) => s.id).filter((id) => !p.includes(id))] : p.filter((id) => !shownIds.has(id))));
  }
  const saveMut = useMutation({
    mutationFn: async (items: { id: string; profile: Record<string, unknown> }[]) => {
      const failed: string[] = [];
      for (const { id, profile } of items) {
        try { await api.updateStaff(id, { profile }); }
        catch (e) { failed.push(`${nameOf(staffItems.find((s) => s.id === id)!)} (${errMsg(e)})`); }
      }
      return { done: items.length - failed.length, failed };
    },
    onSuccess: ({ done, failed }, items) => {
      qc.invalidateQueries({ queryKey: ["staff"] });
      // A changed structure is kept in Salary Revisions > History (Principal TEST 3 BUG-100).
      qc.invalidateQueries({ queryKey: ["salary-revisions"] });
      if (failed.length) notify(`Assigned to ${done}; not to ${failed.join(", ")}`);
      else notify(done === 1 ? "Salary structure assigned" : `Salary structure assigned to ${done} employees`);
      void findStale(items.map((i) => i.id), effectiveFrom);
      if (!failed.length) resetForm();
    },
    onError: (e) => notify(errMsg(e)),
  });

  // Rows derived from staff who already have a payroll structure persisted.
  // Only employees who actually have a structure. A payroll record holding just
  // bank or statutory details (Employee Payroll Details) is not an assignment,
  // and listed rows of dashes with an Edit button (sheet round 9, BUG-99).
  const rows = useMemo<StructureRow[]>(() => staffItems
    .filter((s) => hasStructure(payrollOf(s)))
    .map((s) => {
      const p = payrollOf(s)!;
      const c = (p.components ?? {}) as Record<string, unknown>;
      const basicN = n0(c.basic) || n0(p.basicSalary);
      return {
        id: s.id,
        employeeName: nameOf(s),
        employeeNo: s.employee_no ?? "",
        template: typeof p.template === "string" && p.template ? p.template : "—",
        basic: basicN,
        allowances: p.components ? n0(c.hra) + n0(c.da) + n0(c.otherAllowances) : 0,
        deductions: p.components ? n0(c.deductions) : 0,
        createDate: typeof p.updatedAt === "string" ? p.updatedAt.slice(0, 10) : "—",
        effectiveFrom: typeof p.effectiveFrom === "string" && p.effectiveFrom ? monthName(p.effectiveFrom) : "—",
        remarks: typeof p.remarks === "string" && p.remarks ? p.remarks : "—",
      };
    }), [staffItems]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.template, r.remarks, r.effectiveFrom, r.employeeName, r.employeeNo].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function submit() {
    if (!ids.length) return notify("Please select at least one employee");
    if (!template) return notify("Please select a salary template");
    if (!effectiveFrom) return notify("Please select month effective from");
    // Payroll uses the structure an employee has when a month is generated, so
    // a structure saved now for a later month would already pay this month at
    // the new figures. Enter it in the month it starts (sheet round 9, BUG-99).
    if (effectiveFrom > thisMonth()) return notify(`A structure applies to every salary generated once it is saved, so ${monthName(effectiveFrom)} cannot be chosen yet: assign it in that month`);
    const basicN = num(basic);
    if (basicN <= 0) return notify("Please enter a valid basic salary");

    const hraN = num(hra), daN = num(da), otherN = num(otherAllow), dedN = num(deductions);
    const merged = (id: string): Record<string, unknown> => {
      const staffRec = staffItems.find((s) => s.id === id);
      const existingProfile = (staffRec?.profile ?? {}) as Record<string, unknown>;
      const existingPayroll = (existingProfile.payroll ?? {}) as Record<string, unknown>;
      return {
        ...existingProfile,
        payroll: {
          ...existingPayroll,
          basicSalary: basicN, // number — the payroll engine reads staff.profile.payroll.basicSalary
          allowances: hraN + daN + otherN,
          deductions: dedN,
          components: { basic: basicN, hra: hraN, da: daN, otherAllowances: otherN, deductions: dedN },
          template,
          effectiveFrom,
          remarks,
          updatedAt: new Date().toISOString(),
        },
      };
    };

    saveMut.mutate(ids.map((id) => ({ id, profile: merged(id) })));
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Assign Employee Salary Structure"}</PageTitle>

      {/* Where this page sits in the salary flow, each step one click away
          (sheet round 9, BUG-99; docs/qa/Assign_Salary_Structure_Flow.md). */}
      <nav aria-label="Salary flow" className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-100 bg-white px-4 py-3 text-xs shadow-sm" data-salary-flow>
        {FLOW.map(([label, href], i) => (
          <span key={label} className="inline-flex items-center gap-1.5">
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-300" />}
            {href ? (
              <Link href={href} className="rounded-lg px-2 py-1 font-semibold text-slate-600 hover:bg-slate-50 hover:text-brand-700">{i + 1}. {label}</Link>
            ) : (
              <span aria-current="step" className="rounded-lg bg-brand-50 px-2 py-1 font-bold text-brand-700">{i + 1}. {label}</span>
            )}
          </span>
        ))}
      </nav>

      {/* Assign: one structure for one or many employees (Principal BUG-020). */}
      <section ref={formRef} className="scroll-mt-24 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">Assign Salary Structure to Employees</h2>
          <p className="mt-1 text-sm text-slate-500">Tick one or many employees; every one ticked gets the same template, amounts and effective month, and the rest of their payroll details stay as they are.</p>
        </div>

        <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4" data-testid="bulk-employee-picker">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Lbl req>Employees</Lbl>
            <div className="flex items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 font-semibold text-brand-700" data-selected-count>
                <Users className="h-3.5 w-3.5" /> {ids.length} of {active.length} selected
              </span>
              {ids.length > 0 && <button type="button" onClick={() => setIds([])} className="font-semibold text-brand-700 hover:underline">Clear all</button>}
            </div>
          </div>
          <div className="mt-1 grid gap-2 sm:grid-cols-[1fr_220px]">
            <input value={pickQuery} onChange={(e) => setPickQuery(e.target.value)} placeholder="Search employees by name, code or designation" aria-label="Search employees" className={`${inp} bg-white`} />
            <div className="relative">
              <select value={pickDesignation} onChange={(e) => setPickDesignation(e.target.value)} aria-label="Filter by designation" className={`${inp} appearance-none bg-white pr-9`}>
                <option value="">All designations</option>
                {designations.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
          </div>
          <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-slate-100 bg-white">
            {shown.length > 0 && (
              <label className="sticky top-0 z-10 flex cursor-pointer items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">
                <input type="checkbox" checked={allShownPicked} onChange={(e) => pickAllShown(e.target.checked)} aria-label="Select all employees shown" className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                Select all {pickQuery.trim() || pickDesignation ? `${shown.length} shown` : `${shown.length} employees`}
              </label>
            )}
            {shown.length === 0 ? (
              <p className="px-3 py-4 text-center text-sm text-slate-400">{active.length === 0 ? "No active employees yet." : "No employee matches the search."}</p>
            ) : shown.map((s) => (
              <label key={s.id} className={`flex cursor-pointer items-center gap-2 border-b border-slate-50 px-3 py-2 text-sm last:border-0 hover:bg-slate-50 ${ids.includes(s.id) ? "bg-brand-50/40" : ""}`}>
                <input type="checkbox" checked={ids.includes(s.id)} onChange={(e) => toggle(s.id, e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                <span className="text-ink-800">{nameOf(s)}</span>
                <span className="text-xs text-slate-400">{[s.employee_no, s.designation].filter(Boolean).join(" · ")}</span>
                {hasStructure(payrollOf(s)) && <span className="ml-auto text-xs text-emerald-700">{payrollOf(s)?.template || "Structure assigned"}</span>}
              </label>
            ))}
          </div>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <Lbl req>Salary Templates</Lbl>
            <Sel value={template} onChange={pickTemplate} options={templates} placeholder={structures.isLoading ? "Loading…" : "Select…"} />
            {!structures.isLoading && templates.length === 0 && (
              <p className="mt-1 text-xs text-slate-500">
                {structures.isError ? "Couldn't load the salary structures." : "No salary structures yet."}{" "}
                <Link href="/employee-salary/salary-structure" className="font-semibold text-brand-700 hover:underline">Create one</Link>
              </p>
            )}
          </div>
        </div>

        {clashes.length > 0 && (
          <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="alert">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>This template deducts {clashes.map((h) => h.replace(/\s*\[[^\]]*\]\s*/g, " ").replace(/\s*\(deduction\)/i, "")).join(", ")}, and the same is on in Payroll Rules ({rulesOn.join(", ")}), so it would be taken twice. Take it out of Deductions below, or out of the template.</span>
          </p>
        )}

        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <div><Lbl req>Basic Salary</Lbl><input value={basic} onChange={(e) => setBasic(e.target.value)} inputMode="decimal" placeholder="0" className={inp} /></div>
          <div><Lbl>HRA</Lbl><input value={hra} onChange={(e) => setHra(e.target.value)} inputMode="decimal" placeholder="0" className={inp} /></div>
          <div><Lbl>DA</Lbl><input value={da} onChange={(e) => setDa(e.target.value)} inputMode="decimal" placeholder="0" className={inp} /></div>
          <div><Lbl>Other Allowances</Lbl><input value={otherAllow} onChange={(e) => setOtherAllow(e.target.value)} inputMode="decimal" placeholder="0" className={inp} /></div>
          <div><Lbl>Deductions</Lbl><input value={deductions} onChange={(e) => setDeductions(e.target.value)} inputMode="decimal" placeholder="0" className={inp} /></div>
        </div>
        {/* Sheet round 9, BUG-102: these figures are not the take-home pay. */}
        <div className="mt-3 flex flex-wrap items-center gap-2" data-statutory-note>
          <p className="flex items-center gap-1.5 text-sm text-slate-600">
            <Info className="h-4 w-4 shrink-0 text-brand-600" />
            Statutory deductions (PF, ESI, PT) are applied separately at salary run, as per the Payroll Rules, so this is not the final take-home pay.
          </p>
          <PayrollRulesBadge />
        </div>

        <div className="mt-4">
          <Lbl req>Month Effective From</Lbl>
          <input value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} type="month" max={thisMonth()} placeholder="Month Effective From" className={inp} />
          <p className="mt-1 text-xs text-slate-500">Used for every salary generated from now on. For a change that reaches back into months already paid, with arrears, use Salary Revisions.</p>
        </div>
        <div className="mt-4">
          <Lbl>Remarks</Lbl>
          <textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={3} placeholder="Enter Remarks" className={inp} />
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
          <p className="text-sm text-slate-500">
            Gross <span className="font-semibold text-slate-700">₹{(num(basic) + num(hra) + num(da) + num(otherAllow)).toLocaleString("en-IN")}</span>
            {" − "}deductions <span className="font-semibold text-slate-700">₹{num(deductions).toLocaleString("en-IN")}</span>
            {" = "}net <span className="font-semibold text-ink-900" data-net>₹{(num(basic) + num(hra) + num(da) + num(otherAllow) - num(deductions)).toLocaleString("en-IN")}</span>
            {ids.length > 1 && <span> for each of the {ids.length} employees</span>}
          </p>
          {rulesActive.size > 0 && (
            <div className="w-full rounded-xl border border-brand-100 bg-brand-50/50 px-4 py-3 text-sm text-ink-700" data-testid="rules-preview">
              <p>
                <span className="font-semibold text-ink-900">Payroll Rules on: {Array.from(rulesActive).map((c) => STATUTORY_LABELS[c]).join(", ")}.</span>{" "}
                These are deducted on each salary run, on top of the deductions above.
              </p>
              {num(basic) > 0 && (
                previewQ.isError ? (
                  <p className="mt-1 text-slate-500">Couldn&apos;t work out the rules&apos; deductions for these figures.</p>
                ) : previewQ.data ? (
                  <p className="mt-1">
                    {statutoryLines.length
                      ? statutoryLines.map((l) => `${l.label} ${inr(l.amount)}`).join(" + ")
                      : "Nothing is due under the rules on these figures"}
                    {previewQ.data.off_for_employee.length > 0 && (
                      <span className="text-slate-500"> ({previewQ.data.off_for_employee.map((c) => STATUTORY_LABELS[c]).join(", ")} switched off for this employee in Bank & Pay Details)</span>
                    )}
                    {" → "}estimated net <span className="font-semibold text-ink-900" data-rules-net>{inr(previewQ.data.net)}</span> a month
                    <span className="text-slate-500"> before loss of pay and loan instalments{ids.length > 1 ? "; each employee's own PF / ESI / PT / TDS switches (Bank & Pay Details) still apply" : ""}.</span>
                  </p>
                ) : (
                  <p className="mt-1 text-slate-500">Working out the rules&apos; deductions…</p>
                )
              )}
            </div>
          )}
          <button onClick={submit} disabled={saveMut.isPending} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{saveMut.isPending ? "Saving…" : ids.length > 1 ? `Assign to ${ids.length} employees` : ids.length === 1 ? "Assign to 1 employee" : "Assign"}</button>
        </div>
      </section>

      {stale.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" data-stale-payslips>
          <p className="font-semibold">{stale.length} payslip{stale.length === 1 ? " was" : "s were"} generated before this and {stale.length === 1 ? "is" : "are"} not paid yet, so {stale.length === 1 ? "it still has" : "they still have"} the old figures:</p>
          <p className="mt-1">{stale.slice(0, 8).map((x) => `${x.name} (${monthName(x.month)})`).join(", ")}{stale.length > 8 ? ` and ${stale.length - 8} more` : ""}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => refreshMut.mutate(stale)} disabled={refreshMut.isPending} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60">
              <RefreshCw className={`h-4 w-4 ${refreshMut.isPending ? "animate-spin" : ""}`} /> {refreshMut.isPending ? "Updating…" : "Update them to the new structure"}
            </button>
            <button type="button" onClick={() => setStale([])} className="inline-flex h-9 items-center rounded-xl border border-amber-300 bg-white px-4 text-sm font-semibold text-amber-800 hover:bg-amber-100">Leave them as they are</button>
          </div>
        </section>
      )}

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Assigned Salary Structure List</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[1100px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Employee</th><th className="px-4 py-3">Salary Template</th><th className="px-4 py-3 text-right">Basic</th><th className="px-4 py-3 text-right">Allowances</th><th className="px-4 py-3 text-right">Deductions</th><th className="px-4 py-3 text-right">Net (before PF/ESI/PT)</th><th className="px-4 py-3">Effective From</th><th className="px-4 py-3">Updated</th><th className="px-4 py-3">Remarks</th><th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-400">No salary structure assigned yet</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.employeeName}<div className="text-xs font-normal text-slate-400">{r.employeeNo}</div></td>
                  <td className="px-4 py-3 text-ink-700">{r.template}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-ink-700">₹{r.basic.toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-ink-700">₹{r.allowances.toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-rose-600">₹{r.deductions.toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink-900">₹{(r.basic + r.allowances - r.deductions).toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 text-ink-700">{r.createDate}</td>
                  <td className="px-4 py-3 text-ink-700">{r.effectiveFrom}</td>
                  <td className="px-4 py-3 text-ink-700">{r.remarks}</td>
                  <td className="px-4 py-3 text-ink-700">
                    <button onClick={() => editEmployee(r.id)} className="font-semibold text-brand-600 hover:text-brand-700">Edit</button>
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

      <Toast message={toast} />
    </div>
  );
}
