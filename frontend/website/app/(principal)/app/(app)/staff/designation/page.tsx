"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, pageForInstitution, pageInPlan, resolveAccess, type StaffRecord } from "@skolar/api";
import { Check, ChevronDown, Minus, RotateCcw, Save, Search, ShieldCheck, Trash2, User, Users, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { PageHeader } from "@principal/components/ui";
import { useInstitutionType, usePlanModules } from "@principal/lib/plan-modules";
import { DESIGNATIONS } from "../AddTeacherForm";
import { allTreeIds, asTreeTicks, privilegeTree, treeIdsFor, type TreeGroup } from "./privilege-tree";

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

// The privilege tree is the real menus, page by page (privilege-tree.ts): the
// staff portal's own pages, then the principal portal's office pages in its
// own groups and order. What is ticked here is exactly what the employee sees.
// Members & Access, this page and the School Profile are not offered: they stay
// the principal's (PRINCIPAL_ONLY_PAGES in @skolar/api).
// A sensible starting set for a class teacher (used when a teacher has no override yet
// and no matching designation grant to inherit).
const TEACHER_KEYS = ["home", "timetable", "attendance", "homework", "exam", "result", "student", "class", "communication", "leave", "salary", "holiday", "reports"];
const teacherGrant = () => treeIdsFor(TEACHER_KEYS);

type Desig = { id: number; name: string; type: "Others" | "Admin"; granted: string[] };

// Starting grants per designation. The list is keyed by the SAME vocabulary the
// Add Employee form offers (DESIGNATIONS), because a designation with no entry
// here matches nobody and therefore governs nothing — an employee with an
// unlisted designation keeps full access. Seeding from that one list is what
// makes "save a designation" actually reach the people who hold it.
const DEFAULT_GRANTS: Record<string, { type: "Others" | "Admin"; keys: string[] }> = {
  "Teacher":            { type: "Others", keys: [] },  // [] -> the teacher grant below
  "Senior Teacher":     { type: "Others", keys: [] },
  "Coordinator":        { type: "Others", keys: [] },
  "Head of Department": { type: "Others", keys: [] },
  "Vice Principal":     { type: "Admin",  keys: [] },
  "Librarian":          { type: "Others", keys: ["home", "operations", "student", "communication", "leave", "salary", "holiday"] },
  "Accountant":         { type: "Others", keys: ["home", "employee", "fees", "payments", "reports", "leave", "salary", "holiday"] },
  "Lab Assistant":      { type: "Others", keys: ["home", "class", "timetable", "leave", "salary", "holiday"] },
  "Clerk":              { type: "Others", keys: ["home", "employee", "admission", "communication", "leave", "salary", "holiday"] },
};
const seedDesigs = (): Desig[] => DESIGNATIONS.map((name, i) => {
  const d = DEFAULT_GRANTS[name] ?? { type: "Others" as const, keys: [] };
  return {
    id: i + 1,
    name,
    type: d.type,
    granted: d.type === "Admin" ? allTreeIds() : d.keys.length ? treeIdsFor(d.keys) : teacherGrant(),
  };
});

// The built-in starting grant of a designation the Add Employee form offers, for
// Reset to default (sheet round 11, DES-2). A designation the school typed
// itself has none.
const builtInDefault = (name: string): Pick<Desig, "type" | "granted"> | undefined =>
  seedDesigs().find((d) => d.name.trim().toLowerCase() === name.trim().toLowerCase());

// Per-employee override, keyed by staff id. Wins over the designation default.
type EmpOverride = { id: string; name: string; granted: string[] };

const fullName = (s: Pick<StaffRecord, "first_name" | "last_name">) => `${s.first_name} ${s.last_name ?? ""}`.trim();

function Chk({ on, some, onClick, label, bold }: { on: boolean; some?: boolean; onClick: () => void; label: string; bold?: boolean }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-2.5 text-left">
      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md border transition ${on ? "border-emerald-500 bg-emerald-500 text-white" : some ? "border-emerald-400 bg-emerald-100 text-emerald-600" : "border-slate-300 bg-white text-transparent"}`}>
        {on ? <Check className="h-4 w-4" /> : some ? <Minus className="h-3.5 w-3.5" /> : null}
      </span>
      <span className={bold ? "text-sm font-semibold text-ink-800" : "text-sm text-ink-700"}>{label}</span>
    </button>
  );
}

/** The tree this school's principal sees: only pages its plan and kind (school or college) have. */
function useVisibleTree(): TreeGroup[] {
  const planModules = usePlanModules();
  const institution = useInstitutionType();
  return useMemo(
    () =>
      privilegeTree()
        .map((g) => {
          const portal = g.section === "staff" ? "teacher" : "principal";
          return {
            ...g,
            pages: g.pages.filter((p) => pageInPlan(portal, p.href, planModules) && pageForInstitution(portal, p.href, institution)),
          };
        })
        .filter((g) => g.pages.length > 0),
    [planModules, institution],
  );
}

const SECTION = {
  staff: { title: "Staff portal", note: "The employee's own pages, in the staff portal's menu." },
  office: { title: "School office", note: "Principal-portal pages, opened inside the staff portal under School office. Grouped and named as in the principal's menu." },
} as const;

/** The reusable page-by-page grant tree. Drives either a designation or a
 *  single teacher's grants — whatever Set is passed in. */
function PrivilegeTree({ granted, setGranted, subtitle }: { granted: Set<string>; setGranted: (u: (g: Set<string>) => Set<string>) => void; subtitle?: string }) {
  const tree = useVisibleTree();
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const idsOf = (g: TreeGroup) => g.pages.map((p) => p.id);
  const visibleIds = useMemo(() => tree.flatMap(idsOf), [tree]);
  const toggleId = (id: string) => setGranted((g) => { const n = new Set(g); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleGroup = (grp: TreeGroup) => { const ids = idsOf(grp); const allOn = ids.every((i) => granted.has(i)); setGranted((g) => { const n = new Set(g); ids.forEach((i) => (allOn ? n.delete(i) : n.add(i))); return n; }); };
  const groupOn = (grp: TreeGroup) => idsOf(grp).every((i) => granted.has(i));
  const groupSome = (grp: TreeGroup) => idsOf(grp).some((i) => granted.has(i));
  const toggleOpen = (id: string) => setOpenGroups((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const multi = tree.filter((g) => g.pages.length > 1);
  const allOpen = multi.length > 0 && multi.every((g) => openGroups.has(g.id));
  const toggleAllOpen = () => setOpenGroups(allOpen ? new Set() : new Set(multi.map((g) => g.id)));
  // Tick (or untick) every page at once.
  const allSelected = visibleIds.every((i) => granted.has(i));
  const toggleSelectAll = () =>
    setGranted((g) => {
      const n = new Set(g);
      visibleIds.forEach((i) => (allSelected ? n.delete(i) : n.add(i)));
      return n;
    });
  const onCount = visibleIds.filter((i) => granted.has(i)).length;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <h2 className="flex items-center gap-2 text-base font-bold text-ink-900"><ShieldCheck className="h-4 w-4 text-brand-600" /> Privileges Details{subtitle && <span className="text-sm font-medium text-slate-400">· {subtitle}</span>}</h2>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={toggleSelectAll}
            data-testid="privileges-select-all"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${allSelected ? "border-slate-200 text-slate-600 hover:bg-slate-50" : "border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100"}`}
          >
            {allSelected ? <Minus className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
            {allSelected ? "Clear all" : "Select all"}
          </button>
          <button type="button" onClick={toggleAllOpen} className="text-xs font-semibold text-brand-600 transition hover:text-brand-700">{allOpen ? "Collapse all" : "Expand all"}</button>
          <span className="text-xs font-medium text-slate-400">{onCount} of {visibleIds.length} pages</span>
        </div>
      </div>
      {(["staff", "office"] as const).map((section) => {
        const groups = tree.filter((g) => g.section === section);
        if (!groups.length) return null;
        return (
          <div key={section} className="mb-6 last:mb-0" data-testid={`privileges-${section}`}>
            <div className="mb-2.5">
              <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">{SECTION[section].title}</h3>
              <p className="text-xs text-slate-400">{SECTION[section].note}</p>
            </div>
            <div className="space-y-2.5">
              {groups.map((grp) => {
                const open = openGroups.has(grp.id);
                const single = grp.pages.length === 1;
                const ids = idsOf(grp);
                const on = ids.filter((i) => granted.has(i)).length;
                let lastStage: string | undefined;
                return (
                  <div key={grp.id} className="overflow-hidden rounded-xl border border-slate-100" data-group={grp.label}>
                    <div className="flex items-center gap-2.5 px-3 py-2.5">
                      <button type="button" onClick={() => toggleGroup(grp)} aria-label={`Toggle ${grp.label}`} className="shrink-0">
                        <span className={`grid h-6 w-6 place-items-center rounded-md border transition ${groupOn(grp) ? "border-emerald-500 bg-emerald-500 text-white" : groupSome(grp) ? "border-emerald-400 bg-emerald-100 text-emerald-600" : "border-slate-300 bg-white text-transparent"}`}>
                          {groupOn(grp) ? <Check className="h-4 w-4" /> : groupSome(grp) ? <Minus className="h-3.5 w-3.5" /> : null}
                        </span>
                      </button>
                      <button type="button" onClick={() => (single ? toggleGroup(grp) : toggleOpen(grp.id))} className="flex flex-1 items-center justify-between text-left">
                        <span className="text-sm font-semibold text-ink-800">{grp.label}</span>
                        {!single && (
                          <span className="flex items-center gap-2 text-xs font-medium text-slate-400">
                            {on}/{ids.length}
                            <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
                          </span>
                        )}
                      </button>
                    </div>
                    {!single && open && (
                      <div className="border-t border-slate-100 bg-slate-50/60 px-3 py-3 pl-11">
                        <div className="grid grid-cols-1 gap-x-4 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-3">
                          {grp.pages.map((p) => {
                            // The principal menu's stage captions (Set up, Collect, Reports...).
                            const caption = p.stage && p.stage !== lastStage ? p.stage : undefined;
                            if (p.stage) lastStage = p.stage;
                            return (
                              <div key={p.id} className={caption ? "sm:col-span-2 lg:col-span-3" : undefined}>
                                {caption && <p className="mb-1.5 mt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{caption}</p>}
                                <Chk on={granted.has(p.id)} onClick={() => toggleId(p.id)} label={p.label} />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}

export default function DesignationPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const [mode, setMode] = useState<"teacher" | "desig">("teacher");

  // ---------- Saved config (both scopes live in school settings) ----------
  const settingQ = useQuery({ queryKey: ["setting", "designation_privileges"], queryFn: () => api.getSetting("designation_privileges") });
  const empQ = useQuery({ queryKey: ["setting", "employee_privileges"], queryFn: async () => { try { return await api.getSetting("employee_privileges"); } catch { return null; } } });
  const staffQ = useQuery({ queryKey: ["staff", "all"], queryFn: () => api.staff() });

  // ================= DESIGNATION (role) MODE =================
  const [desigs, setDesigs] = useState<Desig[]>(seedDesigs);
  const [sel, setSel] = useState("");
  const [name, setName] = useState("");
  const [type, setType] = useState<"Others" | "Admin">("Others");
  const [granted, setGranted] = useState<Set<string>>(() => new Set(teacherGrant()));
  const [desigSearch, setDesigSearch] = useState("");
  const [desigOpen, setDesigOpen] = useState(false);
  const filteredDesigs = desigs.filter((d) => d.name.toLowerCase().includes(desigSearch.trim().toLowerCase()));
  const selName = sel ? (desigs.find((d) => String(d.id) === sel)?.name ?? "") : "";

  useEffect(() => {
    const saved = (settingQ.data?.value as { designations?: Desig[] } | undefined)?.designations;
    if (saved && saved.length) setDesigs(saved);
  }, [settingQ.data]);

  const persistMut = useMutation({
    mutationFn: (list: Desig[]) => api.putSetting("designation_privileges", { designations: list }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setting", "designation_privileges"] }),
    onError: () => notify("Couldn't save — try again."),
  });
  const nextId = () => Math.max(0, ...desigs.map((d) => d.id)) + 1;
  function load(val: string) {
    setSel(val);
    const d = desigs.find((x) => String(x.id) === val);
    if (d) { setName(d.name); setType(d.type); setGranted(asTreeTicks(d.granted)); }
    else { setName(""); setType("Others"); setGranted(new Set(teacherGrant())); }
  }
  function pickType(t: "Others" | "Admin") {
    setType(t);
    if (t === "Admin") setGranted(new Set(allTreeIds()));
  }
  const [desigErr, setDesigErr] = useState("");
  function saveDesig() {
    setDesigErr("");
    if (!name.trim()) { setDesigErr("Pick a designation, or type a new one."); notify("Pick a designation, or type a new one."); return; }
    // One row per name: a second "Lab Assistant" would govern nobody (access
    // resolves by name) and clutter every designation picker.
    const dup = desigs.find((d) => d.name.trim().toLowerCase() === name.trim().toLowerCase() && String(d.id) !== sel);
    if (dup) { setDesigErr(`A designation named “${dup.name}” already exists.`); notify(`“${dup.name}” already exists`); return; }
    const g = Array.from(granted);
    const isEdit = !!sel;
    const next: Desig[] = isEdit
      ? desigs.map((d) => (String(d.id) === sel ? { ...d, name: name.trim(), type, granted: g } : d))
      : [{ id: nextId(), name: name.trim(), type, granted: g }, ...desigs];
    setDesigs(next);
    persistMut.mutate(next, { onSuccess: () => notify(isEdit ? "Designation updated ✓" : "Designation added ✓") });
    // After ADDING, reset the form so the next save appends a NEW designation
    // instead of editing the one just added (that locked adds after the first).
    if (!isEdit) { setSel(""); setName(""); setType("Others"); setGranted(new Set(teacherGrant())); }
  }
  // Reset to default (DES-2): the designation's built-in grant, saved on confirm.
  const [resetAsk, setResetAsk] = useState(false);
  const selDefault = sel ? builtInDefault(selName) : undefined;
  function resetDesig() {
    setResetAsk(false);
    if (!sel || !selDefault) return;
    const next = desigs.map((d) => (String(d.id) === sel ? { ...d, type: selDefault.type, granted: [...selDefault.granted] } : d));
    setDesigs(next);
    setType(selDefault.type);
    setGranted(asTreeTicks(selDefault.granted));
    persistMut.mutate(next, { onSuccess: () => notify(`${selName} reset to its default access`) });
  }
  const [delAsk, setDelAsk] = useState<Desig | null>(null);
  function delDesig(target?: Desig) {
    const id = target ? String(target.id) : sel;
    if (!id) return;
    const next = desigs.filter((d) => String(d.id) !== id);
    setDelAsk(null);
    setDesigs(next);
    setSel(""); setName(""); setType("Others"); setGranted(new Set(teacherGrant()));
    persistMut.mutate(next, { onSuccess: () => notify("Designation deleted ✓") });
  }

  // ================= TEACHER (individual) MODE =================
  const staffList = useMemo(() => staffQ.data?.items ?? [], [staffQ.data]);
  const overrides = useMemo(() => ((empQ.data?.value as { employees?: EmpOverride[] } | undefined)?.employees ?? []), [empQ.data]);
  const [tq, setTq] = useState("");
  const [openList, setOpenList] = useState(false);
  const [selStaff, setSelStaff] = useState<StaffRecord | null>(null);
  const [tGranted, setTGranted] = useState<Set<string>>(new Set());
  const boxRef = useRef<HTMLDivElement | null>(null);

  const filteredStaff = useMemo(() => {
    const q = tq.trim().toLowerCase();
    const list = q ? staffList.filter((s) => fullName(s).toLowerCase().includes(q) || (s.designation ?? "").toLowerCase().includes(q) || (s.employee_no ?? "").toLowerCase().includes(q)) : staffList;
    return list.slice(0, 30);
  }, [tq, staffList]);

  // Close the dropdown on outside click.
  useEffect(() => {
    function onDown(e: MouseEvent) { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpenList(false); }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  // What this employee gets TODAY, resolved by the same shared rule the staff
  // portal enforces with — so this form never previews access the portal won't give.
  function effectiveGrantFor(s: StaffRecord): Set<string> {
    const { grants } = resolveAccess({
      staffId: s.id,
      designation: s.designation,
      role: (s.profile as Record<string, unknown> | undefined)?.role as string | undefined,
      designations: desigs,
      overrides,
    });
    return grants ? asTreeTicks(grants) : new Set(allTreeIds()); // null = unrestricted
  }
  function pickTeacher(s: StaffRecord) {
    setSelStaff(s); setTq(fullName(s)); setOpenList(false);
    setTGranted(effectiveGrantFor(s));
  }

  const empMut = useMutation({
    mutationFn: (list: EmpOverride[]) => api.putSetting("employee_privileges", { employees: list }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setting", "employee_privileges"] }),
    onError: () => notify("Couldn't save — try again."),
  });
  function saveTeacher() {
    if (!selStaff) { notify("Search and select a teacher first."); return; }
    const next: EmpOverride[] = [{ id: selStaff.id, name: fullName(selStaff), granted: Array.from(tGranted) }, ...overrides.filter((e) => e.id !== selStaff.id)];
    empMut.mutate(next, { onSuccess: () => notify(`Access saved for ${fullName(selStaff)} ✓`) });
  }
  function resetTeacher() {
    if (!selStaff) return;
    const next = overrides.filter((e) => e.id !== selStaff.id);
    empMut.mutate(next, { onSuccess: () => notify("Reverted to role default ✓") });
    const { grants } = resolveAccess({
      designation: selStaff.designation,
      role: (selStaff.profile as Record<string, unknown> | undefined)?.role as string | undefined,
      designations: desigs,
      overrides: [],
    });
    setTGranted(grants ? asTreeTicks(grants) : new Set(allTreeIds()));
  }
  const hasOverride = !!selStaff && overrides.some((e) => e.id === selStaff.id);

  return (
    <div className="w-full space-y-6">
      {/* PageTitle alone renders nothing where it sits - it hands the heading to
          the top bar - so the sentence that says what the two toggles below do
          has to come from PageHeader's subtitle. */}
      <PageHeader title="Designations & Access" subtitle="Control which modules each employee sees. Set defaults per role, or override a specific teacher." />

      {/* Scope toggle: individual teacher vs. role/designation */}
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
        <button type="button" onClick={() => setMode("teacher")} className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${mode === "teacher" ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "text-ink-700 hover:bg-slate-50"}`}><User className="h-4 w-4" /> A specific teacher</button>
        <button type="button" onClick={() => setMode("desig")} className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${mode === "desig" ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "text-ink-700 hover:bg-slate-50"}`}><Users className="h-4 w-4" /> A designation (role)</button>
      </div>

      {mode === "teacher" ? (
        <>
          {/* Teacher search */}
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Select Teacher</h2>
            <div className="grid gap-4 lg:grid-cols-2">
              <div ref={boxRef} className="relative">
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Name <span className="text-red-500">*</span></label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    value={tq}
                    onChange={(e) => { setTq(e.target.value); setOpenList(true); if (selStaff) setSelStaff(null); }}
                    onFocus={() => setOpenList(true)}
                    placeholder={staffQ.isLoading ? "Loading teachers…" : "Search teacher by name, ID or role…"}
                    className={`${inp} pl-9 pr-9`}
                  />
                  {tq && <button type="button" onClick={() => { setTq(""); setSelStaff(null); setOpenList(true); }} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700" aria-label="Clear"><X className="h-4 w-4" /></button>}
                </div>
                {openList && (
                  <div className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
                    {filteredStaff.length === 0 ? (
                      <p className="px-4 py-3 text-sm text-slate-400">No teachers match “{tq}”.</p>
                    ) : filteredStaff.map((s) => {
                      const ov = overrides.some((e) => e.id === s.id);
                      return (
                        <button key={s.id} type="button" onClick={() => pickTeacher(s)} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-brand-50">
                          <span className="flex items-center gap-3 min-w-0">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-100 text-xs font-bold text-brand-700">{(s.first_name?.[0] ?? "?").toUpperCase()}{(s.last_name?.[0] ?? "").toUpperCase()}</span>
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-semibold text-ink-800">{fullName(s)}</span>
                              <span className="block truncate text-xs text-slate-500">{s.designation || "—"}{s.employee_no ? ` · ${s.employee_no}` : ""}</span>
                            </span>
                          </span>
                          {ov && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">Custom</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
                {selStaff && hasOverride && (
                  <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" data-testid="custom-access-note">
                    {fullName(selStaff)} has custom access saved for them alone, so the ticks below are theirs, not their designation&apos;s, and designation changes do not reach them. Reset to role default to follow the designation again.
                  </p>
                )}
                {selStaff && <p className="mt-2 text-xs text-slate-500">Editing access for <span className="font-semibold text-slate-700">{fullName(selStaff)}</span>{selStaff.designation ? ` · ${selStaff.designation}` : ""}{hasOverride ? " · has a custom override" : " · using role default"}.</p>}
              </div>
              <div className="rounded-xl border border-brand-100 bg-brand-50/60 p-4 text-sm text-ink-700">
                Each ticked page appears in this employee’s staff portal: their own pages, and the school office pages under School office, grouped as in your menu. Unticked pages are hidden. This overrides the role default for this one employee only.
              </div>
            </div>
          </section>

          {/* Privileges */}
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            {selStaff ? (
              <PrivilegeTree granted={tGranted} setGranted={setTGranted} subtitle={fullName(selStaff)} />
            ) : (
              <div className="flex flex-col items-center gap-2 py-14 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><User className="h-6 w-6" /></span>
                <p className="text-sm font-semibold text-slate-700">Search and select a teacher above</p>
                <p className="max-w-sm text-sm text-slate-500">Pick a teacher to see and edit exactly which modules they can access on their login.</p>
              </div>
            )}
            {selStaff && (
              <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4">
                {hasOverride && (
                  <button type="button" onClick={resetTeacher} disabled={empMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><RotateCcw className="h-4 w-4" /> Reset to role default</button>
                )}
                <button type="button" onClick={saveTeacher} disabled={empMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"><Save className="h-4 w-4" /> {empMut.isPending ? "Saving…" : "Save Access"}</button>
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          {/* Add Designation */}
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add Designation</h2>
            <div className="grid gap-4 lg:grid-cols-2">
              {/* One field: pick a designation to edit, or type a new one. There was a
                  separate Name box beside the picker, which read as a second, unneeded
                  name (sheet round 9, BUG-76). Picking one no longer renames it:
                  employees carry the name, so a rename would quietly drop their grant. */}
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Designation <span className="text-red-500">*</span></label>
                <div className="relative">
                  <input
                    value={desigOpen ? desigSearch : (sel ? selName : name)}
                    onChange={(e) => { const v = e.target.value; setDesigSearch(v); setDesigOpen(true); setDesigErr(""); if (!sel) setName(v); }}
                    onFocus={() => { setDesigOpen(true); setDesigSearch(sel ? "" : name); }}
                    placeholder="Pick a designation, or type a new one"
                    aria-label="Designation"
                    className={`${inp} pr-16`}
                  />
                  {(sel || name) && <button type="button" onClick={() => { if (sel) load(""); else setName(""); setDesigSearch(""); }} className="absolute right-9 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700" aria-label="Clear"><X className="h-4 w-4" /></button>}
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  {desigOpen && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setDesigOpen(false)} />
                      <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-y-auto rounded-xl border border-slate-100 bg-white py-1 shadow-xl">
                        {(() => {
                          const typed = desigSearch.trim();
                          const exact = desigs.some((d) => d.name.trim().toLowerCase() === typed.toLowerCase());
                          return typed && !exact ? (
                            <button type="button" onClick={() => { if (sel) load(""); setName(typed); setDesigSearch(""); setDesigOpen(false); }} className="block w-full px-3.5 py-2 text-left text-sm font-semibold text-brand-600 transition hover:bg-slate-50">+ New designation “{typed}”</button>
                          ) : !typed ? (
                            <button type="button" onClick={() => { if (sel) load(""); setDesigSearch(""); setDesigOpen(false); }} className="block w-full px-3.5 py-2 text-left text-sm font-semibold text-brand-600 transition hover:bg-slate-50">+ New Designation (type its name)</button>
                          ) : null;
                        })()}
                        {filteredDesigs.map((d) => (
                          <button key={d.id} type="button" onClick={() => { load(String(d.id)); setDesigSearch(""); setDesigOpen(false); }} className={`block w-full px-3.5 py-2 text-left text-sm transition hover:bg-slate-50 ${String(d.id) === sel ? "font-semibold text-brand-700" : "text-slate-700"}`}>{d.name}</button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
                {desigErr && <p className="mt-1.5 text-xs font-semibold text-red-600" role="alert">{desigErr}</p>}
                <p className="mt-1.5 text-xs text-slate-500">{sel ? `Editing “${selName}”'s modules.` : name.trim() ? `Saving adds “${name.trim()}” as a new designation.` : "Type a name to add a new designation."}</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-6">
              {(["Others", "Admin"] as const).map((t) => (
                <button key={t} type="button" onClick={() => pickType(t)} className="flex items-center gap-2 text-sm font-medium text-slate-700">
                  <span className={`grid h-5 w-5 place-items-center rounded-full border-2 ${type === t ? "border-emerald-500" : "border-slate-300"}`}>{type === t && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}</span>
                  {t}
                </button>
              ))}
            </div>
          </section>

          {/* Privileges */}
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <PrivilegeTree granted={granted} setGranted={setGranted} />
            <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4">
              {sel && selDefault && (
                <button type="button" onClick={() => setResetAsk(true)} disabled={persistMut.isPending} data-testid="designation-reset-default" className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><RotateCcw className="h-4 w-4" /> Reset to default</button>
              )}
              {sel && (
                <button type="button" onClick={() => delDesig()} disabled={persistMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl border border-rose-200 bg-white px-5 text-sm font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"><Trash2 className="h-4 w-4" /> Delete</button>
              )}
              <button type="button" onClick={saveDesig} disabled={persistMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"><Save className="h-4 w-4" /> {persistMut.isPending ? "Saving…" : sel ? "Update Designation" : "Save Designation"}</button>
            </div>
          </section>

          {/* Designation master — what the Add Employee form's Designation picker offers. */}
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-ink-900">Designations <span className="text-sm font-medium text-slate-400">· {desigs.length}</span></h2>
              <p className="text-xs text-slate-400">These are the choices on Add Staff → Designation.</p>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-100">
              <table className="w-full text-sm" data-testid="designation-table">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-2.5">Name</th><th className="px-4 py-2.5">Type</th><th className="px-4 py-2.5">Modules granted</th><th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {desigs.map((d) => (
                    <tr key={d.id} data-designation={d.name} className={`border-b border-slate-50 last:border-0 ${String(d.id) === sel ? "bg-brand-50/40" : "hover:bg-slate-50/60"}`}>
                      <td className="px-4 py-2.5 font-medium text-ink-800">{d.name}</td>
                      <td className="px-4 py-2.5 text-ink-700">{d.type}</td>
                      <td className="px-4 py-2.5 text-ink-700">{d.type === "Admin" ? "All" : `${asTreeTicks(d.granted).size} / ${allTreeIds().length}`}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-end gap-1">
                          <button type="button" onClick={() => { load(String(d.id)); setDesigErr(""); window.scrollTo({ top: 0, behavior: "smooth" }); }} title="Edit" aria-label={`Edit ${d.name}`} className="rounded-lg px-2 py-1 text-xs font-semibold text-brand-700 transition hover:bg-brand-50">Edit</button>
                          <button type="button" onClick={() => setDelAsk(d)} title="Delete" aria-label={`Delete ${d.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {resetAsk && selDefault && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setResetAsk(false)}>
              <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
                <h3 className="text-base font-bold text-ink-900">Reset “{selName}” to its default?</h3>
                <p className="mt-1 text-sm text-slate-500">
                  Its ticks are replaced with the built-in access for a {selName} ({selDefault.type === "Admin" ? "all pages" : `${asTreeTicks(selDefault.granted).size} pages`}) and saved now. Employees with their own custom access keep it.
                </p>
                <div className="mt-5 flex justify-end gap-2">
                  <button type="button" onClick={() => setResetAsk(false)} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
                  <button type="button" onClick={resetDesig} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white hover:brightness-95"><RotateCcw className="h-4 w-4" /> Reset</button>
                </div>
              </div>
            </div>
          )}
          {delAsk && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setDelAsk(null)}>
              <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
                <h3 className="text-base font-bold text-ink-900">Delete “{delAsk.name}”?</h3>
                <p className="mt-1 text-sm text-slate-500">Employees holding it keep their record; the designation is removed from the pickers.</p>
                <div className="mt-5 flex justify-end gap-2">
                  <button type="button" onClick={() => setDelAsk(null)} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
                  <button type="button" onClick={() => delDesig(delAsk)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700">Delete</button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
      <Toast message={toast} />
    </div>
  );
}
