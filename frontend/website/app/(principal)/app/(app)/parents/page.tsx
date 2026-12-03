"use client";

import Link from "@principal/link";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type GuardianRecord, type SchoolClass, type Section, type StudentRecord } from "@skolar/api";
import {
  AlertTriangle,
  Columns3,
  Download,
  Eye,
  Loader2,
  Mail,
  MessageSquare,
  MoreVertical,
  Pencil,
  Phone,
  Plus,
  Upload,
  Users,
} from "lucide-react";
import { FilterBar, FilterSearch, FilterSelect, Pager } from "@skolar/ui";
import { Avatar, Card, StatCard, StatsBar } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useAcademicCascade } from "@principal/lib/filters";

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const relationStyles: Record<string, string> = {
  Father: "bg-emerald-100 text-emerald-700",
  Mother: "bg-pink-100 text-pink-700",
  Guardian: "bg-brand-100 text-brand-700",
  Parent: "bg-slate-100 text-ink-700",
};

const PER = 25;

export default function ParentsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [modal, setModal] = useState<null | "add">(null);
  // Filters (applied to the loaded guardians: the guardians API takes no filter).
  // Class and Section are those of any child the guardian is linked to; the
  // class list is the current session's, and Section waits for a class.
  const [q, setQ] = useState("");
  const [relation, setRelation] = useState("");
  const [login, setLogin] = useState("");
  const [offset, setOffset] = useState(0);
  const cascade = useAcademicCascade();

  const guardiansQ = useQuery({ queryKey: ["guardians"], queryFn: () => api.guardians() });
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  const guardians = useMemo(() => guardiansQ.data?.items ?? [], [guardiansQ.data]);
  const students = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data]);
  const classes = useMemo(() => classesQ.data?.items ?? [], [classesQ.data]);
  const sections = useMemo(() => sectionsQ.data?.items ?? [], [sectionsQ.data]);

  const sectionLabel = useMemo(() => {
    const classById = new Map(classes.map((c) => [c.id, c] as const));
    const m = new Map<string, string>();
    for (const s of sections) m.set(s.id, `${classById.get(s.class_id)?.name ?? "—"} - ${s.name}`);
    return m;
  }, [classes, sections]);

  // Which class each section belongs to, for "has a child in this class".
  const classOfSection = useMemo(() => new Map(sections.map((s) => [s.id, s.class_id] as const)), [sections]);

  type Row = { id: string; name: string; email: string; phone: string; relation: string; primaryStudent: string; primaryStudentId: string; primaryClass: string; more: number; hasLogin: boolean; sectionIds: string[] };
  const rows: Row[] = useMemo(() => {
    return guardians.map((g) => {
      const first = g.students[0];
      return {
        id: g.id,
        name: `${g.first_name} ${g.last_name ?? ""}`.trim(),
        email: g.email || "—",
        phone: g.phone || "—",
        relation: cap(g.relation || "parent"),
        primaryStudent: first?.student_name ?? "—",
        primaryStudentId: first?.student_id ?? "",
        primaryClass: first?.section_id ? sectionLabel.get(first.section_id) ?? "—" : "—",
        more: Math.max(0, g.students.length - 1),
        hasLogin: !!g.user_id,
        sectionIds: g.students.map((s) => s.section_id).filter((id): id is string => !!id),
      };
    });
  }, [guardians, sectionLabel]);

  const relationOptions = useMemo(
    () => [...new Set(rows.map((r) => r.relation))].sort().map((r) => ({ value: r, label: r })),
    [rows],
  );

  const { classId, sectionId } = cascade;
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (s && ![r.name, r.email, r.phone, r.primaryStudent].some((v) => v.toLowerCase().includes(s))) return false;
      if (relation && r.relation !== relation) return false;
      if (login && r.hasLogin !== (login === "yes")) return false;
      if (classId && !r.sectionIds.some((id) => classOfSection.get(id) === classId)) return false;
      if (sectionId && !r.sectionIds.includes(sectionId)) return false;
      return true;
    });
  }, [rows, q, relation, login, classId, sectionId, classOfSection]);
  const activeFilters = [q, relation, login, classId, sectionId].filter(Boolean).length;
  // Any filter change goes back to the first page.
  const filterKey = [q, relation, login, classId, sectionId].join("|");
  useEffect(() => setOffset(0), [filterKey]);
  function clearFilters() { setQ(""); setRelation(""); setLogin(""); cascade.reset(); }

  const linkedStudents = new Set(guardians.flatMap((g) => g.students.map((s) => s.student_id))).size;
  const withLogin = rows.filter((r) => r.hasLogin).length;
  const stats = [
    { label: "Total Parents", value: String(rows.length), sub: "All Guardians" },
    { label: "With Portal Login", value: String(withLogin), sub: rows.length ? `${Math.round((withLogin / rows.length) * 100)}% linked` : "—" },
    { label: "Linked Students", value: String(linkedStudents), sub: "Across All Classes" },
    { label: "Fathers", value: String(rows.filter((r) => r.relation === "Father").length), sub: "Guardians" },
    { label: "Mothers", value: String(rows.filter((r) => r.relation === "Mother").length), sub: "Guardians" },
  ];

  const start = offset < filtered.length ? offset : Math.max(0, Math.ceil(filtered.length / PER) - 1) * PER;
  const visible = filtered.slice(start, start + PER);

  const invalidate = () => { qc.invalidateQueries({ queryKey: ["guardians"] }); };

  const addMut = useMutation({
    mutationFn: ({ studentId, body }: { studentId: string; body: Record<string, unknown> }) => api.addGuardian(studentId, body),
    onSuccess: () => { invalidate(); setModal(null); notify("Parent added ✓"); },
    onError: (e) => notify(errMsg(e)),
  });

  // Row actions: view profile, edit details, and a ⋮ menu.
  const [viewing, setViewing] = useState<GuardianRecord | null>(null);
  const [editing, setEditing] = useState<GuardianRecord | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const guardianById = (id: string) => guardians.find((g) => g.id === id) ?? null;
  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.updateGuardian(id, body),
    onSuccess: () => { invalidate(); setEditing(null); notify("Parent updated ✓"); },
    onError: (e) => notify(errMsg(e)),
  });

  function exportCsv() {
    const head = ["Name", "Email", "Phone", "Relation", "Student", "Class", "Portal Login"];
    const body = filtered.map((p) => [p.name, p.email, p.phone, p.relation, p.primaryStudent, p.primaryClass, p.hasLogin ? "Yes" : "No"]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","));
    const blob = new Blob([[head.join(","), ...body].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "parents.csv"; a.click();
    URL.revokeObjectURL(url);
    notify("Parents exported ✓");
  }

  const isLoading = guardiansQ.isLoading;

  return (
    <>
      <PageTitle>{"Parents"}</PageTitle>
      {/* KPI cards, with the page's actions beside them */}
      <StatsBar
        actions={
          <button data-feedback="off" onClick={() => setModal("add")} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
            <Plus className="h-4 w-4" /> Add Parent
          </button>
        }
      >
        {stats.map((s) => (
          <StatCard key={s.label} label={s.label} value={isLoading ? "—" : s.value} hint={s.sub} />
        ))}
      </StatsBar>

      {/* Filter bar */}
      <Card className="mt-6">
        <FilterBar active={activeFilters} onClear={clearFilters}>
          <FilterSearch value={q} onChange={setQ} placeholder="Parent, email, phone, student" />
          <FilterSelect label="Class" value={cascade.classId} onChange={cascade.setClassId} options={cascade.classOptions} loading={cascade.loading.classes} />
          <FilterSelect label="Section" value={cascade.sectionId} onChange={cascade.setSectionId} options={cascade.sectionOptions} dependsOn={{ label: "Class", value: cascade.classId }} loading={cascade.loading.sections} />
          <FilterSelect label="Relation" value={relation} onChange={setRelation} options={relationOptions} />
          <FilterSelect label="Portal login" value={login} onChange={setLogin} options={[{ value: "yes", label: "Has login" }, { value: "no", label: "No login" }]} />
        </FilterBar>
      </Card>

      {/* Table */}
      <Card className="mt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-500">
            {isLoading ? "Loading…" : filtered.length === 0 ? "No parents to show" : `Showing ${start + 1} to ${Math.min(start + PER, filtered.length)} of ${filtered.length} parents`}
          </p>
          <button data-feedback="off" onClick={exportCsv} className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
            <Download className="h-4 w-4" /> Export
          </button>
        </div>

        {guardiansQ.isError ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-500"><AlertTriangle className="h-6 w-6" /></span>
            <p className="font-semibold text-ink-800">Couldn’t load parents</p>
            <p className="max-w-sm text-sm text-slate-500">{errMsg(guardiansQ.error)}</p>
            <button data-feedback="off" onClick={() => guardiansQ.refetch()} className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">Retry</button>
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center gap-3 py-20 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading parents…</div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Users className="h-6 w-6" /></span>
            <h2 className="text-lg font-bold text-ink-900">No parents yet</h2>
            <p className="max-w-sm text-sm text-slate-500">Add a parent/guardian and link them to a student to get started.</p>
            <button data-feedback="off" onClick={() => setModal("add")} className="mt-1 inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Add Parent</button>
          </div>
        ) : (
          <>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-3 pr-3 font-medium">Parent / Guardian</th>
                  <th className="py-3 pr-3 font-medium">Student(s)</th>
                  <th className="py-3 pr-3 font-medium">Relation</th>
                  <th className="py-3 pr-3 font-medium">Phone</th>
                  <th className="py-3 pr-3 font-medium">Email</th>
                  <th className="py-3 pr-3 font-medium">Portal Login</th>
                  <th className="py-3 pr-3 font-medium">Contact</th>
                  <th className="py-3 pr-1 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => (
                  <tr key={p.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="py-3.5 pr-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={p.name} seed={p.email} className="h-9 w-9" />
                        <div><p className="font-medium text-ink-800">{p.name}</p><p className="text-xs text-slate-400">{p.email}</p></div>
                      </div>
                    </td>
                    <td className="py-3.5 pr-3">
                      <div className="flex items-center gap-2">
                        <div>
                          {p.primaryStudentId ? (
                            <Link href={`/students/${p.primaryStudentId}`} className="font-medium text-slate-700 hover:text-brand-700 hover:underline" title="Open profile">{p.primaryStudent}</Link>
                          ) : (
                            <p className="font-medium text-slate-700">{p.primaryStudent}</p>
                          )}
                          <p className="text-xs text-slate-400">{p.primaryClass}</p>
                        </div>
                        {p.more > 0 && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-600">+{p.more} more</span>}
                      </div>
                    </td>
                    <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${relationStyles[p.relation] ?? relationStyles.Parent}`}>{p.relation}</span></td>
                    <td className="py-3.5 pr-3 tabular-nums text-ink-700">{p.phone}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{p.email}</td>
                    <td className="py-3.5 pr-3">{p.hasLogin ? <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700">Linked</span> : <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">No login</span>}</td>
                    <td className="py-3.5 pr-3">
                      <div className="flex items-center gap-1">
                        <a href={p.email !== "—" ? `mailto:${p.email}` : undefined} className="grid h-8 w-8 place-items-center rounded-lg text-brand-500 transition hover:bg-brand-50"><Mail className="h-4 w-4" /></a>
                        <a href={p.phone !== "—" ? `sms:${p.phone}` : undefined} className="grid h-8 w-8 place-items-center rounded-lg text-brand-500 transition hover:bg-brand-50"><MessageSquare className="h-4 w-4" /></a>
                        <a href={p.phone !== "—" ? `tel:${p.phone}` : undefined} className="grid h-8 w-8 place-items-center rounded-lg text-brand-500 transition hover:bg-brand-50"><Phone className="h-4 w-4" /></a>
                      </div>
                    </td>
                    <td className="py-3.5 pr-1">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => { const g = guardianById(p.id); if (g) setViewing(g); }} title="View profile" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Eye className="h-4 w-4" /></button>
                        <button onClick={() => { const g = guardianById(p.id); if (g) setEditing(g); }} title="Edit" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                        <button onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu(menu?.id === p.id ? null : { id: p.id, x: b.right, y: b.bottom }); }} title="More actions" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><MoreVertical className="h-4 w-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-sm text-slate-400">No parents match your filters.</td></tr>}
              </tbody>
            </table>
          </div>
          <Pager offset={start} limit={PER} total={filtered.length} onOffset={setOffset} />
          </>
        )}
      </Card>

      {modal === "add" && (
        <AddParentModal students={students} sectionLabel={sectionLabel} saving={addMut.isPending} onClose={() => setModal(null)} onSave={(studentId, body) => addMut.mutate({ studentId, body })} />
      )}
      {viewing && (
        <GuardianProfileModal guardian={viewing} sectionLabel={sectionLabel} onClose={() => setViewing(null)} onEdit={() => { setEditing(viewing); setViewing(null); }} />
      )}
      {editing && (
        <GuardianEditModal guardian={editing} saving={updateMut.isPending} onClose={() => setEditing(null)} onSave={(body) => updateMut.mutate({ id: editing.id, body })} />
      )}
      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div className="fixed z-50 w-40 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: menu.y + 4, left: Math.max(8, menu.x - 160) }}>
            <button onClick={() => { const g = guardianById(menu.id); setMenu(null); if (g) setViewing(g); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">View profile</button>
            <button onClick={() => { const g = guardianById(menu.id); setMenu(null); if (g) setEditing(g); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Edit details</button>
          </div>
        </>
      )}

      <Toast message={toast} />
    </>
  );
}

/* ---------- Add Parent modal ---------- */

const inpM =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function AddParentModal({ students, sectionLabel, saving, onClose, onSave }: {
  students: StudentRecord[];
  sectionLabel: Map<string, string>;
  saving: boolean;
  onClose: () => void;
  onSave: (studentId: string, body: Record<string, unknown>) => void;
}) {
  const [studentId, setStudentId] = useState("");
  const [fullName, setFullName] = useState("");
  const [rel, setRel] = useState("father");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!studentId) return setError("Select the student to link.");
    if (!fullName.trim()) return setError("Parent / guardian name is required.");
    const [first, ...rest] = fullName.trim().split(/\s+/);
    onSave(studentId, {
      first_name: first || fullName.trim(),
      last_name: rest.join(" ") || null,
      relation: rel,
      phone: phone.trim() || null,
      email: email.trim() || null,
      is_primary: true,
    });
  }

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 h-full w-full overflow-y-auto bg-white shadow-2xl">
        <div className="border-b border-slate-100 px-6 py-5">
          <h2 className="text-lg font-bold text-ink-900">Add Parent / Guardian</h2>
          <p className="mt-0.5 text-sm text-slate-500">Link a parent to an existing student.</p>
        </div>
        <form onSubmit={submit} className="space-y-4 px-6 py-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Student <span className="text-red-500">*</span></label>
            <select value={studentId} onChange={(e) => { setStudentId(e.target.value); setError(""); }} className={inpM}>
              <option value="">{students.length ? "Select a student" : "No students — add a student first"}</option>
              {students.map((s) => {
                const cls = s.section_id ? sectionLabel.get(s.section_id) : null;
                return <option key={s.id} value={s.id}>{`${s.first_name} ${s.last_name ?? ""}`.trim()}{cls ? ` (${cls})` : ""}</option>;
              })}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Parent / Guardian Name <span className="text-red-500">*</span></label>
            <input autoFocus value={fullName} onChange={(e) => { setFullName(e.target.value); setError(""); }} placeholder="e.g. Rohit Sharma" className={inpM} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Relation</label>
              <select value={rel} onChange={(e) => setRel(e.target.value)} className={inpM}>
                <option value="father">Father</option>
                <option value="mother">Mother</option>
                <option value="guardian">Guardian</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Phone</label>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9876543210" className={inpM} />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Email</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@email.com" className={inpM} />
          </div>
          {error && <p className="text-sm font-medium text-red-600">{error}</p>}
          <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
            <button type="submit" disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} {saving ? "Saving…" : "Add Parent"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ---------- View parent profile (read-only) ---------- */
const pInp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const pLbl = "mb-1 block text-xs font-semibold text-slate-500";
const RELATIONS = ["Father", "Mother", "Guardian", "Grandfather", "Grandmother", "Uncle", "Aunt", "Other"];

function GuardianProfileModal({ guardian, sectionLabel, onClose, onEdit }: {
  guardian: GuardianRecord; sectionLabel: Map<string, string>; onClose: () => void; onEdit: () => void;
}) {
  const name = `${guardian.first_name} ${guardian.last_name ?? ""}`.trim();
  const initials = (name.match(/\b\w/g) ?? []).slice(0, 2).join("").toUpperCase() || "?";
  const hasLogin = !!guardian.user_id;
  const dash = (v: unknown) => { const s = v == null ? "" : String(v); return s.trim() || "—"; };

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex" onClick={onClose}>
      <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] bg-slate-900/50 backdrop-blur-sm" />
      <div className="relative z-10 h-full w-full overflow-y-auto bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-4 border-b border-slate-100 p-6">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-brand-50 text-lg font-bold text-brand-600">{initials}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-bold text-ink-900">{name}</h2>
              <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700">{dash(guardian.relation)}</span>
            </div>
            <p className="mt-0.5 text-sm text-slate-500">{hasLogin ? "Parent portal: linked" : "Parent portal: no login"}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button onClick={onEdit} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-brand-200 bg-white px-3 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><Pencil className="h-3.5 w-3.5" /> Edit</button>
            <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-lg text-slate-400 transition hover:bg-slate-100 hover:text-ink-700">×</button>
          </div>
        </div>
        <div className="space-y-6 p-6">
          <div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Contact</p>
            <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              {([["Relation", dash(guardian.relation)], ["Phone", dash(guardian.phone)], ["Email", dash(guardian.email)], ["Portal login", hasLogin ? "Linked" : "No login"]] as [string, string][]).map(([label, value]) => (
                <div key={label}><p className="text-xs text-slate-400">{label}</p><p className="text-sm font-medium text-ink-800">{value}</p></div>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Linked students ({guardian.students.length})</p>
            {guardian.students.length === 0 ? (
              <p className="text-sm text-slate-400">No students linked.</p>
            ) : (
              <div className="space-y-2">
                {guardian.students.map((s) => (
                  <div key={s.student_id} className="flex items-center justify-between rounded-xl border border-slate-100 px-3.5 py-2.5">
                    <span className="text-sm font-medium text-ink-800">{s.student_name}{s.is_primary ? " · primary" : ""}</span>
                    <span className="text-xs text-slate-400">{s.section_id ? sectionLabel.get(s.section_id) ?? "—" : "—"}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Edit parent (guardian) ---------- */
function GuardianEditModal({ guardian, saving, onClose, onSave }: {
  guardian: GuardianRecord; saving: boolean; onClose: () => void; onSave: (body: Record<string, unknown>) => void;
}) {
  const [firstName, setFirstName] = useState(guardian.first_name ?? "");
  const [lastName, setLastName] = useState(guardian.last_name ?? "");
  const [relation, setRelation] = useState(guardian.relation ?? "Father");
  const [phone, setPhone] = useState(guardian.phone ?? "");
  const [email, setEmail] = useState(guardian.email ?? "");
  const [err, setErr] = useState("");
  const submit = () => {
    if (!firstName.trim()) { setErr("First name is required."); return; }
    onSave({ first_name: firstName.trim(), last_name: lastName.trim() || null, relation, phone: phone.trim() || null, email: email.trim() || null });
  };
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50 backdrop-blur-sm" onClick={onClose}>
      <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold text-ink-900">Edit Parent</h3>
        <p className="text-sm text-slate-500">Update this guardian&apos;s details.</p>
        <div className="mt-5 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div><label className={pLbl}>First name *</label><input className={pInp} value={firstName} onChange={(e) => setFirstName(e.target.value)} /></div>
            <div><label className={pLbl}>Last name</label><input className={pInp} value={lastName} onChange={(e) => setLastName(e.target.value)} /></div>
          </div>
          <div><label className={pLbl}>Relation</label>
            <select className={pInp} value={relation} onChange={(e) => setRelation(e.target.value)}>{RELATIONS.map((r) => <option key={r} value={r}>{r}</option>)}</select>
          </div>
          <div><label className={pLbl}>Phone</label><input className={pInp} value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          <div><label className={pLbl}>Email</label><input className={pInp} value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{err}</p>}
        </div>
        <div className="mt-5 flex justify-end gap-3">
          <button onClick={onClose} disabled={saving} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={submit} disabled={saving} className="rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{saving ? "Saving…" : "Save Changes"}</button>
        </div>
      </div>
    </div>
  );
}
