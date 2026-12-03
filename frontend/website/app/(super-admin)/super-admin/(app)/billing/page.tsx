"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "@super-admin/link";
import { cp, type CpPaymentStatus, type CpRevenueSchool } from "@skolar/api";
import { FilterBar, FilterSearch, FilterSelect, Pager } from "@skolar/ui";
import { CalendarClock, CheckCircle2, Loader2, TrendingUp, Wallet } from "lucide-react";
import { Badge, Card, PageHeader } from "@super-admin/components/ui";
import { DataUnavailable } from "@super-admin/components/actions";
import { fmtDate } from "@super-admin/components/cp-kit";

/**
 * Billing — what schools pay the platform.
 *
 * This page used to list the schools' own fee invoices (money students pay
 * their school, which never reaches the platform) and said the platform "does
 * not bill schools — a plan carries no price". Plans do carry a price, and the
 * super admin records each school's payments on its profile; this reads both
 * through /api/cp/revenue, the summary the Dashboard and the Subscription &
 * Revenue reports read too, so the three agree.
 */
const PER = 25;

/** Paise to "₹1,23,456". */
const inr = (paise: number | null | undefined) =>
  `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round((paise ?? 0) / 100))}`;

// The same labels and colours as the payment pill on the school's profile.
const PAY_LABEL: Record<CpPaymentStatus, string> = {
  paid: "Paid", due_soon: "Due soon", overdue: "Overdue", trial: "Trial", cancelled: "Cancelled", not_set: "Not recorded",
};
const PAY_TONE: Record<CpPaymentStatus, string> = {
  paid: "bg-emerald-100 text-emerald-700", due_soon: "bg-amber-100 text-amber-700", overdue: "bg-red-100 text-red-600",
  trial: "bg-brand-100 text-brand-700", cancelled: "bg-slate-100 text-slate-500", not_set: "bg-slate-100 text-slate-500",
};
const SUB_LABEL: Record<string, string> = {
  active: "Active", trialing: "Trial", past_due: "Past due", cancelled: "Cancelled", expired: "Expired",
};
const SUB_TONE: Record<string, "green" | "brand" | "amber" | "slate"> = {
  active: "green", trialing: "brand", past_due: "amber", cancelled: "slate", expired: "amber",
};
const PAY_OPTIONS = (Object.keys(PAY_LABEL) as CpPaymentStatus[]).map((k) => ({ value: k, label: PAY_LABEL[k] }));
const RENEWAL_OPTIONS = [
  { value: "expiring", label: "Ends within 30 days" },
  { value: "expired", label: "Already expired" },
];

function daysText(days: number | null): string {
  if (days == null) return "";
  if (days === 0) return "today";
  return days > 0 ? `in ${days} day${days === 1 ? "" : "s"}` : `${-days} day${days === -1 ? "" : "s"} ago`;
}

export default function BillingPage() {
  const [q, setQ] = useState("");
  const [plan, setPlan] = useState("");
  const [pay, setPay] = useState("");
  const [renewal, setRenewal] = useState("");
  const [offset, setOffset] = useState(0);
  const filterKey = [q, plan, pay, renewal].join("|");
  useEffect(() => setOffset(0), [filterKey]);

  const revQ = useQuery({ queryKey: ["cp-revenue"], queryFn: cp.revenue });
  const data = revQ.data;
  const t = data?.totals;
  const down = revQ.isError;

  // Archived schools have left the platform: the totals already ignore them,
  // and listing them here would put a long-gone school among the ones owing.
  const live = useMemo(() => (data?.schools ?? []).filter((s) => s.status !== "archived"), [data]);
  const archived = (data?.schools.length ?? 0) - live.length;

  const matching = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return live.filter((s) =>
      (!needle || [s.name, s.slug].some((x) => x.toLowerCase().includes(needle))) &&
      (!plan || s.plan_code === plan) &&
      (!pay || s.payment_status === pay) &&
      (!renewal || (renewal === "expiring" ? s.expiring : s.expired)),
    );
  }, [live, q, plan, pay, renewal]);
  const rows = matching.slice(offset, offset + PER);
  const activeFilters = [q, plan, pay, renewal].filter(Boolean).length;
  const planOptions = (data?.plans ?? []).map((p) => ({ value: p.code, label: p.name }));

  const kpis = [
    {
      label: "MRR", value: inr(t?.mrr), icon: <TrendingUp className="h-5 w-5" />, tile: "bg-brand-50 text-brand-600",
      note: t ? `${t.paying_schools} paying · ARR ${inr(t.arr)} · trials not counted` : "",
    },
    {
      label: "Collected this month", value: inr(t?.collected_this_month), icon: <CheckCircle2 className="h-5 w-5" />,
      tile: "bg-emerald-50 text-emerald-600", note: t ? `${inr(t.collected_total)} recorded to date` : "",
    },
    {
      label: "Overdue", value: inr(t?.overdue_amount), icon: <Wallet className="h-5 w-5" />, tile: "bg-rose-50 text-rose-600",
      note: t ? `${t.overdue_schools} school${t.overdue_schools === 1 ? "" : "s"} · a month each at plan price` : "",
    },
    {
      label: "Expiring soon", value: String(t?.expiring_schools ?? 0), icon: <CalendarClock className="h-5 w-5" />,
      tile: "bg-amber-50 text-amber-600",
      note: t ? `within ${data?.expiring_days ?? 30} days · ${t.expired_schools} already expired` : "",
    },
  ];

  return (
    <>
      <PageHeader
        title="Billing"
        subtitle="What schools pay the platform: each plan's price, the payments recorded against each school, and what is due."
      />

      {down && (
        <div className="mb-4">
          <DataUnavailable
            title="Platform billing is unavailable"
            detail="Plan prices and payments could not be read, so no figure is shown. They are not zero."
            onRetry={() => revQ.refetch()}
            retrying={revQ.isFetching}
          />
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.label} className="flex items-center gap-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${k.tile}`}>{k.icon}</span>
            <div className="min-w-0">
              <p className="truncate text-2xl font-bold text-ink-900">{revQ.isLoading || down ? "—" : k.value}</p>
              <p className="text-sm text-slate-500">{k.label}</p>
              {!revQ.isLoading && !down && k.note && <p className="mt-0.5 truncate text-xs text-slate-400" title={k.note}>{k.note}</p>}
            </div>
          </Card>
        ))}
      </div>

      <Card className="mt-6 p-0">
        <div className="space-y-3 border-b border-slate-100 px-5 py-3.5">
          <h2 className="font-bold text-ink-900">
            Schools{" "}
            <span className="ml-1 text-sm font-normal text-slate-400">
              {revQ.isLoading ? "…" : `${matching.length} ${activeFilters ? "matching" : "on the platform"}`}
              {archived > 0 && !revQ.isLoading ? ` · ${archived} archived not shown` : ""}
            </span>
          </h2>
          <FilterBar active={activeFilters} onClear={() => { setQ(""); setPlan(""); setPay(""); setRenewal(""); }}>
            <FilterSearch value={q} onChange={setQ} placeholder="School name or slug" />
            <FilterSelect label="Plan" value={plan} onChange={setPlan} options={planOptions} />
            <FilterSelect label="Payment" value={pay} onChange={setPay} options={PAY_OPTIONS} />
            <FilterSelect label="Renewal" value={renewal} onChange={setRenewal} options={RENEWAL_OPTIONS} />
          </FilterBar>
        </div>

        {revQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : down ? (
          <p className="px-5 py-8 text-sm text-slate-500">The school list is empty because the request failed, not because no school is billed.</p>
        ) : live.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">
            No schools in the directory yet. Subscriptions pulls them in from every server.
          </p>
        ) : rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">No school matches that filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="rounded-l-xl bg-slate-50/80 px-4 py-2.5">School</th>
                  <th className="bg-slate-50/80 px-4 py-2.5">Plan</th>
                  <th className="bg-slate-50/80 px-4 py-2.5 text-right">Price / month</th>
                  <th className="bg-slate-50/80 px-4 py-2.5">Subscription</th>
                  <th className="bg-slate-50/80 px-4 py-2.5">Paid until</th>
                  <th className="bg-slate-50/80 px-4 py-2.5">Last payment</th>
                  <th className="rounded-r-xl bg-slate-50/80 px-4 py-2.5">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {rows.map((s) => <SchoolRow key={s.school_id} s={s} />)}
              </tbody>
            </table>
            <Pager offset={offset} limit={PER} total={matching.length} onOffset={setOffset} />
          </div>
        )}
      </Card>

      <Card className="mt-6">
        <h2 className="font-bold text-ink-900">How these figures are worked out</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
          <li>A school&apos;s price is its plan&apos;s monthly price, times its students on a per-student plan (the count its server last reported).</li>
          <li>MRR counts schools whose subscription is active or past due. Trials, cancelled and expired subscriptions are not revenue.</li>
          <li>Collected is the payments recorded on each school&apos;s profile under Schools; nothing is collected online.</li>
          <li>Overdue counts one month at plan price per overdue school: payments are recorded, invoices are not, so a larger figure would be a guess.</li>
        </ul>
      </Card>
    </>
  );
}

function SchoolRow({ s }: { s: CpRevenueSchool }) {
  const priced = s.price_per_student
    ? `${inr(s.students ? s.monthly_price / s.students : 0)} × ${s.students} students`
    : null;
  return (
    <tr className="hover:bg-brand-50/40">
      <td className="px-4 py-3">
        {/* The profile is where a payment is recorded. */}
        <Link href={`/schools?tenant=${encodeURIComponent(s.slug)}`} className="font-medium text-ink-900 hover:text-brand-700 hover:underline">
          {s.name}
        </Link>
        <p className="font-mono text-xs text-slate-400">{s.slug}</p>
      </td>
      <td className="px-4 py-3 text-slate-700">{s.plan_name}</td>
      <td className="px-4 py-3 text-right tabular-nums text-ink-800">
        {inr(s.monthly_price)}
        {priced && <p className="text-xs text-slate-400">{priced}</p>}
      </td>
      <td className="px-4 py-3"><Badge tone={SUB_TONE[s.subscription_status] ?? "slate"}>{SUB_LABEL[s.subscription_status] ?? s.subscription_status}</Badge></td>
      <td className="whitespace-nowrap px-4 py-3 text-slate-600">
        {fmtDate(s.period_end)}
        {s.period_end && <p className={`text-xs ${s.expired ? "text-red-600" : s.expiring ? "text-amber-600" : "text-slate-400"}`}>{daysText(s.days_left)}</p>}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-slate-600">
        {s.last_paid_on ? (
          <>
            {fmtDate(s.last_paid_on)}
            <p className="text-xs text-slate-400">{inr(s.last_paid_amount)}</p>
          </>
        ) : <span className="text-slate-400">None recorded</span>}
      </td>
      <td className="px-4 py-3">
        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${PAY_TONE[s.payment_status]}`}>{PAY_LABEL[s.payment_status]}</span>
      </td>
    </tr>
  );
}
