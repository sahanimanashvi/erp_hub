"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type PayrollDetails } from "@skolar/api";
import { CheckCircle2, Search, TriangleAlert, X } from "lucide-react";
import Link from "@principal/link";
import { Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel, Select } from "@principal/lib/ledger-ui";
import { SearchSelect } from "@principal/components/SearchSelect";
import { BANK_OPTIONS, bankOfIfsc } from "@principal/lib/indian-banks";

/**
 * Employee Payroll Details: what the payroll run and its files need from each employee beyond the salary
 * structure. UAN and ESIC number (for the PF and ESI returns), PAN and tax regime (for TDS), declared deductions
 * (old regime), the bank account the salary goes to, and whether PF, ESI, professional tax or TDS apply to them.
 */

type Draft = { statutory: PayrollDetails["statutory"]; bank: PayrollDetails["bank"] };
type Rules = { pf?: { enabled?: boolean }; esi?: { enabled?: boolean }; pt?: { enabled?: boolean }; tds?: { enabled?: boolean } };
type Scheme = "pf" | "esi" | "pt" | "tds";

/**
 * Whether PF / ESI / PT / TDS applies to the employee, which is what its tick
 * shows: it does unless it is unticked for them. That is how the payroll run
 * deducts once the school switches the scheme on in Payroll Rules, and how the
 * API decides (payroll_files.applies). The number a scheme is filed under is
 * required, and starred, exactly while it applies, so UAN and ESIC IP number
 * carry their star as the form opens (Principal BUG-32, BUG-35, round 6:
 * following the school's switch, off by default, opened it with no star). The
 * PAN is starred for everyone (sheet round 10, BUG-21), not by the TDS tick.
 */
function appliesTo(st: PayrollDetails["statutory"], k: Scheme): boolean {
  return st[k] !== false;
}

/** A PAN's shape, as the API checks it: 5 letters, 4 digits, a letter. */
const PAN_SHAPE = /^[A-Z]{5}\d{4}[A-Z]$/;

/**
 * What is wrong with one box, said under it while typing (BUG-34): a part-typed
 * value is left alone until it is as long as it can be or the box is left.
 * The PAN's 4th letter is a caution, not a refusal: a person's PAN has P there
 * (C is a company, F a firm), so another letter is most likely a typing slip.
 */
function panNote(pan: string, done: boolean): { text: string; tone: "error" | "warn" } | null {
  if (!pan || (!done && pan.length < 10)) return null;
  if (!PAN_SHAPE.test(pan)) return { text: "A PAN is 5 letters, 4 digits and a letter, like ABCPE1234F.", tone: "error" };
  if (pan[3] !== "P") return { text: `The 4th letter of a person's PAN is P; this one has ${pan[3]}, which is a company's, firm's or trust's. Check it against the PAN card.`, tone: "warn" };
  return null;
}
/**
 * How the salary is paid (Principal BUG-34, round 7). The owner's rule: the
 * salary bank account (holder, account number, IFSC) is required, and starred,
 * only while the salary goes by bank transfer; cash or cheque leaves it
 * optional. Kept in the bank details JSON; an employee saved before the mode
 * existed has none, which reads as a bank transfer, as the API reads it.
 */
type PayMode = "bank" | "cash" | "cheque";
const PAY_MODES: Array<{ value: PayMode; label: string }> = [
  { value: "bank", label: "Bank transfer" },
  { value: "cash", label: "Cash" },
  { value: "cheque", label: "Cheque" },
];
function payMode(bank: PayrollDetails["bank"]): PayMode {
  return bank.pay_mode === "cash" || bank.pay_mode === "cheque" ? bank.pay_mode : "bank";
}
/** The bank fields a bank transfer needs, with what the refusal calls each. */
const BANK_REQUIRED = [
  { key: "holder", what: "the account holder's name" },
  { key: "account_no", what: "the account number" },
  { key: "ifsc", what: "the IFSC" },
] as const;

function ifscNote(ifsc: string, done: boolean): string | null {
  if (!ifsc || (!done && ifsc.length < 11)) return null;
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc) ? null : "An IFSC is 11 characters: 4 letters, a 0, then 6 letters or digits (like HDFC0001234).";
}
function accountNote(acct: string, done: boolean): string | null {
  if (!acct || !done) return null;
  return /^\d{6,20}$/.test(acct) ? null : "An account number is 6 to 20 digits.";
}

/** A field label whose red star says the field must be filled; the hint says when. */
function ReqField({ label, required, hint, children }: { label: string; required: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">
        {label}
        {required && <span className="text-rose-600" aria-hidden="true"> *</span>}
        {required && <span className="sr-only"> (required)</span>}
      </span>
      {children}
      {hint && <span className={`mt-1 block text-xs ${required ? "font-medium text-rose-600/80" : "text-slate-400"}`}>{hint}</span>}
    </label>
  );
}

export default function PayrollDetailsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["payroll-details"], queryFn: () => api.payrollDetails() });
  // PF, ESI, PT and TDS are switched on for the school in Payroll Rules; until
  // then each tick says so beside it (deductions start once it is on).
  const rulesQ = useQuery({ queryKey: ["setting", "payroll_rules"], queryFn: () => api.getSetting("payroll_rules").catch(() => null) });
  const rules = (rulesQ.data?.value ?? {}) as Rules;
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<PayrollDetails | null>(null);
  const [draft, setDraft] = useState<Draft>({ statutory: {}, bank: {} });
  const [err, setErr] = useState("");
  // Applies to the employee (not unticked for them): the number it is filed
  // under is then required, and its label carries the star.
  const needUan = appliesTo(draft.statutory, "pf");
  const needEsic = appliesTo(draft.statutory, "esi");
  // PAN is required of every employee, whatever the TDS tick (sheet round 10,
  // BUG-21): payroll, Form 16 and the 24Q return name each employee by it. The
  // UAN stays tied to PF, as an employee outside PF has none.
  const needPan = true;
  // Paid by bank transfer: holder, account number and IFSC are required and starred.
  const needBank = payMode(draft.bank) === "bank";
  // After a refused Save, an empty required box is outlined as well as named.
  const [tried, setTried] = useState(false);
  // Boxes the cursor has left, so their notes show without waiting for Save.
  const [left, setLeft] = useState<Record<string, boolean>>({});
  const leave = (k: string) => setLeft((m) => (m[k] ? m : { ...m, [k]: true }));
  const miss = (required: boolean, v: unknown) => tried && required && !String(v ?? "").trim();

  /** What is wrong with the draft, in words, before it is sent; null when fine. */
  function problem(): string | null {
    const s = draft.statutory, b = draft.bank;
    // Each rule only when the save changes a field it reads, as the API does:
    // correcting an IFSC is not refused for a UAN missing since before PF was on.
    const was = { statutory: (editing?.statutory ?? {}) as Record<string, unknown>, bank: (editing?.bank ?? {}) as Record<string, unknown> };
    const norm = (v: unknown) => (v == null ? "" : String(v).trim());
    const st = (k: string) => norm((s as Record<string, unknown>)[k]) !== norm(was.statutory[k]);
    const bk = (k: string) => norm((b as Record<string, unknown>)[k]) !== norm(was.bank[k]);
    // A starred box is never left empty on this form, whatever else the save
    // changes: the star is the promise (BUG-32/35). The API holds the same rule
    // whenever the tick or the number itself changes.
    if (needUan && !s.uan) return "PF applies to this employee, so enter their 12-digit UAN (or untick PF).";
    if (st("uan") && s.uan && !/^\d{12}$/.test(s.uan)) return "A UAN is 12 digits.";
    if (needEsic && !s.esic_no) return "ESI applies to this employee, so enter their ESIC IP number (or untick ESI).";
    if (st("esic_no") && s.esic_no && !/^\d{10,17}$/.test(s.esic_no)) return "An ESIC IP number is 10 to 17 digits.";
    if (needPan && !s.pan) return "Enter the employee's PAN: it is required for every employee (5 letters, 4 digits and a letter, like ABCPE1234F).";
    if (st("pan") && s.pan && !PAN_SHAPE.test(s.pan)) return "A PAN is 5 letters, 4 digits and a letter, like ABCPE1234F.";
    // Starred while the salary goes by bank transfer, so never left empty then (BUG-34, round 7).
    if (needBank) {
      for (const f of BANK_REQUIRED) {
        if (!String(b[f.key] ?? "").trim()) return `Salary is paid by bank transfer, so enter ${f.what} (or choose Cash or Cheque).`;
      }
    }
    if (!(bk("account_no") || bk("ifsc"))) {
      return st("pan") && s.pan && (q.data ?? []).some((r) => r.staff_id !== editing?.staff_id && (r.statutory.pan ?? "").toUpperCase() === s.pan)
        ? `PAN ${s.pan} is already recorded for another employee. A PAN belongs to one person.` : null;
    }
    if (st("pan") && s.pan && (q.data ?? []).some((r) => r.staff_id !== editing?.staff_id && (r.statutory.pan ?? "").toUpperCase() === s.pan)) {
      return `PAN ${s.pan} is already recorded for another employee. A PAN belongs to one person.`;
    }
    if (bk("account_no") && b.account_no && !/^\d{6,20}$/.test(b.account_no)) return "An account number is 6 to 20 digits.";
    if (bk("ifsc") && b.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(b.ifsc)) return "An IFSC is 11 characters: 4 letters, a 0, then 6 letters or digits (like HDFC0001234).";
    if ((b.account_no && !b.ifsc) || (b.ifsc && !b.account_no)) return "Enter both the account number and its IFSC.";
    // One account number is one employee's, whichever IFSC it was typed with;
    // the same IFSC with another account number is a colleague at the branch.
    const twin = (q.data ?? []).find((r) => r.staff_id !== editing?.staff_id && b.account_no && r.bank.account_no === b.account_no);
    if (twin) return `Account ${b.account_no} is already ${twin.name}'s salary account${twin.bank.ifsc ? ` at ${twin.bank.ifsc}` : ""}. One account takes one employee's salary.`;
    return null;
  }
  const save = useMutation({
    mutationFn: () => {
      const clean = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === "" ? null : v])) as T;
      return api.savePayrollDetails(editing!.staff_id, { statutory: clean(draft.statutory), bank: clean(draft.bank) });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["payroll-details"] });
      setEditing(null);
      notify("Saved");
    },
    onError: (e) => setErr(errText(e, "Could not save; check the formats")),
  });
  const rows = useMemo(() => {
    const t = search.trim().toLowerCase();
    return (q.data ?? []).filter((r) => !t || `${r.name} ${r.employee_no} ${r.designation}`.toLowerCase().includes(t));
  }, [q.data, search]);
  // Only a bank transfer needs an account; a cash or cheque salary is not "missing" one.
  const missingBank = (q.data ?? []).filter((r) => payMode(r.bank) === "bank" && (!r.bank.account_no || !r.bank.ifsc)).length;
  const open = (r: PayrollDetails) => {
    setEditing(r);
    setErr("");
    setTried(false);
    setLeft({});
    setDraft({ statutory: { ...r.statutory }, bank: { ...r.bank } });
  };
  // Others paid at the branch this IFSC names: said, not refused, so a mistyped
  // account number at a shared branch is easier to spot.
  const sameBranch = useMemo(() => {
    const ifsc = (draft.bank.ifsc ?? "").toUpperCase();
    if (!editing || ifsc.length !== 11) return [];
    return (q.data ?? []).filter((r) => r.staff_id !== editing.staff_id && (r.bank.ifsc ?? "").toUpperCase() === ifsc).map((r) => r.name);
  }, [draft.bank.ifsc, editing, q.data]);
  const st = (k: keyof Draft["statutory"], v: unknown) => { setErr(""); setDraft({ ...draft, statutory: { ...draft.statutory, [k]: v } }); };
  const bk = (k: keyof Draft["bank"], v: unknown) => { setErr(""); setDraft({ ...draft, bank: { ...draft.bank, [k]: v } }); };
  // An IFSC names its bank (its first 4 letters): fill Bank from it unless the
  // office picked or typed another one (sheet round 9, BUG-19).
  const setIfsc = (ifsc: string) => {
    setErr("");
    setDraft((d) => {
      const auto = bankOfIfsc(ifsc);
      const prev = d.bank.bank_name ?? "";
      const keep = prev && prev !== bankOfIfsc(d.bank.ifsc ?? "");
      return { ...d, bank: { ...d.bank, ifsc, ...(auto && !keep ? { bank_name: auto } : {}) } };
    });
  };

  return (
    <div className="w-full space-y-5">
      <Heading title="Bank & Pay Details" />
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (
        <Panel
          title={`${q.data!.length} employees${missingBank ? ` · ${missingBank} without a bank account` : ""}`}
          action={
            <span className="flex flex-wrap items-center gap-3">
            {/* Salaries are set on Assign Salary Structure, which can give one
                structure to many employees at once. */}
            <Link href="/employee-salary/assign-structure" className="text-sm font-semibold text-brand-700 hover:underline">Assign salary to many</Link>
            <span className="relative block w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search employees" className={`${inp} h-10 pl-9`} />
            </span>
            </span>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Employee</th>
                  <th className="px-3 py-3">Salary</th>
                  <th className="px-3 py-3">UAN</th>
                  <th className="px-3 py-3">ESIC</th>
                  <th className="px-3 py-3">PAN · regime</th>
                  <th className="px-3 py-3">Bank account</th>
                  <th className="rounded-r-xl px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.staff_id}>
                    <td className="px-3 py-2.5">
                      <span className="font-semibold text-ink-900">{r.name}</span>
                      <span className="block text-xs text-slate-400">
                        {r.employee_no} · {r.designation}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">
                      {r.has_structure ? "Structure assigned" : r.basic ? `Basic ₹${Number(r.basic).toLocaleString("en-IN")}` : <span className="text-amber-600">None yet</span>}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs">{r.statutory.uan ?? <span className="text-slate-300">—</span>}</td>
                    <td className="px-3 py-2.5 font-mono text-xs">{r.statutory.esic_no ?? <span className="text-slate-300">—</span>}</td>
                    <td className="px-3 py-2.5 text-xs">
                      <span className="font-mono">{r.statutory.pan ?? "—"}</span>
                      <span className="block text-slate-400">{r.statutory.regime ? `${r.statutory.regime} regime` : "school default"}</span>
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      {payMode(r.bank) !== "bank" && !(r.bank.account_no && r.bank.ifsc) ? (
                        <span className="text-slate-500">Paid by {payMode(r.bank)}</span>
                      ) : r.bank.account_no && r.bank.ifsc ? (
                        <span className="flex items-center gap-1 text-ink-800">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> ••••{r.bank.account_no.slice(-4)} · {r.bank.ifsc}
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-amber-600">
                          <TriangleAlert className="h-3.5 w-3.5" /> Missing
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button type="button" onClick={() => open(r)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {editing && (
        <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label={`Payroll details for ${editing.name}`}>
          <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-start justify-between">
              <div>
                <h2 className="text-lg font-bold text-ink-900">{editing.name}</h2>
                <p className="text-sm text-slate-500">
                  {editing.employee_no} · {editing.designation}
                </p>
              </div>
              <button type="button" onClick={() => setEditing(null)} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <h3 className="mb-2 text-sm font-bold text-ink-900">Statutory</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <ReqField label="UAN (12 digits)" required={needUan} hint={needUan ? "Required when PF applies: PF is ticked for this employee (untick PF below if it does not apply)." : "Required when PF applies. Not needed while PF is unticked below."}>
                <input data-testid="uan" aria-required={needUan} value={draft.statutory.uan ?? ""} onChange={(e) => st("uan", e.target.value.replace(/\D/g, "").slice(0, 12))} inputMode="numeric" className={`${inp} ${miss(needUan, draft.statutory.uan) ? "border-rose-400 ring-2 ring-rose-100" : ""}`} />
              </ReqField>
              <ReqField label="ESIC IP number" required={needEsic} hint={needEsic ? "Required: ESI applies to this employee (untick ESI below if it does not, e.g. gross pay above the ESI limit)." : "Required once ESI is ticked below."}>
                <input data-testid="esic" aria-required={needEsic} value={draft.statutory.esic_no ?? ""} onChange={(e) => st("esic_no", e.target.value.replace(/\D/g, "").slice(0, 17))} inputMode="numeric" className={`${inp} ${miss(needEsic, draft.statutory.esic_no) ? "border-rose-400 ring-2 ring-rose-100" : ""}`} />
              </ReqField>
              <ReqField label="PAN" required={needPan} hint="Required for every employee: 5 letters, 4 digits and a letter, like ABCPE1234F.">
                <input data-testid="pan" aria-required={needPan} onBlur={() => leave("pan")} value={draft.statutory.pan ?? ""} onChange={(e) => st("pan", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10))} placeholder="ABCPE1234F" className={`${inp} ${miss(needPan, draft.statutory.pan) || panNote(draft.statutory.pan ?? "", !!left.pan)?.tone === "error" ? "border-rose-400 ring-2 ring-rose-100" : ""}`} />
                {(() => {
                  const n = panNote(draft.statutory.pan ?? "", !!left.pan);
                  const twin = draft.statutory.pan && (draft.statutory.pan.length === 10) && (q.data ?? []).find((r) => r.staff_id !== editing.staff_id && (r.statutory.pan ?? "").toUpperCase() === draft.statutory.pan);
                  if (twin) return <span data-testid="pan-note" className="mt-1 block text-xs font-semibold text-rose-600">PAN {draft.statutory.pan} is already {twin.name}&apos;s. A PAN belongs to one person.</span>;
                  return n ? <span data-testid="pan-note" className={`mt-1 block text-xs font-semibold ${n.tone === "error" ? "text-rose-600" : "text-amber-700"}`}>{n.text}</span> : null;
                })()}
              </ReqField>
              <Field label="Tax regime">
                <Select value={draft.statutory.regime ?? ""} onChange={(v) => st("regime", v || null)}>
                  <option value="">School default</option>
                  <option value="new">New regime</option>
                  <option value="old">Old regime</option>
                </Select>
              </Field>
              {draft.statutory.regime === "old" && (
                <>
                  <Field label="80C investments, other than PF (₹ a year)">
                    <input type="number" min={0} value={draft.statutory.declared_80c ?? ""} onChange={(e) => st("declared_80c", e.target.value === "" ? null : Number(e.target.value))} className={inp} />
                  </Field>
                  <Field label="Other deductions (₹ a year)" hint="80D, HRA exemption, home loan interest…">
                    <input type="number" min={0} value={draft.statutory.declared_other ?? ""} onChange={(e) => st("declared_other", e.target.value === "" ? null : Number(e.target.value))} className={inp} />
                  </Field>
                </>
              )}
            </div>
            <p className="mt-4 text-xs font-semibold text-slate-500">Applies to this employee</p>
            <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
              {(["pf", "esi", "pt", "tds"] as const).map((k) => (
                <label key={k} className="flex items-center gap-2 text-sm text-ink-800">
                  <input type="checkbox" data-testid={`applies-${k}`} checked={appliesTo(draft.statutory, k)} onChange={(e) => st(k, e.target.checked)} />
                  {{ pf: "PF", esi: "ESI", pt: "Professional tax", tds: "TDS" }[k]}
                  {!rules[k]?.enabled && <span className="text-xs text-slate-400">(not switched on in Payroll Rules yet)</span>}
                </label>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-400">Each applies unless unticked here. PF needs the UAN and ESI the ESIC IP number; the PAN is needed whatever is ticked. Deductions are made once the school switches each on in Payroll Rules.</p>
            <h3 className="mb-2 mt-6 text-sm font-bold text-ink-900">Salary bank account</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Salary paid by" hint={needBank ? "Bank transfer: the account holder, account number and IFSC are required." : "Cash or cheque: the bank account is optional."}>
                <Select value={payMode(draft.bank)} onChange={(v) => bk("pay_mode", v)}>
                  {PAY_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </Select>
              </Field>
              <div className="hidden sm:block" />
              <ReqField label="Account holder" required={needBank}>
                <input data-testid="holder" aria-required={needBank} value={draft.bank.holder ?? ""} onChange={(e) => bk("holder", e.target.value)} placeholder={editing.name} className={`${inp} ${miss(needBank, draft.bank.holder) ? "border-rose-400 ring-2 ring-rose-100" : ""}`} />
                {miss(needBank, draft.bank.holder) && <span data-testid="holder-required" className="mt-1 block text-xs font-semibold text-rose-600">Enter the name on the bank account: the salary goes by bank transfer.</span>}
              </ReqField>
              <Field label="Bank">
                {/* A list to pick from; a bank not on it is typed and kept (BUG-19). */}
                <SearchSelect
                  value={draft.bank.bank_name ?? ""}
                  onChange={(v) => bk("bank_name", v)}
                  options={BANK_OPTIONS}
                  placeholder="Select bank"
                  searchPlaceholder="Search bank…"
                  emptyText="Not listed — type it to use it"
                  allowCustom
                />
              </Field>
              <ReqField label="Account number" required={needBank}>
                <input data-testid="account-no" aria-required={needBank} onBlur={() => leave("account_no")} value={draft.bank.account_no ?? ""} onChange={(e) => bk("account_no", e.target.value.replace(/\D/g, "").slice(0, 20))} inputMode="numeric" className={`${inp} ${miss(needBank, draft.bank.account_no) ? "border-rose-400 ring-2 ring-rose-100" : ""}`} />
                {(() => {
                  const acct = draft.bank.account_no ?? "";
                  if (miss(needBank, acct)) return <span data-testid="account-note" className="mt-1 block text-xs font-semibold text-rose-600">Enter the account number: the salary goes by bank transfer.</span>;
                  const twin = acct.length >= 6 && (q.data ?? []).find((r) => r.staff_id !== editing.staff_id && r.bank.account_no === acct);
                  const why = twin ? `Already ${twin.name}'s salary account${twin.bank.ifsc ? ` at ${twin.bank.ifsc}` : ""}. One account takes one employee's salary.` : accountNote(acct, !!left.account_no);
                  return why ? <span data-testid="account-note" className="mt-1 block text-xs font-semibold text-rose-600">{why}</span> : null;
                })()}
              </ReqField>
              <ReqField label="IFSC" required={needBank}>
                <input data-testid="ifsc" aria-required={needBank} onBlur={() => leave("ifsc")} value={draft.bank.ifsc ?? ""} onChange={(e) => setIfsc(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 11))} placeholder="HDFC0001234" className={`${inp} ${miss(needBank, draft.bank.ifsc) ? "border-rose-400 ring-2 ring-rose-100" : ""}`} />
                {miss(needBank, draft.bank.ifsc)
                  ? <span data-testid="ifsc-note" className="mt-1 block text-xs font-semibold text-rose-600">Enter the IFSC: the salary goes by bank transfer.</span>
                  : ifscNote(draft.bank.ifsc ?? "", !!left.ifsc) && <span data-testid="ifsc-note" className="mt-1 block text-xs font-semibold text-rose-600">{ifscNote(draft.bank.ifsc ?? "", !!left.ifsc)}</span>}
                {/* Others paid at this branch: said, not refused (an info line, not the required-field red). */}
                {sameBranch.length > 0 && <span className="mt-1 block text-xs text-slate-400">Same branch as {sameBranch.slice(0, 3).join(", ")}{sameBranch.length > 3 ? ` and ${sameBranch.length - 3} more` : ""}. That is fine; each needs their own account number.</span>}
              </ReqField>
            </div>
            {err && <p className="mt-4 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className={btnGhost}>
                Cancel
              </button>
              <button type="button" disabled={save.isPending} onClick={() => { const why = problem(); setTried(true); if (why) setErr(why); else save.mutate(); }} className={btnPrimary}>
                {save.isPending ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
      <Toast message={toast} />
    </div>
  );
}
