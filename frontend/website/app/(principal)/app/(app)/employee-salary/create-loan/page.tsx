"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

export default function CreateSalaryLoanPage() {
  const [toast, notify] = useToast();

  const { data } = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const employees = useMemo(
    () => (data?.items ?? []).map((s) => ({ value: s.id, label: `${s.first_name} ${s.last_name ?? ""}`.trim() || s.employee_no })),
    [data]
  );

  const [employee, setEmployee] = useState("");
  const [amount, setAmount] = useState("");
  const [tenure, setTenure] = useState("");
  const [remarks, setRemarks] = useState("");

  const emi = useMemo(() => {
    const a = Number(amount), t = Number(tenure);
    return a > 0 && t > 0 ? a / t : 0;
  }, [amount, tenure]);

  const create = useMutation({
    mutationFn: () =>
      api.createStaffLoan({
        staff_id: employee,
        amount: Number(amount),
        installments: Number(tenure),
        reason: remarks.trim() || undefined,
      }),
    onSuccess: () => {
      notify("Salary loan created ✓");
      setEmployee(""); setAmount(""); setTenure(""); setRemarks("");
    },
    onError: () => notify("Could not create salary loan"),
  });

  function submit() {
    if (create.isPending) return;
    if (!employee) return notify("Please select an employee");
    if (!(Number(amount) > 0)) return notify("Loan amount is required");
    if (!(Number(tenure) > 0)) return notify("Loan tenure is required");
    if (!remarks.trim()) return notify("Remarks are required");
    create.mutate();
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"New Staff Loan"}</PageTitle>

      {/* Loan */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Employee Salary Loan</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <div><Lbl req>Select Employee</Lbl><Sel value={employee} onChange={setEmployee} options={employees} placeholder="Select Employee" /></div>
          <div><Lbl req>Loan Amount</Lbl><input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" min={0} placeholder="Loan Amount" className={inp} /></div>
          <div><Lbl req>Loan Tenure(In Months)</Lbl><input value={tenure} onChange={(e) => setTenure(e.target.value)} type="number" min={0} placeholder="Loan Tenure" className={inp} /></div>
        </div>
        <div className="mt-4">
          <Lbl req>Remarks</Lbl>
          <textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={3} placeholder="Enter Remarks" className={inp} />
        </div>
        <div className="mt-5 flex items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <p className="text-sm text-slate-500">
            {emi > 0 ? <>Estimated monthly EMI: <span className="font-semibold text-slate-700">₹{emi.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span></> : " "}
          </p>
          <button onClick={submit} disabled={create.isPending} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">{create.isPending ? "Submitting…" : "Submit"}</button>
        </div>
      </section>

      <Toast message={toast} />
    </div>
  );
}
