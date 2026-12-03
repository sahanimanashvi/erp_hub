"use client";

import Link from "@student/link";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, CheckCircle2, IndianRupee, Receipt, Wallet } from "lucide-react";
import { api, type Invoice, type PaymentTxn } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, Badge } from "@student/components/ui";
import { useStudents } from "@student/lib/student";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const money = (n: number) => `₹${inr.format(Math.round(n))}`;
const num = (s: string | null | undefined) => Number(s ?? 0);
function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
function tone(s: string): "green" | "amber" | "brand" | "slate" {
  if (s === "paid") return "green";
  if (s === "partial") return "brand";
  if (s === "pending" || s === "unpaid") return "amber";
  return "slate";
}

export default function FeesPage() {
  const { selected, isLoading: studentsLoading } = useStudents();

  const invoicesQ = useQuery({
    queryKey: ["student-invoices", selected?.id],
    enabled: !!selected,
    queryFn: () => api.invoicesForStudent(selected!.id),
  });
  const invoices: Invoice[] = useMemo(() => invoicesQ.data?.items ?? [], [invoicesQ.data]);

  const invoiceIds = invoices.map((i) => i.id).join(",");
  const paymentsQ = useQuery({
    queryKey: ["student-payments", invoiceIds],
    enabled: invoices.length > 0,
    queryFn: async () => {
      const pages = await Promise.all(invoices.map((i) => api.invoicePayments(i.id)));
      return pages.flatMap((p) => p.items).sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));
    },
  });

  const totals = useMemo(() => {
    // A cancelled invoice is not owed: it stays in the list, out of the sums.
    const live = invoices.filter((i) => i.status !== "cancelled");
    const total = live.reduce((s, i) => s + num(i.amount), 0);
    const paid = live.reduce((s, i) => s + num(i.amount_paid), 0);
    const open = live.filter((i) => i.status !== "paid");
    const nextDue = open.map((i) => i.due_date).filter((d): d is string => !!d).sort()[0];
    return { total, paid, outstanding: Math.max(0, total - paid), nextDue, pct: total ? Math.round((paid / total) * 100) : 0 };
  }, [invoices]);

  if (studentsLoading || invoicesQ.isLoading) return <Spinner />;
  if (invoicesQ.isError) return <ErrorState message="Could not load fees. Please try again." />;

  const kpis = [
    { label: "Total Fee", value: money(totals.total), icon: <Wallet className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600" },
    { label: "Paid", value: money(totals.paid), icon: <CheckCircle2 className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600", sub: `${totals.pct}% completed` },
    { label: "Outstanding", value: money(totals.outstanding), icon: <IndianRupee className="h-6 w-6" />, tile: "bg-rose-50 text-rose-600" },
    { label: "Next Due Date", value: fmtDate(totals.nextDue ?? null), icon: <CalendarDays className="h-6 w-6" />, tile: "bg-blue-50 text-blue-600" },
  ];

  return (
    <>
      <PageHeader
        title="Fees"
        subtitle={selected ? `Fee payments, dues and receipts for ${selected.first_name} ${selected.last_name ?? ""}.`.trim() : "Fee payments, dues and receipts."}
      />

      {/* KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.label} className="flex items-center gap-4">
            <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${k.tile}`}>{k.icon}</span>
            <div>
              <p className="text-xs text-slate-500">{k.label}</p>
              <p className="mt-0.5 text-lg font-bold text-ink-900">{k.value}</p>
              {k.sub && <p className="text-[11px] text-slate-400">{k.sub}</p>}
            </div>
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
        {/* Fee summary */}
        <Card className="p-0">
          <div className="border-b border-slate-100 px-6 py-4">
            <p className="font-bold text-ink-900">Fee Summary</p>
          </div>
          {invoices.length === 0 ? (
            <EmptyState title="No fees" hint="There are no invoices for this student yet." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="px-6 py-3 font-semibold">Fee Component</th>
                    <th className="px-3 py-3 font-semibold">Total</th>
                    <th className="px-3 py-3 font-semibold">Paid</th>
                    <th className="px-3 py-3 font-semibold">Due</th>
                    <th className="px-6 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {invoices.map((i) => (
                    <tr key={i.id}>
                      <td className="px-6 py-3 font-semibold text-ink-800">
                        <Link href={`/fees/invoice/${i.id}`} className="hover:text-brand-700 hover:underline" title="Open the invoice and its receipts">{i.title}</Link>
                        {i.invoice_no && <span className="block font-mono text-[11px] font-normal text-slate-400">{i.invoice_no}</span>}
                      </td>
                      <td className="px-3 py-3 text-ink-700">{money(num(i.amount))}</td>
                      <td className="px-3 py-3 text-emerald-600">{money(num(i.amount_paid))}</td>
                      <td className="px-3 py-3 text-rose-600">{i.status === "cancelled" ? "—" : money(Math.max(0, num(i.amount) - num(i.amount_paid)))}</td>
                      <td className="px-6 py-3"><Badge tone={tone(i.status)}>{i.status}</Badge></td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50/60 font-bold">
                    <td className="px-6 py-3 text-ink-900">Total</td>
                    <td className="px-3 py-3 text-ink-900">{money(totals.total)}</td>
                    <td className="px-3 py-3 text-emerald-700">{money(totals.paid)}</td>
                    <td className="px-3 py-3 text-rose-700">{money(totals.outstanding)}</td>
                    <td className="px-6 py-3 text-slate-500">{totals.pct}% paid</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* Recent transactions */}
        <Card>
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-brand-600" />
            <p className="font-bold text-ink-900">Recent Transactions</p>
          </div>
          {paymentsQ.isLoading ? (
            <div className="py-6"><Spinner /></div>
          ) : (paymentsQ.data ?? []).length === 0 ? (
            <p className="mt-4 text-sm text-slate-400">No payments recorded yet.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {(paymentsQ.data as PaymentTxn[]).map((p) => (
                <div key={p.id} className="flex items-center justify-between border-b border-slate-50 pb-3 last:border-0">
                  <div>
                    <Link href={`/fees/invoice/${p.invoice_id}`} className="font-mono text-sm font-semibold text-ink-800 hover:text-brand-700 hover:underline" title="Open the receipt">
                      {p.receipt_no || `RCP/${p.id.slice(0, 8).toUpperCase()}`}
                    </Link>
                    <p className="text-xs text-slate-400 capitalize">{p.method} · {fmtDate(p.created_at)}{p.reference ? ` · ${p.reference}` : ""}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold text-ink-900">{money(num(p.amount))}</p>
                    <p className="text-[11px] font-medium text-emerald-600 capitalize">{p.status}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="mt-5 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">
            Fees are paid by a parent/guardian from the Parent portal. This view is read-only.
          </p>
        </Card>
      </div>
    </>
  );
}
