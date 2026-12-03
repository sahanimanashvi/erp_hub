"use client";

/**
 * Classes — every class and its sections on one grid, saved in one pass.
 *
 * Sections are picked as a letter range: From A To E gives sections A, B, C,
 * D and E. One capacity applies to every section of the class. New classes are
 * created in the current session, then their sections one by one, as Class
 * Management does. Classes already in the session are edited in place, and
 * widening a class's range adds just the missing letters; nothing is deleted
 * here, so a range can grow but not shrink.
 */

import { useMemo, useState } from "react";
import { api, type SchoolClass } from "@skolar/api";
import { AddRowButton, Block, Notice, RemoveButton, Select, StageFooter, errText, inputCls, useClassesAndSections, useRefresh, useSessions, rowKey } from "./kit";

const DEPARTMENTS = ["Pre-Primary", "Primary", "Middle", "Secondary", "Senior Secondary"];
const TYPES = ["Yearly", "Semester", "Trimester", "Quarterly"];
const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));

/** Every letter from `from` to `to`, inclusive. Empty when `to` is before `from` or unset. */
const letterRange = (from: string, to: string) => {
  const a = LETTERS.indexOf(from);
  const b = LETTERS.indexOf(to);
  return a < 0 || b < a ? [] : LETTERS.slice(a, b + 1);
};

type EditField = "name" | "level" | "department" | "class_type";
const EDIT_FIELDS: EditField[] = ["name", "level", "department", "class_type"];

type Row = { key: string; name: string; level: string; department: string; class_type: string; secFrom: string; secTo: string; capacity: string };

const blank = (level = ""): Row => ({ key: rowKey(), name: "", level, department: "", class_type: "Yearly", secFrom: "A", secTo: "A", capacity: "40" });
const deptFor = (level: number) => (level <= 3 ? "Pre-Primary" : level <= 8 ? "Primary" : level <= 11 ? "Middle" : level <= 13 ? "Secondary" : "Senior Secondary");

const PRESETS: { label: string; names: string[] }[] = [
  { label: "Nursery to UKG", names: ["Nursery", "LKG", "UKG"] },
  { label: "Class 1 to 5", names: ["Class 1", "Class 2", "Class 3", "Class 4", "Class 5"] },
  { label: "Class 6 to 10", names: ["Class 6", "Class 7", "Class 8", "Class 9", "Class 10"] },
  { label: "Class 11 and 12", names: ["Class 11", "Class 12"] },
];
// Teaching order for the preset names, so the sequence is right without typing it.
const ORDER = ["Nursery", "LKG", "UKG", ...Array.from({ length: 12 }, (_, i) => `Class ${i + 1}`)];

const capacityOk = (v: string) => Number(v) >= 1 && Number(v) <= 200;

/** From / To letter pickers with the resulting sections spelled out underneath. */
function RangePicker({ from, to, onFrom, onTo, fromLocked, minTo, fromPlaceholder }: {
  from: string;
  to: string;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
  fromLocked?: boolean;
  minTo?: string;
  fromPlaceholder?: boolean;
}) {
  const toOptions = LETTERS.slice(Math.max(LETTERS.indexOf(minTo ?? from), 0));
  return (
    <div className="flex items-center gap-1.5">
      <Select value={from} onChange={onFrom} options={LETTERS} disabled={fromLocked} className="w-[68px]" placeholder={fromPlaceholder ? "—" : undefined} />
      <span className="text-[13px] text-slate-400">to</span>
      <Select value={to} onChange={onTo} options={toOptions} className="w-[68px]" placeholder="—" />
    </div>
  );
}

export function ClassesStage({ goToSession }: { goToSession: () => void }) {
  const { current } = useSessions();
  const { classes, sections } = useClassesAndSections();
  const refresh = useRefresh();
  const [rows, setRows] = useState<Row[]>([]);
  const [edit, setEdit] = useState<Record<string, Partial<Record<EditField, string>>>>({}); // class id → edited fields
  const [range, setRange] = useState<Record<string, { from?: string; to?: string }>>({}); // class id → section range
  const [cap, setCap] = useState<Record<string, string>>({}); // class id → capacity for all its sections
  const [error, setError] = useState<string | null>(null);

  const inSession = useMemo(
    () => classes.filter((c) => !current || !c.academic_year_id || c.academic_year_id === current.id),
    [classes, current],
  );
  const sectionsOf = (id: string) => sections.filter((s) => s.class_id === id);
  const taken = new Set(inSession.map((c) => c.name.trim().toLowerCase()));

  if (!current)
    return (
      <Notice>
        Classes are filed under the active session.{" "}
        <button type="button" onClick={goToSession} className="font-semibold text-brand-700 underline">Create the session first</button>.
      </Notice>
    );

  const addPreset = (names: string[]) =>
    setRows((r) => [
      ...r.filter((x) => x.name.trim()),
      ...names
        .filter((n) => !taken.has(n.toLowerCase()) && !r.some((x) => x.name.trim().toLowerCase() === n.toLowerCase()))
        .map((n) => {
          const level = ORDER.indexOf(n) + 1;
          return { ...blank(String(Math.min(level, 20))), name: n, department: deptFor(level) };
        }),
    ]);
  const update = (key: string, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  /* ---- existing classes ---- */
  const lettersOf = (id: string) =>
    sectionsOf(id).map((s) => s.name.trim().toUpperCase()).filter((n) => LETTERS.includes(n)).sort();
  const otherNamesOf = (id: string) => sectionsOf(id).map((s) => s.name.trim()).filter((n) => !LETTERS.includes(n.toUpperCase()));
  /** The range shown for a class: its existing letters, widened by whatever was picked. */
  const rangeOf = (id: string) => {
    const have = lettersOf(id);
    return {
      from: range[id]?.from ?? have[0] ?? "A",
      to: range[id]?.to ?? have[have.length - 1] ?? "",
    };
  };
  const newSectionsFor = (id: string) => {
    const { from, to } = rangeOf(id);
    const have = new Set(sectionsOf(id).map((s) => s.name.trim().toUpperCase()));
    return letterRange(from, to).filter((n) => !have.has(n));
  };
  const storedCap = (id: string) => String(sectionsOf(id)[0]?.capacity ?? 40);
  const capOf = (id: string) => cap[id] ?? storedCap(id);
  const capUpdates = inSession.flatMap((c) =>
    cap[c.id] === undefined ? [] : sectionsOf(c.id).filter((s) => String(s.capacity) !== cap[c.id]),
  );

  const stored = (c: SchoolClass, f: EditField) =>
    f === "level" ? String(c.level ?? "") : String((c as unknown as Record<string, unknown>)[f] ?? "");
  const valueOf = (c: SchoolClass, f: EditField) => edit[c.id]?.[f] ?? stored(c, f);
  const setEditField = (id: string, f: EditField, v: string) => setEdit((e) => ({ ...e, [id]: { ...e[id], [f]: v } }));
  const classPatches = inSession
    .map((c) => {
      const patch: Record<string, unknown> = {};
      for (const f of EDIT_FIELDS) {
        const v = valueOf(c, f);
        if (v !== stored(c, f)) patch[f] = f === "level" ? Number(v) || 0 : v.trim();
      }
      return { c, patch };
    })
    .filter((x) => Object.keys(x.patch).length > 0);

  const newRows = rows.filter((r) => r.name.trim());
  const dirty =
    newRows.length > 0 ||
    classPatches.length > 0 ||
    capUpdates.length > 0 ||
    inSession.some((c) => newSectionsFor(c.id).length > 0);

  const save = async (): Promise<boolean> => {
    setError(null);
    for (const { c, patch } of classPatches) {
      if (patch.name !== undefined && !String(patch.name)) return fail(`${c.name} needs a name.`);
    }
    for (const c of inSession) {
      if (cap[c.id] !== undefined && !capacityOk(cap[c.id]!)) return fail(`Capacity for ${c.name} must be between 1 and 200.`);
    }
    for (const r of newRows) {
      if (taken.has(r.name.trim().toLowerCase())) return fail(`${r.name} already exists in this session.`);
      if (!r.department) return fail(`Choose a department for ${r.name}.`);
      if (!letterRange(r.secFrom, r.secTo).length) return fail(`Choose the sections for ${r.name}.`);
      if (!capacityOk(r.capacity)) return fail(`Capacity for ${r.name} must be between 1 and 200.`);
    }
    try {
      for (const { c, patch } of classPatches) await api.updateClass(c.id, patch);
      for (const s of capUpdates) await api.updateSection(s.id, { capacity: Number(cap[s.class_id]) });
      for (const c of inSession) {
        for (const name of newSectionsFor(c.id)) await api.createSection({ class_id: c.id, name, capacity: Number(capOf(c.id)) || 40 });
      }
      for (const r of newRows) {
        const created = await api.createClass({
          name: r.name.trim(),
          level: Number(r.level) || 0,
          department: r.department,
          class_type: r.class_type,
          academic_year_id: current.id,
        });
        for (const name of letterRange(r.secFrom, r.secTo)) {
          await api.createSection({ class_id: created.id, name, capacity: Number(r.capacity) || 40 });
        }
      }
      setRows([]);
      setEdit({});
      setRange({});
      setCap({});
      refresh(["classes"], ["sections"]);
      return true;
    } catch (e) {
      refresh(["classes"], ["sections"]);
      return fail(errText(e));
    }
  };
  function fail(msg: string) {
    setError(msg);
    return false;
  }

  const sectionsLabel = (names: string[]) => (names.length ? names.join(", ") : "None");

  return (
    <div className="space-y-5">
      {error && <Notice tone="error">{error}</Notice>}

      {inSession.length > 0 && (
        <Block title={`Classes in ${current.name}`}>
          <div className="overflow-x-auto">
            <div className="min-w-[1000px] space-y-2">
              <div className="grid grid-cols-[1.2fr_90px_1.2fr_1fr_1.8fr_100px] gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <span>Class name</span><span>Sequence</span><span>Department</span><span>Type</span><span>Sections</span><span>Capacity</span>
              </div>
              {inSession.map((c) => {
                const have = lettersOf(c.id);
                const others = otherNamesOf(c.id);
                const r = rangeOf(c.id);
                const adding = newSectionsFor(c.id);
                return (
                  <div key={c.id} className="grid grid-cols-[1.2fr_90px_1.2fr_1fr_1.8fr_100px] items-start gap-2 border-t border-slate-100 pt-2">
                    <input className={inputCls} value={valueOf(c, "name")} onChange={(e) => setEditField(c.id, "name", e.target.value)} />
                    <Select value={valueOf(c, "level")} onChange={(v) => setEditField(c.id, "level", v)} options={Array.from({ length: 21 }, (_, i) => String(i))} />
                    <Select value={valueOf(c, "department")} onChange={(v) => setEditField(c.id, "department", v)} options={DEPARTMENTS} placeholder="Choose" />
                    <Select value={valueOf(c, "class_type")} onChange={(v) => setEditField(c.id, "class_type", v)} options={TYPES} placeholder="—" />
                    <div>
                      <RangePicker
                        from={r.from}
                        to={r.to}
                        onFrom={(v) => setRange({ ...range, [c.id]: { ...range[c.id], from: v } })}
                        onTo={(v) => setRange({ ...range, [c.id]: { ...range[c.id], to: v } })}
                        // Existing sections stay, so the range can only grow past the last one.
                        fromLocked={have.length > 0}
                        minTo={have[have.length - 1]}
                      />
                      <p className="mt-1 text-xs text-slate-500">
                        {have.length || others.length ? sectionsLabel([...have, ...others]) : <span className="font-semibold text-[#C24A10]">No section yet</span>}
                        {adding.length > 0 && <span className="font-semibold text-brand-700"> + {adding.join(", ")}</span>}
                      </p>
                    </div>
                    <input
                      aria-label={`Capacity of each section in ${c.name}`}
                      className={inputCls}
                      value={capOf(c.id)}
                      onChange={(e) => setCap({ ...cap, [c.id]: e.target.value.replace(/\D/g, "").slice(0, 3) })}
                      inputMode="numeric"
                    />
                  </div>
                );
              })}
            </div>
          </div>
          <p className="mt-3 text-[13px] text-slate-500">Capacity is per section and applies to every section of the class.</p>
        </Block>
      )}

      <Block
        title={inSession.length ? "Add more classes" : "Add the classes the school teaches"}
        action={
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button key={p.label} type="button" onClick={() => addPreset(p.names)} className="h-9 rounded-lg bg-brand-50 px-3 text-[13px] font-semibold text-brand-700 transition hover:bg-brand-100">
                + {p.label}
              </button>
            ))}
          </div>
        }
      >
        <div className="overflow-x-auto">
          <div className="min-w-[940px] space-y-2">
            <div className="grid grid-cols-[1.3fr_90px_1.2fr_1fr_1.5fr_100px_40px] gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Class name</span><span>Sequence</span><span>Department</span><span>Type</span><span>Sections</span><span>Capacity</span><span />
            </div>
            {rows.map((r) => (
              <div key={r.key} className="grid grid-cols-[1.3fr_90px_1.2fr_1fr_1.5fr_100px_40px] items-start gap-2">
                <input className={inputCls} value={r.name} onChange={(e) => update(r.key, { name: e.target.value })} placeholder="e.g. Class 1" />
                <Select value={r.level} onChange={(v) => update(r.key, { level: v })} options={Array.from({ length: 20 }, (_, i) => String(i + 1))} placeholder="—" />
                <Select value={r.department} onChange={(v) => update(r.key, { department: v })} options={DEPARTMENTS} placeholder="Choose" />
                <Select value={r.class_type} onChange={(v) => update(r.key, { class_type: v })} options={TYPES} />
                <div>
                  <RangePicker
                    from={r.secFrom}
                    to={r.secTo}
                    onFrom={(v) => update(r.key, { secFrom: v, secTo: LETTERS.indexOf(r.secTo) < LETTERS.indexOf(v) ? v : r.secTo })}
                    onTo={(v) => update(r.key, { secTo: v })}
                  />
                  <p className="mt-1 text-xs text-slate-500">{sectionsLabel(letterRange(r.secFrom, r.secTo))}</p>
                </div>
                <input
                  aria-label={`Capacity of each section in ${r.name || "this class"}`}
                  className={inputCls}
                  value={r.capacity}
                  onChange={(e) => update(r.key, { capacity: e.target.value.replace(/\D/g, "").slice(0, 3) })}
                  inputMode="numeric"
                />
                <RemoveButton onClick={() => setRows(rows.filter((x) => x.key !== r.key))} />
              </div>
            ))}
            {!rows.length && <p className="py-3 text-[13px] text-slate-500">Use a quick fill above, or add rows one by one.</p>}
            <AddRowButton onClick={() => setRows([...rows, blank()])} label="Add class" />
          </div>
        </div>
      </Block>

      <StageFooter onSave={save} dirty={dirty} hint={dirty ? `${newRows.length} new ${newRows.length === 1 ? "class" : "classes"}` : undefined} />
    </div>
  );
}
