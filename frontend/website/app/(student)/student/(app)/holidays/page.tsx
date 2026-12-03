"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { HolidayCalendarGrid, holidayTone, isoDate } from "@skolar/ui";
import { Card, PageHeader, Spinner, EmptyState, ErrorState } from "@student/components/ui";

// The whole school year at a glance, on the same grid the staff and principal
// portals render — this reads /api/erp/holidays, which every role may call, so
// students see exactly the calendar their teachers do.
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default function HolidayCalendarPage() {
  const listQ = useQuery({ queryKey: ["holidays"], queryFn: () => api.holidays() });
  const holidays = useMemo(() => listQ.data ?? [], [listQ.data]);

  const today = useMemo(() => new Date(), []);
  const month = today.getMonth();
  const year = today.getFullYear();

  const monthEntries = useMemo(
    () => holidays.filter((h) => h.date.startsWith(`${year}-${String(month + 1).padStart(2, "0")}`)),
    [holidays, year, month],
  );
  const upcoming = useMemo(
    () => holidays.filter((h) => h.date >= isoDate(today)).slice(0, 5),
    [holidays, today],
  );

  if (listQ.isLoading) return <Spinner />;
  if (listQ.isError) return <ErrorState message="Couldn't load the holiday calendar." />;

  return (
    <div className="w-full">
      <PageHeader
        title="Holiday Calendar"
        subtitle="Every holiday and event on the school calendar this year."
      />

      {holidays.length === 0 ? (
        <EmptyState title="No holidays published yet" hint="Your school hasn't added any holidays to the calendar." />
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <HolidayCalendarGrid holidays={holidays} />

          <div className="space-y-6">
            <Card>
              <h3 className="mb-3 text-sm font-bold text-ink-900">In {MONTHS[month]}</h3>
              {monthEntries.length === 0 ? (
                <p className="text-sm text-slate-400">Nothing scheduled this month.</p>
              ) : (
                <ul className="space-y-2.5">
                  {monthEntries.map((h) => (
                    <li key={h.id} className="flex items-start gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-50 text-xs font-bold text-ink-700">
                        {Number(h.date.slice(8, 10))}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink-800">{h.name}</p>
                        {h.type && (
                          <span className={`mt-0.5 inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${holidayTone(h.type).chip}`}>
                            {h.type}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <h3 className="mb-3 text-sm font-bold text-ink-900">Upcoming</h3>
              {upcoming.length === 0 ? (
                <p className="text-sm text-slate-400">Nothing coming up.</p>
              ) : (
                <ul className="space-y-2.5">
                  {upcoming.map((h) => (
                    <li key={h.id} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 truncate text-sm font-medium text-ink-800">{h.name}</span>
                      <span className="shrink-0 text-xs text-slate-400">
                        {new Date(h.date).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
