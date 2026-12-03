"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Library, CalendarClock, IndianRupee, CheckCircle2, AlertTriangle, BookMarked } from "lucide-react";
import { api } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, Badge } from "@student/components/ui";

const today = () => new Date().toISOString().slice(0, 10);
function fmt(d: string | null): string {
  if (!d) return "—";
  try { return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }); } catch { return d; }
}

export default function LibraryPage() {
  const loansQ = useQuery({ queryKey: ["my-library"], queryFn: () => api.myLibraryLoans() });
  // libBooks() hits /lib/books, which needs ERP_READ — staff only. Every student
  // load 403'd, so the Catalogue KPI read "—" and the table said "No books in
  // the catalogue yet" for a library that has books. /lib/catalogue is the same
  // data on a route a school member may call.
  const catalogQ = useQuery({ queryKey: ["library-catalogue"], queryFn: () => api.libCatalogue(), retry: false });

  const loans = useMemo(() => loansQ.data ?? [], [loansQ.data]);
  const active = loans.filter((l) => l.status === "issued");
  const overdue = active.filter((l) => l.due_date && l.due_date < today());
  const fines = loans.reduce((s, l) => s + (l.fine_amount || 0), 0);

  if (loansQ.isLoading) return <Spinner />;
  if (loansQ.isError) return <ErrorState message="Could not load your library records." />;

  const kpis = [
    { label: "Books out", value: active.length, icon: <BookMarked className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600" },
    { label: "Overdue", value: overdue.length, icon: <AlertTriangle className="h-6 w-6" />, tile: overdue.length ? "bg-rose-50 text-rose-600" : "bg-slate-50 text-slate-500" },
    { label: "Fines", value: `₹${fines}`, icon: <IndianRupee className="h-6 w-6" />, tile: fines ? "bg-amber-50 text-amber-600" : "bg-emerald-50 text-emerald-600" },
    { label: "Catalogue", value: catalogQ.data ? catalogQ.data.length : "—", icon: <Library className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600" },
  ];

  return (
    <>
      <PageHeader title="Library" subtitle="Your issued books, due dates and fines — plus the school catalogue." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.label} className="flex items-center gap-4">
            <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${k.tile}`}>{k.icon}</span>
            <div><p className="text-2xl font-bold text-ink-900">{k.value}</p><p className="text-sm text-slate-500">{k.label}</p></div>
          </Card>
        ))}
      </div>

      {/* My books */}
      <Card className="mt-6 p-0">
        <h2 className="border-b border-slate-100 px-5 py-4 font-semibold text-ink-900">My Books</h2>
        {loans.length === 0 ? (
          <EmptyState title="No books issued" hint="Books you borrow from the library will appear here." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {loans.map((l) => {
              const isOverdue = l.status === "issued" && l.due_date && l.due_date < today();
              return (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${l.status === "returned" ? "bg-emerald-50 text-emerald-600" : isOverdue ? "bg-rose-50 text-rose-500" : "bg-brand-50 text-brand-600"}`}><BookOpen className="h-5 w-5" /></span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink-800">{l.book_title}</p>
                      <p className="text-xs text-slate-400">{l.author ?? "—"} · issued {fmt(l.issued_at)}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <p className={`inline-flex items-center gap-1 text-xs ${isOverdue ? "font-semibold text-rose-600" : "text-slate-500"}`}><CalendarClock className="h-3.5 w-3.5" /> Due {fmt(l.due_date)}</p>
                      {l.fine_amount > 0 && <p className="text-xs font-semibold text-amber-600">Fine ₹{l.fine_amount}</p>}
                    </div>
                    <Badge tone={l.status === "returned" ? "green" : isOverdue ? "amber" : "brand"}>{l.status === "returned" ? "returned" : isOverdue ? "overdue" : "issued"}</Badge>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* Catalogue */}
      <Card className="mt-6 p-0">
        <h2 className="border-b border-slate-100 px-5 py-4 font-semibold text-ink-900">Catalogue <span className="font-normal text-slate-400">· browse what's available</span></h2>
        {catalogQ.isLoading ? (
          <p className="px-5 py-8 text-center text-sm text-slate-400">Loading…</p>
        ) : catalogQ.isError ? (
          /* Said out loud rather than dressed up as an empty shelf — a failed
             read used to be indistinguishable from a library with no books. */
          <p className="px-5 py-8 text-center text-sm text-rose-600">
            Couldn&apos;t load the catalogue just now. Please try again in a moment.
          </p>
        ) : (catalogQ.data ?? []).length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-slate-400">No books in the catalogue yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3 font-semibold">Title</th>
                  <th className="px-3 py-3 font-semibold">Author</th>
                  <th className="px-3 py-3 font-semibold">Category</th>
                  <th className="px-5 py-3 font-semibold">Availability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(catalogQ.data ?? []).map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/50">
                    <td className="px-5 py-3 font-semibold text-ink-800">{b.title}</td>
                    <td className="px-3 py-3 text-ink-700">{b.author ?? "—"}</td>
                    <td className="px-3 py-3 text-ink-700">{b.category ?? "—"}</td>
                    <td className="px-5 py-3">
                      {b.available_copies > 0
                        ? <span className="inline-flex items-center gap-1 text-emerald-600"><CheckCircle2 className="h-3.5 w-3.5" /> {b.available_copies} of {b.total_copies} available</span>
                        : <span className="inline-flex items-center gap-1 text-rose-500"><AlertTriangle className="h-3.5 w-3.5" /> All {b.total_copies} out</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
