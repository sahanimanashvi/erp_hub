"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";
import { Search, X } from "lucide-react";

/** Find a student by name or admission number, and pick one. */
export function StudentPicker({ value, onChange }: { value: StudentRecord | null; onChange: (s: StudentRecord | null) => void }) {
  const [q, setQ] = useState("");
  const term = q.trim();
  const res = useQuery({ queryKey: ["student-search", term], queryFn: () => api.searchStudents(term, 12), enabled: term.length >= 2 });
  if (value) {
    return (
      <div className="flex h-11 items-center justify-between rounded-xl border border-brand-200 bg-brand-50/40 px-3.5 text-sm">
        <span>
          <span className="font-semibold text-ink-900">
            {value.first_name} {value.last_name ?? ""}
          </span>{" "}
          <span className="text-slate-500">{value.admission_no}</span>
        </span>
        <button type="button" onClick={() => onChange(null)} aria-label="Choose another student" className="rounded p-1 text-slate-400 hover:bg-white">
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Student name or admission no." aria-label="Find a student" className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
      {term.length >= 2 && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-100 bg-white p-1 shadow-lg">
          {res.isLoading ? (
            <li className="px-3 py-2 text-sm text-slate-400">Searching…</li>
          ) : (res.data?.items ?? []).length === 0 ? (
            <li className="px-3 py-2 text-sm text-slate-400">No student found</li>
          ) : (
            res.data!.items.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => { onChange(s); setQ(""); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-50">
                  <span className="font-medium text-ink-900">
                    {s.first_name} {s.last_name ?? ""}
                  </span>{" "}
                  <span className="text-slate-400">{s.admission_no}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
