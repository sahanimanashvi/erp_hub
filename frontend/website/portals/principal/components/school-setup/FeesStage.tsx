"use client";

/**
 * Fees — what the school charges for and what each costs in every class, on
 * one grid, plus this month's invoices.
 *
 * Components and prices are the same records Fee Structure & Concessions
 * keeps: a new line becomes a fee component, and each filled cell a fee
 * structure for that class in the current session. A price that already
 * exists shows in its cell; changing it updates that structure. Amounts are
 * per occurrence — a monthly fee of 2,000 bills 2,000 each month.
 */

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { api, type FeeComponent, type FeeFrequency, type FeeStructure } from "@skolar/api";
import { AddRowButton, Block, Notice, RemoveButton, Select, StageFooter, errText, inputCls, useClassesAndSections, useRefresh, useSessions, rowKey } from "./kit";

const FREQUENCIES: { value: FeeFrequency; label: string }[] = [
  { value: "MONTHLY", label: "Monthly" },
  { value: "QUARTERLY", label: "Quarterly" },
  { value: "HALF_YEARLY", label: "Half-yearly" },
  { value: "YEARLY", label: "Yearly" },
  { value: "ONE_TIME", label: "One time" },
];

type Line = {
  key: string;
  componentId: string | null; // null = a new component
  name: string;
  code: string;
  frequency: FeeFrequency;
  dueDay: string;
  cells: Record<string, string>; // class id → amount
};

const codeFrom = (name: string) => name.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
const money = (v: string | number) => String(Number(v) || 0);

export function FeesStage({ goTo }: { goTo: (key: "session" | "classes") => void }) {
  const { current } = useSessions();
  const { classes: allClasses } = useClassesAndSections();
  const classes = allClasses.filter((c) => !current || !c.academic_year_id || c.academic_year_id === current.id);
  const refresh = useRefresh();
  const cq = useQuery({ queryKey: ["fee-components"], queryFn: () => api.feeComponents(true) });
  const sq = useQuery({ queryKey: ["fee-structures"], queryFn: () => api.feeStructures({}) });
  const components: FeeComponent[] = (cq.data ?? []).filter((c) => c.is_active !== false);
  const structures: FeeStructure[] = sq.data ?? [];

  const [lines, setLines] = useState<Line[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** The class-wide price for this component in the current session, if there is one. */
  const existingFor = (componentId: string, classId: string) =>
    structures.find((s) => s.component_id === componentId && s.class_id === classId && !s.section_id && !s.student_category && s.academic_year_id === current?.id && s.is_active !== false) ??
    structures.find((s) => s.component_id === componentId && s.class_id === classId && !s.section_id && !s.student_category && !s.academic_year_id && s.is_active !== false);

  // Build the grid once the lists are in.
  useEffect(() => {
    if (lines || cq.isLoading || sq.isLoading || !current) return;
    const fromExisting: Line[] = components.map((c) => {
      const cells: Record<string, string> = {};
      let frequency: FeeFrequency = "MONTHLY";
      let dueDay = "10";
      for (const k of classes) {
        const s = existingFor(c.id, k.id);
        if (s) {
          cells[k.id] = money(s.amount);
          frequency = s.frequency;
          dueDay = s.due_day ? String(s.due_day) : dueDay;
        }
      }
      return { key: c.id, componentId: c.id, name: c.name, code: c.code, frequency, dueDay, cells };
    });
    setLines(fromExisting.length ? fromExisting : [newLine("Tuition Fee", "MONTHLY"), newLine("Admission Fee", "ONE_TIME"), newLine("Exam Fee", "HALF_YEARLY")]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, cq.isLoading, sq.isLoading, current]);

  if (!current) return <Notice>Fees are priced for the active session. <button type="button" onClick={() => goTo("session")} className="font-semibold text-brand-700 underline">Create the session first</button>.</Notice>;
  if (!classes.length) return <Notice>Fees are priced per class. <button type="button" onClick={() => goTo("classes")} className="font-semibold text-brand-700 underline">Add the classes first</button>.</Notice>;
  if (!lines) return <Notice>Loading fees…</Notice>;

  function newLine(name = "", frequency: FeeFrequency = "MONTHLY"): Line {
    return { key: rowKey(), componentId: null, name, code: "", frequency, dueDay: "10", cells: {} };
  }
  const update = (key: string, patch: Partial<Line>) => setLines((l) => (l ?? []).map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const setCell = (key: string, classId: string, v: string) =>
    setLines((l) => (l ?? []).map((x) => (x.key === key ? { ...x, cells: { ...x.cells, [classId]: v.replace(/[^\d.]/g, "") } } : x)));
  const fillAll = (key: string, v: string) =>
    setLines((l) => (l ?? []).map((x) => (x.key === key ? { ...x, cells: Object.fromEntries(classes.map((c) => [c.id, v])) } : x)));

  // What saving would write.
  const work = lines.flatMap((l) =>
    classes.flatMap((c) => {
      const v = (l.cells[c.id] ?? "").trim();
      const s = l.componentId ? existingFor(l.componentId, c.id) : undefined;
      if (s) return v && money(v) !== money(s.amount) ? [{ l, classId: c.id, update: s.id, amount: v }] : [];
      return v && Number(v) > 0 ? [{ l, classId: c.id, update: null as string | null, amount: v }] : [];
    }),
  );
  const newComponents = lines.filter((l) => !l.componentId && l.name.trim());
  const dirty = work.length > 0 || newComponents.length > 0;

  const save = async (): Promise<boolean> => {
    setError(null);
    for (const l of lines) {
      const priced = Object.values(l.cells).some((v) => v.trim());
      if (!l.componentId && priced && !l.name.trim()) return fail("Name every fee line that has prices.");
    }
    try {
      const ids = new Map<string, string>();
      for (const l of newComponents) {
        const c = await api.createFeeComponent({ code: (l.code || codeFrom(l.name)).trim(), name: l.name.trim() });
        ids.set(l.key, c.id);
      }
      for (const w of work) {
        const componentId = w.l.componentId ?? ids.get(w.l.key);
        if (!componentId) continue;
        if (w.update) {
          await api.updateFeeStructure(w.update, { amount: w.amount });
        } else {
          await api.createFeeStructure({
            component_id: componentId,
            academic_year_id: current.id,
            class_id: w.classId,
            section_id: null,
            student_category: null,
            frequency: w.l.frequency,
            amount: w.amount,
            due_day: w.l.dueDay ? Number(w.l.dueDay) : null,
            late_fee_type: "none",
            late_fee_value: 0,
            late_fee_cap: 0,
            grace_days: 0,
          });
        }
      }
      setLines(null); // rebuild from what is now stored
      refresh(["fee-components"], ["fee-structures"]);
      return true;
    } catch (e) {
      setLines(null);
      refresh(["fee-components"], ["fee-structures"]);
      return fail(errText(e));
    }
  };
  function fail(msg: string) {
    setError(msg);
    return false;
  }

  const cols = `minmax(170px,1.4fr) 130px 70px 110px repeat(${classes.length}, minmax(84px,1fr)) 40px`;

  return (
    <div className="space-y-5">
      {error && <Notice tone="error">{error}</Notice>}

      <Block title={`Fees for ${current.name}`} action={<AddRowButton onClick={() => setLines([...lines, newLine()])} label="Add fee" />}>
        <div className="overflow-x-auto">
          <div className="space-y-2" style={{ minWidth: 520 + classes.length * 92 }}>
            <div className="grid gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500" style={{ gridTemplateColumns: cols }}>
              <span>Fee</span><span>How often</span><span>Due day</span><span>All classes</span>
              {classes.map((c) => <span key={c.id} className="truncate">{c.name}</span>)}
              <span />
            </div>
            {lines.map((l) => (
              <div key={l.key} className="grid items-center gap-2" style={{ gridTemplateColumns: cols }}>
                {l.componentId ? (
                  <span className="truncate text-sm font-semibold text-ink-900">{l.name}</span>
                ) : (
                  <input className={inputCls} value={l.name} onChange={(e) => update(l.key, { name: e.target.value })} placeholder="e.g. Tuition Fee" />
                )}
                <Select value={l.frequency} onChange={(v) => update(l.key, { frequency: v as FeeFrequency })} options={FREQUENCIES} />
                <input className={inputCls} value={l.dueDay} onChange={(e) => update(l.key, { dueDay: e.target.value.replace(/\D/g, "").slice(0, 2) })} inputMode="numeric" title="Day of the month it falls due" />
                <input
                  className={inputCls}
                  placeholder="Amount"
                  inputMode="decimal"
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); fillAll(l.key, (e.target as HTMLInputElement).value); } }}
                  onBlur={(e) => e.target.value && fillAll(l.key, e.target.value.replace(/[^\d.]/g, ""))}
                  title="Type an amount to fill every class"
                />
                {classes.map((c) => (
                  <input key={c.id} className={inputCls} value={l.cells[c.id] ?? ""} onChange={(e) => setCell(l.key, c.id, e.target.value)} inputMode="decimal" placeholder="—" />
                ))}
                {l.componentId ? <span /> : <RemoveButton onClick={() => setLines(lines.filter((x) => x.key !== l.key))} />}
              </div>
            ))}
          </div>
        </div>
        <p className="mt-3 text-[13px] text-slate-500">Amounts are per occurrence: a monthly fee of 2,000 bills 2,000 every month. Leave a class blank if the fee does not apply.</p>
      </Block>

      <Invoices sessionId={current.id} />

      <StageFooter onSave={save} dirty={dirty} hint={dirty ? `${work.length} prices to save` : undefined} />
    </div>
  );
}

function Invoices({ sessionId }: { sessionId: string }) {
  const period = new Date().toISOString().slice(0, 7);
  const [preview, setPreview] = useState<{ created: number; total: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const refresh = useRefresh();

  const run = async (dry: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.generateInvoices({ academic_year_id: sessionId, class_id: null, section_id: null, period, due_date: null, dry_run: dry });
      if (dry) setPreview({ created: res.created, total: res.total_amount });
      else {
        setPreview(null);
        setMsg({ tone: "success", text: `${res.created} invoices raised for ${period}.` });
        refresh();
      }
    } catch (e) {
      setMsg({ tone: "error", text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Block title={`Invoices for ${period}`}>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => run(true)} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-ink-900 hover:bg-slate-50 disabled:opacity-60">
          {busy && !preview && <Loader2 className="h-4 w-4 animate-spin" />} Preview this month's invoices
        </button>
        {preview && (
          <>
            <span className="text-[13px] text-slate-600">{preview.created} invoices, {Number(preview.total).toLocaleString("en-IN")} in all.</span>
            {preview.created > 0 && (
              <button type="button" onClick={() => run(false)} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} Raise {preview.created} invoices
              </button>
            )}
          </>
        )}
      </div>
      <p className="mt-2 text-[13px] text-slate-500">Save the prices first. Invoices are optional for going live.</p>
      {msg && <div className="mt-3"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
    </Block>
  );
}
