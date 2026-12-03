"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api, ApiClientError, type PayrollFile } from "@skolar/api";
import { Download, Info, TriangleAlert } from "lucide-react";
import { btnGhost, btnPrimary, downloadCsv, errText, Field, Heading, inp, Loading, money, Panel } from "@principal/lib/ledger-ui";

/**
 * Salary Register & Files: a month's payroll head by head, and the files that go out of the school. The bank's
 * salary upload, the EPFO ECR return and the ESI contribution sheet. Before the month is generated it shows each
 * employee's unpaid days, so they can be checked first.
 */

const thisMonth = () => new Date().toISOString().slice(0, 7);
const LABEL: Record<string, string> = { bank: "Bank salary file", pf_ecr: "PF ECR return", esi: "ESI contribution file" };

function save(f: PayrollFile) {
  const url = URL.createObjectURL(new Blob([f.content], { type: f.filename.endsWith(".csv") ? "text/csv" : "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = f.filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function SalaryRegisterPage() {
  const [month, setMonth] = useState(thisMonth());
  const regQ = useQuery({ queryKey: ["payroll-register", month], queryFn: () => api.payrollRegister(month), retry: false });
  const notGenerated = regQ.error instanceof ApiClientError && regQ.error.status === 404;
  const lopQ = useQuery({ queryKey: ["payroll-lop", month], queryFn: () => api.payrollLop(month), enabled: notGenerated });
  const [fileMsg, setFileMsg] = useState<{ kind: string; f?: PayrollFile; err?: string } | null>(null);
  const [busy, setBusy] = useState("");
  const r = regQ.data;

  const download = async (kind: "bank" | "pf_ecr" | "esi") => {
    setBusy(kind);
    try {
      const f = await api.payrollFile(kind, month);
      setFileMsg({ kind, f });
      if (f.count > 0) save(f);
    } catch (e) {
      setFileMsg({ kind, err: errText(e, "Could not build the file") });
    } finally {
      setBusy("");
    }
  };
  const earnHeads = (r?.heads ?? []).filter((h) => h.kind === "earning");
  const dedHeads = (r?.heads ?? []).filter((h) => h.kind === "deduction");
  const amountOf = (lines: Array<{ code: string; amount: number }>, code: string) => lines.find((l) => l.code === code)?.amount ?? 0;

  return (
    <div className="w-full space-y-5">
      <Heading title="Salary Register & Files" />
      <Panel>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Month">
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={inp} />
          </Field>
          {r && (
            <>
              {(["bank", "pf_ecr", "esi"] as const).map((k) => (
                <button key={k} type="button" disabled={!!busy} onClick={() => download(k)} className={k === "bank" ? btnPrimary : btnGhost}>
                  <Download className="h-4 w-4" /> {busy === k ? "Building…" : LABEL[k]}
                </button>
              ))}
            </>
          )}
        </div>
        {fileMsg && (
          <div className={`mt-4 rounded-xl px-4 py-3 text-sm ${fileMsg.err || fileMsg.f?.warnings.length ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-700"}`}>
            {fileMsg.err ? (
              fileMsg.err
            ) : (
              <>
                <p className="font-semibold">
                  {LABEL[fileMsg.kind]}: {fileMsg.f!.count} {fileMsg.f!.count === 1 ? "employee" : "employees"}
                  {fileMsg.f!.total !== undefined && `, ${money(fileMsg.f!.total)}`}
                  {fileMsg.f!.count === 0 && " (nothing to put in it, so no file was saved)"}
                </p>
                {fileMsg.f!.warnings.length > 0 && (
                  <ul className="mt-1 list-disc pl-5">
                    {fileMsg.f!.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
                {fileMsg.f!.warnings.length > 0 && (
                  <p className="mt-1">
                    Add the missing details in{" "}
                    <Link href="/employee-salary/payroll-details" className="font-semibold underline">
                      Bank & Pay Details
                    </Link>
                    .
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </Panel>

      {regQ.isLoading ? (
        <Loading />
      ) : notGenerated ? (
        <Panel title="Not generated yet">
          <p className="mb-4 text-sm text-slate-600">
            The salary for this month has not been generated.{" "}
            <Link href="/employee-salary/create-payment" className="font-semibold text-brand-700 underline">
              Run Payroll
            </Link>{" "}
            generates it. With loss of pay switched on in Payroll Rules, these days will not be paid:
          </p>
          {lopQ.isLoading ? (
            <Loading />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                    <th className="rounded-l-xl px-3 py-3">Employee</th>
                    <th className="px-3 py-3 text-right">Absent</th>
                    <th className="px-3 py-3 text-right">On paid leave</th>
                    <th className="px-3 py-3 text-right">Unpaid leave</th>
                    <th className="rounded-r-xl px-3 py-3 text-right">Days not paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(lopQ.data ?? []).map((x) => (
                    <tr key={x.staff_id}>
                      <td className="px-3 py-2">
                        <span className="font-medium text-ink-900">{x.name}</span> <span className="text-xs text-slate-400">{x.employee_no}</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{x.absent}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{x.paid_leave}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{x.unpaid_leave}</td>
                      <td className={`px-3 py-2 text-right font-semibold tabular-nums ${x.lop ? "text-rose-600" : "text-slate-400"}`}>{x.lop || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      ) : regQ.isError ? (
        <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{errText(regQ.error, "Could not load the register")}</p>
      ) : r ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {[
              ["Gross", money(r.totals.gross)],
              ["Deductions", money(r.totals.deductions)],
              ["Net pay", money(r.totals.net)],
              ["Employer PF", money(r.totals.employer_pf)],
              ["Employer ESI", money(r.totals.employer_esi)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                <p className="text-xs font-medium text-slate-500">{k}</p>
                <p className="mt-1 text-xl font-bold text-ink-900">{v}</p>
              </div>
            ))}
          </div>
          <Panel
            title={`${r.items.length} payslip${r.items.length === 1 ? "" : "s"}`}
            action={
              <button
                type="button"
                onClick={() =>
                  downloadCsv(`salary-register-${month}`, ["Employee No", "Name", "Days paid", ...earnHeads.map((h) => h.label), "Gross", ...dedHeads.map((h) => h.label), "Deductions", "Net", "Employer PF", "Employer ESI", "Status"],
                    r.items.map((x) => [x.employee_no, x.name, x.paid_days ?? "", ...earnHeads.map((h) => amountOf(x.lines, h.code)), x.gross, ...dedHeads.map((h) => amountOf(x.lines, h.code)), x.deductions, x.net, x.employer.pf_total ?? 0, x.employer.esi ?? 0, x.status]))
                }
                className={btnGhost}
              >
                <Download className="h-4 w-4" /> Register (CSV)
              </button>
            }
          >
            {r.heads.length === 0 && (
              <p className="mb-3 flex gap-2 text-xs text-slate-500">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" /> These payslips were made before Payroll Rules were switched on, so only their totals are known.
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-right text-xs font-semibold text-slate-500">
                    <th className="rounded-l-xl px-3 py-3 text-left">Employee</th>
                    <th className="px-3 py-3">Days</th>
                    {earnHeads.map((h) => (
                      <th key={h.code} className="px-3 py-3">
                        {h.label}
                      </th>
                    ))}
                    <th className="px-3 py-3 text-ink-800">Gross</th>
                    {dedHeads.map((h) => (
                      <th key={h.code} className="px-3 py-3">
                        {h.label}
                      </th>
                    ))}
                    <th className="rounded-r-xl px-3 py-3 text-ink-800">Net</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-right tabular-nums">
                  {r.items.map((x) => (
                    <tr key={x.payslip_id}>
                      <td className="px-3 py-2 text-left">
                        <span className="font-semibold text-ink-900">{x.name}</span>
                        <span className="block text-xs text-slate-400">
                          {x.employee_no} · {x.status === "paid" ? "paid" : "pending"}
                          {!x.bank.account_no && <TriangleAlert className="ml-1 inline h-3 w-3 text-amber-500" aria-label="No bank account" />}
                        </span>
                      </td>
                      <td className="px-3 py-2">{x.paid_days !== null ? `${x.paid_days}/${x.working_days}` : "—"}</td>
                      {earnHeads.map((h) => (
                        <td key={h.code} className="px-3 py-2">
                          {amountOf(x.lines, h.code) ? money(amountOf(x.lines, h.code)) : ""}
                        </td>
                      ))}
                      <td className="px-3 py-2 font-semibold text-ink-900">{money(x.gross)}</td>
                      {dedHeads.map((h) => (
                        <td key={h.code} className="px-3 py-2 text-rose-700">
                          {amountOf(x.lines, h.code) ? money(amountOf(x.lines, h.code)) : ""}
                        </td>
                      ))}
                      <td className="px-3 py-2 font-bold text-ink-900">{money(x.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      ) : null}
    </div>
  );
}
