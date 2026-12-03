"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type HostelMeal, type HostelMenuEntry } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, Panel, today } from "@principal/lib/ledger-ui";

/**
 * Mess: the hostel's weekly menu, and for any day how many to cook for at each meal: everyone living in the hostel
 * that day, less those away on home leave or out on an outing at that meal's time.
 */

const MEALS: HostelMeal[] = ["breakfast", "lunch", "snacks", "dinner"];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const key = (w: number, m: HostelMeal) => `${w}:${m}`;

export default function HostelMessPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [on, setOn] = useState(today());
  const day = useQuery({ queryKey: ["hostel", "mess", on], queryFn: () => api.hostelMess(on) });
  const menu = useQuery({ queryKey: ["hostel", "menu"], queryFn: api.hostelMenu });
  const [grid, setGrid] = useState<Record<string, string>>({});
  useEffect(() => {
    const g: Record<string, string> = {};
    for (const e of menu.data ?? []) g[key(e.weekday, e.meal)] = e.items;
    setGrid(g);
  }, [menu.data]);
  // Cell by cell against what is saved. A meal cleared and saved stays a row with
  // no items, so counting rows against filled cells read as a change on every load.
  const saved: Record<string, string> = {};
  for (const e of menu.data ?? []) saved[key(e.weekday, e.meal)] = e.items;
  const dirty = DAYS.some((_, w) => MEALS.some((m) => (grid[key(w, m)] ?? "").trim() !== (saved[key(w, m)] ?? "").trim()));
  const save = useMutation({
    mutationFn: () => {
      const entries: HostelMenuEntry[] = [];
      DAYS.forEach((_, w) => MEALS.forEach((m) => {
        const items = (grid[key(w, m)] ?? "").trim();
        const had = (menu.data ?? []).some((e) => e.weekday === w && e.meal === m);
        if (items || had) entries.push({ weekday: w, meal: m, items });
      }));
      return api.saveHostelMenu(entries);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hostel"] });
      notify("Menu saved");
    },
    onError: (e) => notify(errText(e, "Could not save the menu")),
  });
  const d = day.data;

  return (
    <div className="w-full space-y-5">
      <Heading title="Mess" />
      <Panel title="Headcount">
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-48">
            <Field label="Day">
              <input type="date" value={on} onChange={(e) => setOn(e.target.value)} className={inp} />
            </Field>
          </div>
          {d && (
            <p className="pb-3 text-sm text-slate-500">
              {DAYS[d.weekday]}, {fmtDay(d.date)} · {d.residents} living in · {d.on_leave} on home leave
            </p>
          )}
        </div>
        {day.isLoading ? <Loading /> : day.isError ? <Failed error={day.error} /> : d && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {d.meals.map((m) => (
              <div key={m.meal} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                <p className="text-xs font-medium capitalize text-slate-500">{m.meal}</p>
                <p className="mt-1 text-2xl font-bold text-ink-900">{m.expected}</p>
                <p className="text-[11px] text-slate-400">{m.away ? `${m.away} away` : "everyone in"}</p>
                <p className="mt-2 text-sm text-ink-800">{m.items || <span className="text-slate-400">No menu set</span>}</p>
              </div>
            ))}
          </div>
        )}
      </Panel>
      <Panel title="Weekly menu" action={<button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate()} className={btnPrimary}>Save menu</button>}>
        {menu.isLoading ? <Loading /> : menu.isError ? <Failed error={menu.error} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Day</th>
                  {MEALS.map((m, i) => <th key={m} className={`px-3 py-3 capitalize ${i === MEALS.length - 1 ? "rounded-r-xl" : ""}`}>{m}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {DAYS.map((name, w) => (
                  <tr key={name}>
                    <td className="px-3 py-2 font-medium text-ink-900">{name}</td>
                    {MEALS.map((m) => (
                      <td key={m} className="px-2 py-2">
                        <input value={grid[key(w, m)] ?? ""} onChange={(e) => setGrid({ ...grid, [key(w, m)]: e.target.value })} maxLength={500} aria-label={`${name} ${m}`} className={inp} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Toast message={toast} />
    </div>
  );
}
