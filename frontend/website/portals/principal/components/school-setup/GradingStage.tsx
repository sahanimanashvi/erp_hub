"use client";

/**
 * Grading — the school's grading scale, every band on one table. Edits the
 * default scheme when there is one, or creates it, through the same calls
 * Setup Exam Grading uses; the bands are checked the way the server checks
 * them before anything is sent.
 */

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type GradeBand, type GradingScheme } from "@skolar/api";
import { AddRowButton, Block, Field, Notice, RemoveButton, StageFooter, errText, inputCls, useRefresh, rowKey } from "./kit";

// The CBSE ladder Setup Exam Grading starts a new scheme from.
const STARTER: GradeBand[] = [
  { grade: "A+", min_pct: 91, max_pct: 100, points: 10, remark: "Outstanding" },
  { grade: "A", min_pct: 81, max_pct: 90, points: 9, remark: "Excellent" },
  { grade: "B+", min_pct: 71, max_pct: 80, points: 8, remark: "Very good" },
  { grade: "B", min_pct: 61, max_pct: 70, points: 7, remark: "Good" },
  { grade: "C+", min_pct: 51, max_pct: 60, points: 6, remark: "Above average" },
  { grade: "C", min_pct: 41, max_pct: 50, points: 5, remark: "Average" },
  { grade: "D", min_pct: 33, max_pct: 40, points: 4, remark: "Pass" },
  { grade: "E", min_pct: 0, max_pct: 32, points: 0, remark: "Needs improvement" },
];

type Band = { key: string; grade: string; min: string; max: string; points: string; remark: string };
const toRow = (b: GradeBand): Band => ({ key: rowKey(), grade: b.grade, min: String(b.min_pct), max: String(b.max_pct), points: b.points == null ? "" : String(b.points), remark: b.remark ?? "" });
const toBand = (r: Band): GradeBand => ({ grade: r.grade.trim(), min_pct: Number(r.min), max_pct: Number(r.max), points: r.points === "" ? null : Number(r.points), remark: r.remark.trim() || null });
const sig = (bands: GradeBand[]) => JSON.stringify(bands.map((b) => [b.grade, b.min_pct, b.max_pct, b.points ?? null, b.remark ?? null]));

export function GradingStage() {
  const refresh = useRefresh();
  const q = useQuery({ queryKey: ["grading-schemes"], queryFn: () => api.gradingSchemes() });
  const schemes: GradingScheme[] = q.data ?? [];
  const scheme = schemes.find((s) => s.is_default) ?? schemes[0] ?? null;

  const [name, setName] = useState("");
  const [rows, setRows] = useState<Band[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (rows || q.isLoading) return;
    setName(scheme?.name ?? "Grading Scheme");
    setRows((scheme?.bands.length ? scheme.bands : STARTER).map(toRow));
  }, [rows, q.isLoading, scheme]);

  if (!rows) return <Notice>Loading the grading scale…</Notice>;

  const update = (key: string, patch: Partial<Band>) => setRows((r) => (r ?? []).map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const dirty = !scheme || name !== scheme.name || sig(rows.map(toBand)) !== sig(scheme.bands);

  const save = async (): Promise<boolean> => {
    setError(null);
    const bands = rows.map(toBand);
    if (!name.trim()) return fail("Give the scheme a name.");
    for (const b of bands) {
      if (!b.grade) return fail("Every band needs a grade.");
      if (Number.isNaN(b.min_pct) || Number.isNaN(b.max_pct)) return fail(`Enter the range for grade ${b.grade}.`);
      if (b.min_pct > b.max_pct) return fail(`Grade ${b.grade}: the lower mark cannot exceed the upper mark.`);
    }
    const sorted = [...bands].sort((a, b) => a.min_pct - b.min_pct);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.min_pct <= sorted[i - 1]!.max_pct) return fail(`Grades ${sorted[i - 1]!.grade} and ${sorted[i]!.grade} overlap.`);
    }
    try {
      if (scheme) await api.updateGradingScheme(scheme.id, { name: name.trim(), bands, is_default: true });
      else await api.createGradingScheme({ name: name.trim(), description: "", bands, is_default: true, is_enabled: true });
      setRows(null);
      refresh(["grading-schemes"]);
      return true;
    } catch (e) {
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
      <Block title="Grading scale">
        <Field label="Scheme name" className="mb-4 max-w-sm">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="overflow-x-auto">
          <div className="min-w-[640px] space-y-2">
            <div className="grid grid-cols-[100px_110px_110px_100px_minmax(0,1fr)_40px] gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Grade</span><span>From %</span><span>To %</span><span>Points</span><span>Remark</span><span />
            </div>
            {rows.map((r) => (
              <div key={r.key} className="grid grid-cols-[100px_110px_110px_100px_minmax(0,1fr)_40px] gap-2">
                <input className={inputCls} value={r.grade} onChange={(e) => update(r.key, { grade: e.target.value })} />
                <input className={inputCls} value={r.min} onChange={(e) => update(r.key, { min: e.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal" />
                <input className={inputCls} value={r.max} onChange={(e) => update(r.key, { max: e.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal" />
                <input className={inputCls} value={r.points} onChange={(e) => update(r.key, { points: e.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal" />
                <input className={inputCls} value={r.remark} onChange={(e) => update(r.key, { remark: e.target.value })} />
                <RemoveButton onClick={() => setRows(rows.filter((x) => x.key !== r.key))} />
              </div>
            ))}
            <AddRowButton onClick={() => setRows([...rows, { key: rowKey(), grade: "", min: "", max: "", points: "", remark: "" }])} label="Add grade" />
          </div>
        </div>
      </Block>
      <StageFooter onSave={save} dirty={dirty} />
    </div>
  );
}
