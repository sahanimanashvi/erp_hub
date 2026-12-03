"use client";

/**
 * Subjects — each subject typed once and ticked against every class that
 * teaches it. A subject is filed per session and class, so one line here
 * becomes one subject in each ticked class; a class that already has that
 * code is skipped rather than sent to fail on the server's uniqueness check.
 * Subjects already added are edited in place, class by class.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Subject } from "@skolar/api";
import { cn } from "@skolar/ui";
import { AddRowButton, Block, Notice, RemoveButton, StageFooter, errText, inputCls, useClassesAndSections, useRefresh, useSessions, rowKey } from "./kit";

type SField = "name" | "code" | "total_marks" | "passing_marks" | "is_elective";
const SFIELDS: SField[] = ["name", "code", "total_marks", "passing_marks", "is_elective"];

type Row = { key: string; name: string; code: string; total: string; pass: string; elective: boolean; classIds: string[] };

const COMMON: [string, string][] = [
  ["English", "ENG"], ["Hindi", "HIN"], ["Mathematics", "MATH"], ["Science", "SCI"], ["Social Science", "SST"], ["Computer", "COMP"],
];
/**
 * The subjects each board's schools usually teach, offered once the board is
 * picked on Profile (the first stage), so the subject list starts from the
 * school's own syllabus rather than a generic one (Principal BUG-55). Each line
 * is still the office's to edit, untick or remove before saving.
 */
const BY_BOARD: Record<string, [string, string][]> = {
  CBSE: [["English", "ENG"], ["Hindi", "HIN"], ["Mathematics", "MATH"], ["Science", "SCI"], ["Social Science", "SST"], ["Sanskrit", "SANS"], ["Computer Applications", "COMP"], ["Physical Education", "PE"]],
  ICSE: [["English", "ENG"], ["Hindi", "HIN"], ["Mathematics", "MATH"], ["Physics", "PHY"], ["Chemistry", "CHEM"], ["Biology", "BIO"], ["History & Civics", "HC"], ["Geography", "GEO"], ["Computer Applications", "COMP"]],
  "State Board": [["English", "ENG"], ["Regional Language", "LANG"], ["Hindi", "HIN"], ["Mathematics", "MATH"], ["Science", "SCI"], ["Social Science", "SST"]],
  IB: [["Language and Literature", "LL"], ["Language Acquisition", "LA"], ["Mathematics", "MATH"], ["Sciences", "SCI"], ["Individuals and Societies", "IS"], ["Arts", "ARTS"], ["Physical and Health Education", "PHE"], ["Design", "DES"]],
  IGCSE: [["English", "ENG"], ["Mathematics", "MATH"], ["Physics", "PHY"], ["Chemistry", "CHEM"], ["Biology", "BIO"], ["Computer Science", "CS"], ["Economics", "ECO"], ["Geography", "GEO"], ["History", "HIST"]],
};
const codeFrom = (name: string) => name.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase();

export function SubjectsStage({ goTo }: { goTo: (key: "profile" | "session" | "classes") => void }) {
  const generalQ = useQuery({ queryKey: ["setting", "general"], queryFn: () => api.getSetting<Record<string, unknown>>("general") });
  const board = String((generalQ.data?.value as Record<string, unknown> | undefined)?.board ?? "").trim();
  const suggested = BY_BOARD[board] ?? COMMON;
  const { current } = useSessions();
  const { classes: allClasses } = useClassesAndSections();
  const classes = allClasses.filter((c) => !current || !c.academic_year_id || c.academic_year_id === current.id);
  const refresh = useRefresh();
  const q = useQuery({
    queryKey: ["subjects", current?.id ?? "", "setup"],
    queryFn: () => api.subjects({ academic_year_id: current!.id }),
    enabled: !!current,
  });
  const existing: Subject[] = q.data?.items ?? [];
  const [rows, setRows] = useState<Row[]>([]);
  const [edit, setEdit] = useState<Record<string, Partial<Record<SField, string | boolean>>>>({});
  const [openClass, setOpenClass] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!current) return <Notice>Subjects are filed under the active session. <button type="button" onClick={() => goTo("session")} className="font-semibold text-brand-700 underline">Create the session first</button>.</Notice>;
  if (!classes.length) return <Notice>Subjects are added per class. <button type="button" onClick={() => goTo("classes")} className="font-semibold text-brand-700 underline">Add the classes first</button>.</Notice>;

  const allIds = classes.map((c) => c.id);
  const blank = (name = "", code = ""): Row => ({ key: rowKey(), name, code, total: "100", pass: "33", elective: false, classIds: allIds });
  const update = (key: string, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const hasCode = (classId: string, code: string) =>
    existing.some((s) => s.class_id === classId && s.code.trim().toLowerCase() === code.trim().toLowerCase());

  const addCommon = () =>
    setRows((r) => [
      ...r.filter((x) => x.name.trim()),
      ...suggested.filter(([n]) => !r.some((x) => x.name.trim().toLowerCase() === n.toLowerCase())).map(([n, c]) => blank(n, c)),
    ]);

  const newRows = rows.filter((r) => r.name.trim());
  const toCreate = newRows.flatMap((r) => r.classIds.filter((id) => !hasCode(id, r.code || codeFrom(r.name))).map((id) => ({ r, id })));
  const storedOf = (x: Subject, f: SField): string | boolean =>
    f === "is_elective" ? !!x.is_elective : f === "total_marks" || f === "passing_marks" ? (x[f] == null ? "" : String(x[f])) : String(x[f] ?? "");
  const valOf = (x: Subject, f: SField) => edit[x.id]?.[f] ?? storedOf(x, f);
  const setField = (id: string, f: SField, v: string | boolean) => setEdit((e) => ({ ...e, [id]: { ...e[id], [f]: v } }));
  const patches = existing
    .map((x) => {
      const patch: Record<string, unknown> = {};
      for (const f of SFIELDS) {
        const v = valOf(x, f);
        if (v === storedOf(x, f)) continue;
        patch[f] = f === "is_elective" ? v : f === "total_marks" || f === "passing_marks" ? (v === "" ? null : Number(v)) : String(v).trim();
      }
      return { x, patch };
    })
    .filter((p) => Object.keys(p.patch).length > 0);
  const dirty = toCreate.length > 0 || patches.length > 0;

  const save = async (): Promise<boolean> => {
    setError(null);
    for (const { x, patch } of patches) {
      if (patch.name === "" || patch.code === "") return fail(`${x.name} needs a name and a code.`);
    }
    for (const r of newRows) {
      if (!r.classIds.length) return fail(`Tick at least one class for ${r.name}.`);
      if (r.pass && r.total && Number(r.pass) > Number(r.total)) return fail(`Passing marks for ${r.name} cannot exceed total marks.`);
    }
    try {
      for (const { x, patch } of patches) await api.updateSubject(x.id, patch);
      for (const { r, id } of toCreate) {
        await api.createSubject({
          name: r.name.trim(),
          code: (r.code || codeFrom(r.name)).trim(),
          academic_year_id: current.id,
          class_id: id,
          ...(r.total ? { total_marks: Number(r.total) } : {}),
          ...(r.pass ? { passing_marks: Number(r.pass) } : {}),
          is_elective: r.elective,
        });
      }
      setRows([]);
      setEdit({});
      refresh(["subjects"]);
      return true;
    } catch (e) {
      refresh(["subjects"]);
      return fail(errText(e));
    }
  };
  function fail(msg: string) {
    setError(msg);
    return false;
  }

  const byClass = (id: string) => existing.filter((s) => s.class_id === id);

  return (
    <div className="space-y-5">
      {error && <Notice tone="error">{error}</Notice>}
      {!generalQ.isLoading && !BY_BOARD[board] && (
        <Notice>
          Pick the school&apos;s board on <button type="button" onClick={() => goTo("profile")} className="font-semibold text-brand-700 underline">Profile</button> first,
          and this stage offers that board&apos;s subjects in one click.
        </Notice>
      )}

      <Block
        title="Add subjects"
        action={
          <button type="button" onClick={addCommon} className="h-9 rounded-lg bg-brand-50 px-3 text-[13px] font-semibold text-brand-700 transition hover:bg-brand-100">
            + {BY_BOARD[board] ? `${board} subjects` : "Common subjects"}
          </button>
        }
      >
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.key} className="rounded-xl border border-slate-200 p-3">
              <div className="grid gap-2 sm:grid-cols-[1.6fr_110px_100px_100px_auto_40px] sm:items-center">
                <input className={inputCls} value={r.name} onChange={(e) => update(r.key, { name: e.target.value })} placeholder="Subject name" />
                <input className={inputCls} value={r.code} onChange={(e) => update(r.key, { code: e.target.value.toUpperCase() })} placeholder={codeFrom(r.name) || "Code"} />
                <input className={inputCls} value={r.total} onChange={(e) => update(r.key, { total: e.target.value.replace(/\D/g, "") })} placeholder="Total" inputMode="numeric" title="Total marks" />
                <input className={inputCls} value={r.pass} onChange={(e) => update(r.key, { pass: e.target.value.replace(/\D/g, "") })} placeholder="Pass" inputMode="numeric" title="Passing marks" />
                <label className="flex items-center gap-2 px-1 text-[13px] font-medium text-slate-600">
                  <input type="checkbox" checked={r.elective} onChange={(e) => update(r.key, { elective: e.target.checked })} className="h-4 w-4 accent-brand-600" /> Elective
                </label>
                <RemoveButton onClick={() => setRows(rows.filter((x) => x.key !== r.key))} />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => update(r.key, { classIds: r.classIds.length === allIds.length ? [] : allIds })}
                  className="rounded-md px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                >
                  {r.classIds.length === allIds.length ? "Clear all" : "All classes"}
                </button>
                {classes.map((c) => {
                  const on = r.classIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => update(r.key, { classIds: on ? r.classIds.filter((x) => x !== c.id) : [...r.classIds, c.id] })}
                      className={cn("rounded-md border px-2 py-1 text-xs font-semibold transition", on ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50")}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {!rows.length && <p className="py-1 text-[13px] text-slate-500">Add {BY_BOARD[board] ? `the ${board} subjects` : "the common subjects"} in one click, or add rows one by one.</p>}
          <AddRowButton onClick={() => setRows([...rows, blank()])} label="Add subject" />
        </div>
      </Block>

      {existing.length > 0 && (
        <Block title={`Subjects in ${current.name}`}>
          <div className="divide-y divide-slate-100">
            {classes.map((c) => {
              const list = byClass(c.id);
              const isOpen = openClass === c.id;
              return (
                <div key={c.id} className="py-2">
                  <button type="button" onClick={() => setOpenClass(isOpen ? null : c.id)} aria-expanded={isOpen} className="flex w-full flex-wrap items-center gap-2 py-1 text-left">
                    <span className="w-24 shrink-0 text-sm font-semibold text-ink-900">{c.name}</span>
                    {list.length ? (
                      list.map((x) => <span key={x.id} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">{x.name}</span>)
                    ) : (
                      <span className="text-xs text-slate-400">None yet</span>
                    )}
                    {list.length > 0 && <span className="ml-auto text-[13px] font-semibold text-brand-600">{isOpen ? "Close" : "Edit"}</span>}
                  </button>
                  {isOpen && list.length > 0 && (
                    <div className="mt-2 overflow-x-auto">
                      <div className="min-w-[640px] space-y-2 rounded-xl bg-slate-50 p-3">
                        <div className="grid grid-cols-[1.6fr_110px_100px_100px_90px] gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          <span>Subject</span><span>Code</span><span>Total</span><span>Pass</span><span>Elective</span>
                        </div>
                        {list.map((x) => (
                          <div key={x.id} className="grid grid-cols-[1.6fr_110px_100px_100px_90px] items-center gap-2">
                            <input className={inputCls} value={String(valOf(x, "name"))} onChange={(e) => setField(x.id, "name", e.target.value)} />
                            <input className={inputCls} value={String(valOf(x, "code"))} onChange={(e) => setField(x.id, "code", e.target.value.toUpperCase())} />
                            <input className={inputCls} value={String(valOf(x, "total_marks"))} onChange={(e) => setField(x.id, "total_marks", e.target.value.replace(/\D/g, ""))} inputMode="numeric" />
                            <input className={inputCls} value={String(valOf(x, "passing_marks"))} onChange={(e) => setField(x.id, "passing_marks", e.target.value.replace(/\D/g, ""))} inputMode="numeric" />
                            <label className="flex justify-center"><input type="checkbox" checked={!!valOf(x, "is_elective")} onChange={(e) => setField(x.id, "is_elective", e.target.checked)} className="h-4 w-4 accent-brand-600" /></label>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Block>
      )}

      <StageFooter onSave={save} dirty={dirty} hint={dirty ? `${toCreate.length} subjects to add` : undefined} />
    </div>
  );
}
