"use client";

/**
 * Session — every academic session the school has, editable in place, and new
 * ones added on the same table. A session is named for its two years (picked,
 * not typed), its dates default to April–March of those years, and exactly
 * one is current. The server clears the current flag on the others when one is
 * marked, so the current session is saved last.
 */

import { useEffect, useMemo, useState } from "react";
import { api, type AcademicYear } from "@skolar/api";
import { cn } from "@skolar/ui";
import { AddRowButton, Block, Notice, RemoveButton, Select, StageFooter, errText, inputCls, useRefresh, useSessions, rowKey } from "./kit";

type Row = {
  key: string;
  id: string | null; // null = a new session
  from: string;
  to: string;
  code: string;
  start: string;
  end: string;
};

const THIS_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 16 }, (_, i) => String(THIS_YEAR - 8 + i));

/** "2026-2027", "2026-27" or "2026–2027" → its two years; otherwise from the dates. */
function yearsOf(s: AcademicYear): { from: string; to: string } {
  const m = s.name.match(/(\d{4})\s*[-–/]\s*(\d{2,4})/);
  if (m) {
    const from = m[1]!;
    const to = m[2]!.length === 2 ? `${from.slice(0, 2)}${m[2]}` : m[2]!;
    return { from, to };
  }
  const from = s.start_date?.slice(0, 4) ?? String(THIS_YEAR);
  return { from, to: s.end_date?.slice(0, 4) ?? String(Number(from) + 1) };
}
const nameOf = (r: Row) => `${r.from}-${r.to}`;
const defaultDates = (from: string, to: string) => ({ start: `${from}-04-01`, end: `${to}-03-31` });

export function SessionStage() {
  const { sessions, current, loading } = useSessions();
  const refresh = useRefresh();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [currentKey, setCurrentKey] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  const byId = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);

  useEffect(() => {
    if (rows || loading) return;
    const existing: Row[] = [...sessions]
      .sort((a, b) => (a.start_date ?? a.name).localeCompare(b.start_date ?? b.name))
      .map((s) => {
        const { from, to } = yearsOf(s);
        return { key: s.id, id: s.id, from, to, code: s.code ?? "", start: s.start_date ?? "", end: s.end_date ?? "" };
      });
    if (!existing.length) {
      // An Indian school year starts in April.
      const from = String(new Date().getMonth() >= 3 ? THIS_YEAR : THIS_YEAR - 1);
      const to = String(Number(from) + 1);
      const row = { key: rowKey(), id: null, from, to, code: `${from}-${to}`, ...defaultDates(from, to) };
      setRows([row]);
      setCurrentKey(row.key);
    } else {
      setRows(existing);
      setCurrentKey(current?.id ?? "");
    }
  }, [rows, loading, sessions, current]);

  if (!rows) return <Notice>Loading sessions…</Notice>;

  const update = (key: string, patch: Partial<Row>) => setRows((r) => (r ?? []).map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const setYears = (r: Row, from: string, to: string) => {
    // Dates follow the years unless they had been set to something else.
    const was = defaultDates(r.from, r.to);
    const keepDates = r.start && r.end && (r.start !== was.start || r.end !== was.end);
    update(r.key, { from, to, ...(keepDates ? {} : defaultDates(from, to)), ...(r.code === nameOf(r) || !r.code ? { code: `${from}-${to}` } : {}) });
  };
  const addSession = () => {
    const last = rows[rows.length - 1];
    const from = last ? last.to : String(THIS_YEAR);
    const to = String(Number(from) + 1);
    setRows([...rows, { key: rowKey(), id: null, from, to, code: `${from}-${to}`, ...defaultDates(from, to) }]);
  };

  const changed = (r: Row) => {
    if (!r.id) return true;
    const s = byId.get(r.id);
    if (!s) return false;
    return nameOf(r) !== s.name || r.code !== (s.code ?? "") || r.start !== (s.start_date ?? "") || r.end !== (s.end_date ?? "");
  };
  const currentChanged = currentKey !== (current?.id ?? "");
  const dirty = rows.some(changed) || currentChanged;

  const save = async (): Promise<boolean> => {
    setError(null);
    if (!currentKey) return fail("Choose which session is current.");
    for (const r of rows) {
      if (Number(r.to) <= Number(r.from)) return fail(`${nameOf(r)}: the second year must come after the first.`);
      if (!r.start || !r.end) return fail(`${nameOf(r)}: enter the start and end dates.`);
      if (r.end <= r.start) return fail(`${nameOf(r)}: the end date must come after the start date.`);
    }
    const names = rows.map(nameOf);
    const dup = names.find((n, i) => names.indexOf(n) !== i);
    if (dup) return fail(`${dup} appears twice.`);
    const byStart = [...rows].sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < byStart.length; i++) {
      if (byStart[i]!.start < byStart[i - 1]!.end) return fail(`${nameOf(byStart[i - 1]!)} and ${nameOf(byStart[i]!)} overlap.`);
    }

    // The current one last, so the server's "only one current" rule settles on it.
    const ordered = [...rows.filter((r) => r.key !== currentKey), ...rows.filter((r) => r.key === currentKey)];
    try {
      for (const r of ordered) {
        const isCurrent = r.key === currentKey;
        const body = { name: nameOf(r), code: r.code.trim() || undefined, start_date: r.start, end_date: r.end, is_current: isCurrent };
        if (!r.id) await api.createAcademicYear(body);
        else if (changed(r) || (isCurrent && currentChanged)) await api.updateAcademicYear(r.id, body);
      }
      setRows(null);
      refresh(["academic-years"], ["years"]);
      return true;
    } catch (e) {
      setRows(null);
      refresh(["academic-years"], ["years"]);
      return fail(errText(e));
    }
  };
  function fail(msg: string) {
    setError(msg);
    return false;
  }

  return (
    <div className="space-y-5">
      {error && <Notice tone="error">{error}</Notice>}
      <Block title="Academic sessions" action={<AddRowButton onClick={addSession} label="Add session" />}>
        <div className="overflow-x-auto">
          <div className="min-w-[860px] space-y-2">
            <div className="grid grid-cols-[110px_24px_110px_minmax(0,1fr)_160px_160px_90px_40px] items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>From year</span><span /><span>To year</span><span>Code</span><span>Starts on</span><span>Ends on</span><span className="text-center">Current</span><span />
            </div>
            {rows.map((r) => {
              const isCurrent = r.key === currentKey;
              return (
                <div
                  key={r.key}
                  className={cn(
                    "grid grid-cols-[110px_24px_110px_minmax(0,1fr)_160px_160px_90px_40px] items-center gap-2 rounded-xl px-1 py-1",
                    isCurrent && "bg-brand-50/60",
                  )}
                >
                  <Select value={r.from} onChange={(v) => setYears(r, v, String(Number(v) + 1))} options={YEARS} />
                  <span className="text-center text-slate-400">–</span>
                  <Select value={r.to} onChange={(v) => setYears(r, r.from, v)} options={[1, 2, 3].map((n) => String(Number(r.from) + n))} />
                  <input className={inputCls} value={r.code} onChange={(e) => update(r.key, { code: e.target.value })} placeholder="Code" />
                  <input className={inputCls} type="date" value={r.start} onChange={(e) => update(r.key, { start: e.target.value })} />
                  <input className={inputCls} type="date" value={r.end} onChange={(e) => update(r.key, { end: e.target.value })} />
                  <label className="flex justify-center">
                    <input type="radio" name="current-session" checked={isCurrent} onChange={() => setCurrentKey(r.key)} className="h-4 w-4 accent-brand-600" aria-label={`Make ${nameOf(r)} current`} />
                  </label>
                  {r.id ? <span /> : <RemoveButton onClick={() => { setRows(rows.filter((x) => x.key !== r.key)); if (isCurrent) setCurrentKey(current?.id ?? ""); }} />}
                </div>
              );
            })}
          </div>
        </div>
        <p className="mt-3 text-[13px] text-slate-500">
          Dates default to 1 April – 31 March of the chosen years. The current session is the one classes, fees and results are filed under.
        </p>
      </Block>
      <StageFooter onSave={save} dirty={dirty} />
    </div>
  );
}
