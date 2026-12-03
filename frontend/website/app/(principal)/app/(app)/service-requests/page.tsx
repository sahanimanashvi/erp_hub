"use client";

import { Suspense, useState } from "react";
import { CalendarClock, Loader2, Wrench } from "lucide-react";
import { useSearchParams } from "@principal/navigation";
import { RecordsModule, type Field } from "@principal/components/RecordsModule";

/**
 * Maintenance: one-time Requests and repeating Scheduled services, two tabs of
 * one page (Principal BUG-120). Scheduled Services' address opens its tab.
 */

const today = () => new Date().toLocaleDateString("en-CA");

const REQUEST_FIELDS: Field[] = [
  { key: "title", label: "Request", required: true },
  // When it was raised: the list filtered by a date the form never asked for (BUG-121).
  { key: "requested_on", label: "Request Date", type: "date", required: true, notFuture: true, defaultValue: today },
  { key: "category", label: "Category", type: "select", options: ["Facilities", "IT", "Housekeeping", "Transport", "Other"] },
  { key: "requested_by", label: "Requested By" },
  { key: "status", label: "Status", type: "select", options: ["Open", "In Progress", "Resolved", "Closed"] },
];

const SCHEDULE_FIELDS: Field[] = [
  { key: "service", label: "Service", required: true },
  { key: "vendor", label: "Vendor" },
  { key: "next_date", label: "Next Due", type: "date" },
  { key: "status", label: "Status", type: "select", options: ["Scheduled", "Done", "Overdue"] },
];

// A service still marked Scheduled whose date has gone by looks like any other row
// unless the list says so. What is stored stays as the office left it.
function isPastDue(data: Record<string, unknown>): boolean {
  return data.status === "Scheduled" && !!data.next_date && String(data.next_date) < today();
}

export default function MaintenancePage() {
  // useSearchParams needs a Suspense boundary for the production build.
  return (
    <Suspense fallback={<p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>}>
      <Maintenance />
    </Suspense>
  );
}

function Maintenance() {
  const params = useSearchParams();
  const [tab, setTab] = useState<"requests" | "scheduled">(params?.get("tab") === "scheduled" ? "scheduled" : "requests");
  const tabs = [
    { key: "requests" as const, label: "Requests", hint: "one-time", icon: Wrench },
    { key: "scheduled" as const, label: "Scheduled", hint: "repeat", icon: CalendarClock },
  ];
  return (
    <>
      <div role="tablist" aria-label="Maintenance" className="mb-4 inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition ${tab === t.key ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
          >
            <t.icon className="h-4 w-4" /> {t.label} <span className="font-normal text-slate-400">({t.hint})</span>
          </button>
        ))}
      </div>
      {tab === "requests" ? (
        <RecordsModule key="requests" filterKeys={["requested_by"]} module="service-requests" title="Service Requests" subtitle="Maintenance requests raised once, until resolved." addLabel="New Request"
          fields={REQUEST_FIELDS} columns={["title", "requested_on", "category", "requested_by", "status"]} />
      ) : (
        <RecordsModule key="scheduled" filterKeys={["service", "vendor"]} module="scheduled-services" title="Scheduled Services" subtitle="Maintenance that repeats: the next date each is due." addLabel="Add Service"
          fields={SCHEDULE_FIELDS} columns={["service", "vendor", "next_date", "status"]}
          extraKpis={(rows) => [{ label: "Overdue", value: rows.filter((r) => r.data.status === "Overdue" || isPastDue(r.data)).length }]}
          cell={(r, key) => (key === "status" && isPastDue(r.data) ? <span className="font-semibold text-rose-600">Overdue</span> : undefined)}
        />
      )}
    </>
  );
}
