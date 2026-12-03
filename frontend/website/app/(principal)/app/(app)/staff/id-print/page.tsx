"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StaffRecord } from "@skolar/api";
import { ArrowLeft, Printer, Search, Loader2, AlertTriangle, Users } from "lucide-react";
import { IdCardView, PrintIdCardsModal, resolveIdTemplate, type IdCardData, type IdCardOptions } from "@skolar/ui";
import { Avatar, Card } from "@principal/components/ui";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { IdTypeSwitch } from "@principal/components/IdTypeSwitch";
import { cardDate, cardPhone } from "@principal/lib/id-cards";
import { useAuth } from "@principal/lib/auth";
import { idCardValidTill, schoolAddressOf, staffIdCardTemplate, STAFF_ID_TEMPLATE_KEY, type SchoolGeneral } from "@principal/lib/id-cards";
import { useDepartmentNames, useDesignationNames } from "@principal/lib/staff-masters";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

type Scope = "all" | "department" | "designation" | "particular";
type Orientation = "vertical" | "horizontal";

const SCOPES: { key: Scope; label: string }[] = [
  { key: "all", label: "All Employee" },
  { key: "department", label: "Department Wise" },
  { key: "designation", label: "Designation Wise" },
  { key: "particular", label: "Particular Employees" },
];

const ID_TYPES = ["Teacher", "Admin", "Accountant", "Librarian", "HR", "Support Staff"];

// 12 distinct card designs — a preview gradient/badge, plus the print `theme` + `hex`
// so the SELECTED template actually drives the generated ID card (not just the preview).
type Accent = { header: string; badge: string; hex: string; theme: string };
const TEMPLATE_ACCENTS: Accent[] = [
  { header: "from-emerald-500 to-teal-500", badge: "bg-emerald-100 text-emerald-700", hex: "#10b981", theme: "classic" },
  { header: "from-blue-500 to-brand-600", badge: "bg-blue-100 text-blue-700", hex: "#3b82f6", theme: "wave" },
  { header: "from-pink-500 to-rose-500", badge: "bg-pink-100 text-pink-700", hex: "#ec4899", theme: "band" },
  { header: "from-amber-500 to-orange-500", badge: "bg-amber-100 text-amber-700", hex: "#f59e0b", theme: "corner" },
  { header: "from-brand-500 to-purple-500", badge: "bg-brand-100 text-brand-700", hex: "#0054F8", theme: "curve" },
  { header: "from-slate-600 to-slate-800", badge: "bg-slate-100 text-slate-700", hex: "#475569", theme: "modern" },
  { header: "from-cyan-500 to-sky-500", badge: "bg-cyan-100 text-cyan-700", hex: "#06b6d4", theme: "wave" },
  { header: "from-fuchsia-500 to-pink-500", badge: "bg-fuchsia-100 text-fuchsia-700", hex: "#d946ef", theme: "band" },
  { header: "from-lime-500 to-green-500", badge: "bg-lime-100 text-lime-700", hex: "#84cc16", theme: "classic" },
  { header: "from-red-500 to-rose-600", badge: "bg-red-100 text-red-700", hex: "#ef4444", theme: "corner" },
  { header: "from-brand-600 to-blue-600", badge: "bg-brand-100 text-brand-800", hex: "#1A6CF8", theme: "minimal" },
  { header: "from-teal-500 to-cyan-600", badge: "bg-teal-100 text-teal-700", hex: "#14b8a6", theme: "curve" },
];

function RadioDot({ on }: { on: boolean }) {
  return (
    <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${on ? "border-emerald-500" : "border-slate-300"}`}>
      {on && <span className="h-2 w-2 rounded-full bg-emerald-500" />}
    </span>
  );
}

// A pure HTML/CSS mini preview of an ID card, honouring orientation + remove-logo.
function TemplatePreview({ accent, idType, orientation, removeLogo, schoolName }: {
  accent: Accent;
  idType: string;
  orientation: Orientation;
  removeLogo: boolean;
  schoolName: string;
}) {
  const horizontal = orientation === "horizontal";
  return (
    <div className={`overflow-hidden rounded-lg border border-slate-200 bg-white ${horizontal ? "aspect-[8/5]" : "aspect-[3/4]"}`}>
      <div className={`flex items-center justify-between bg-gradient-to-r ${accent.header} px-2 py-1`}>
        <span className="truncate text-[7px] font-semibold text-white">{schoolName}</span>
        {!removeLogo && (
          <span className="grid h-3 w-3 shrink-0 place-items-center rounded-full bg-white/30">
            <span className="h-1.5 w-1.5 rounded-full bg-white" />
          </span>
        )}
      </div>
      {horizontal ? (
        <div className="flex gap-2 p-2">
          <div className="h-10 w-8 shrink-0 rounded bg-slate-100 ring-1 ring-slate-200" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <span className={`inline-block rounded-full px-1.5 py-0.5 text-[6px] font-semibold ${accent.badge}`}>{idType}</span>
            <p className="truncate text-[8px] font-bold text-ink-800">Employee name</p>
            <p className="truncate text-[6px] text-slate-500">Designation</p>
            <p className="font-mono text-[6px] text-slate-400">Employee ID</p>
            <p className="truncate text-[5px] text-slate-400">Address</p>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-1 p-2 text-center">
          <div className="mt-0.5 h-10 w-10 rounded bg-slate-100 ring-1 ring-slate-200" />
          <span className={`inline-block rounded-full px-1.5 py-0.5 text-[6px] font-semibold ${accent.badge}`}>{idType}</span>
          <p className="truncate text-[8px] font-bold text-ink-800">Employee name</p>
          <p className="text-[6px] text-slate-500">Designation</p>
          <p className="font-mono text-[6px] text-slate-400">Employee ID</p>
          <p className="truncate text-[5px] text-slate-400">Address</p>
        </div>
      )}
    </div>
  );
}

export default function EmployeeIdPrintPage() {
  const { activeSchool } = useAuth();

  // Scope selection.
  const [scope, setScope] = useState<Scope>("all");
  const [department, setDepartment] = useState<string>("");
  const [designation, setDesignation] = useState<string>("");
  const [empQuery, setEmpQuery] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());

  // Template selection — drives the generated card's theme + colour (see idTemplate).
  const [orientation, setOrientation] = useState<Orientation>("vertical");
  const [removeLogo, setRemoveLogo] = useState(false);
  const [idType, setIdType] = useState<string>(ID_TYPES[0] ?? "Teacher");
  // Orientation and Remove Logo drive the tiles and the printed cards alike
  // (sheet round 9, BUG-03: they changed nothing that printed).
  const cardOptions: IdCardOptions = useMemo(() => ({ orientation, hideLogo: removeLogo }), [orientation, removeLogo]);
  const horizontal = orientation === "horizontal";
  const [template, setTemplate] = useState(0);

  const [printOpen, setPrintOpen] = useState(false);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["staff"],
    queryFn: () => api.staff(),
  });
  const templateQ = useQuery({ queryKey: ["setting", STAFF_ID_TEMPLATE_KEY], queryFn: staffIdCardTemplate });
  // The school's own details, and the session the card belongs to — see
  // lib/id-cards for what used to be written into this page instead.
  const generalQ = useQuery({ queryKey: ["setting", "general"], queryFn: () => api.getSetting<SchoolGeneral>("general") });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });

  // The generated ID card uses the SELECTED template's design (theme + colour),
  // keeping the field selection from the saved Setup template.
  const savedFields = (templateQ.data?.value as { fields?: { key: string; on: boolean }[] } | undefined)?.fields;
  const idTemplate = useMemo(() => {
    const a = TEMPLATE_ACCENTS[template] ?? TEMPLATE_ACCENTS[0]!;
    return resolveIdTemplate({ theme: a.theme, accent: "custom", customHex: a.hex, fields: savedFields });
  }, [template, savedFields]);
  // Persist the chosen template as the school's ID-card template so EVERY ID-card
  // generator (this page + the staff roster's Print ID) fetches the same selected design.
  const qc = useQueryClient();
  const saveTplMut = useMutation({
    mutationFn: (i: number) => {
      const a = TEMPLATE_ACCENTS[i] ?? TEMPLATE_ACCENTS[0]!;
      return api.putSetting(STAFF_ID_TEMPLATE_KEY, { theme: a.theme, accent: "custom", customHex: a.hex, ...(savedFields ? { fields: savedFields } : {}) });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setting", STAFF_ID_TEMPLATE_KEY] }),
  });
  const schoolName = activeSchool?.school_name ?? "Your School";
  const schoolAddress = schoolAddressOf(generalQ.data?.value);
  const sessionValidTill = idCardValidTill(yearsQ.data?.items);
  // A sample staff card so each template tile previews the real, printable design.
  const previewData: IdCardData = {
    // Placeholder labels, not an invented employee.
    role: "staff", brand: "Skolar AI", schoolName, tagline: "",
    name: "Staff name", photoUrl: null,
    values: { classDesig: "Designation", idNo: "Employee number", blood: "Blood group", address: schoolAddress, phone: "Phone", validTill: sessionValidTill },
    schoolAddress,
    emergency: { name: "—", relation: "—", phone: "—" }, email: "", website: "", validTill: sessionValidTill, backRows: [],
  };
  const website = (generalQ.data?.value?.website ?? "").trim();
  function staffCardData(s: StaffRecord): IdCardData {
    const p = (s.profile ?? {}) as Record<string, unknown>;
    const validTill = (p.validTill as string) || sessionValidTill;
    const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
    return {
      role: "staff",
      brand: "Skolar Bot",
      schoolName,
      // No invented motto on a real card; a school without one prints none.
      tagline: "",
      name,
      photoUrl: (p.photoUrl as string) || null,
      values: {
        // The designation, not the portal role ("Teacher" for everyone), and a
        // phone only when it is one (Principal BUG-134).
        classDesig: s.designation || (p.role as string) || "—",
        idNo: s.employee_no,
        blood: (p.bloodGroup as string) || "—",
        address: (p.address as string) || "—",
        phone: cardPhone(s.phone),
        validTill,
      },
      schoolAddress,
      // Only what the school recorded. This printed the employee's OWN number
      // under "Emergency (Family)" — the one number that is no use in an
      // emergency — so the card claimed a contact where there was none.
      emergency: {
        name: `${p.emergencyName ?? p.emergencyContactName ?? ""}`.trim() || "—",
        relation: `${p.emergencyRelation ?? ""}`.trim() || "—",
        phone: cardPhone(p.emergencyContact ?? p.emergencyPhone),
      },
      email: s.email || "",
      website,
      validTill,
      backRows: [
        { label: "Join Date", value: cardDate(p.joiningDate) },
        // A department, not a stray number in its box.
        { label: "Department", value: (typeof p.department === "string" && p.department.trim() && !/^\+?[\d\s-]{6,}$/.test(p.department) ? p.department : "—") },
        { label: "Employee ID", value: s.employee_no },
      ],
    };
  }

  const items = data?.items ?? [];

  // Filter choices: the school's masters plus whatever values the roster
  // actually carries, so a filter can never point at an empty set by design.
  const masterDepts = useDepartmentNames();
  const masterDesigs = useDesignationNames();
  const DEPARTMENTS = useMemo(() => Array.from(new Set([...masterDepts, ...items.map((s) => String(((s.profile ?? {}) as Record<string, unknown>).department ?? "")).filter(Boolean)])), [masterDepts, items]);
  const DESIGNATIONS = useMemo(() => Array.from(new Set([...masterDesigs, ...items.map((s) => s.designation).filter(Boolean)])), [masterDesigs, items]);
  const deptSel = department || DEPARTMENTS[0] || "";
  const desigSel = designation || DESIGNATIONS[0] || "";

  // Employees shown in the "Particular" picker (name / designation / code / email search).
  const filteredEmployees = useMemo(() => {
    const q = empQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((s) => {
      const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
      return [name, s.designation, s.employee_no, s.email ?? ""].some((v) => v.toLowerCase().includes(q));
    });
  }, [items, empQuery]);
  const allShownChecked = filteredEmployees.length > 0 && filteredEmployees.every((s) => checked.has(s.id));
  const toggle = (id: string, on: boolean) =>
    setChecked((prev) => { const next = new Set(prev); on ? next.add(id) : next.delete(id); return next; });

  // The staff the chosen scope resolves to — the set we actually print.
  const targetStaff = useMemo(() => {
    if (scope === "all") return items;
    if (scope === "department") return items.filter((s) => ((s.profile ?? {}) as Record<string, unknown>).department === deptSel);
    if (scope === "designation") return items.filter((s) => s.designation === desigSel);
    return items.filter((s) => checked.has(s.id));
  }, [items, scope, deptSel, desigSel, checked]);

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Print ID Cards"}</PageTitle>
      <IdTypeSwitch current="staff" />

      {/* 1. Select Employee */}
      <Card className="space-y-4">
        <div className="flex items-center gap-3">
          <Link href="/staff" aria-label="Back to employees" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-ink-800"><ArrowLeft className="h-4 w-4" /></Link>
          <h2 className="text-sm font-bold text-brand-700">Select Employee</h2>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          {SCOPES.map((s) => (
            <button key={s.key} type="button" data-feedback="off" onClick={() => setScope(s.key)} className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <RadioDot on={scope === s.key} /> {s.label}
            </button>
          ))}
        </div>

        {/* Always-available employee search — start typing to jump into "Particular". */}
        <div className="relative border-t border-slate-100 pt-4">
          <Search className="pointer-events-none absolute left-3.5 top-[2.9rem] h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={empQuery}
            onChange={(e) => { setEmpQuery(e.target.value); if (e.target.value.trim() && scope !== "particular") setScope("particular"); }}
            placeholder="Search an employee by name or employee ID…"
            className={`${inp} pl-10`}
          />
        </div>

        {scope === "department" && (
          <div className="max-w-xs border-t border-slate-100 pt-4">
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Department</label>
            <select value={deptSel} onChange={(e) => setDepartment(e.target.value)} aria-label="Department" className={inp}>
              {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        )}

        {scope === "designation" && (
          <div className="max-w-xs border-t border-slate-100 pt-4">
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Designation</label>
            <select value={desigSel} onChange={(e) => setDesignation(e.target.value)} aria-label="Designation" className={inp}>
              {DESIGNATIONS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        )}

        {scope === "particular" && (
          <div className="pt-1">
            {isError ? (
              <div className="flex flex-col items-center gap-3 py-12 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-500"><AlertTriangle className="h-6 w-6" /></span>
                <p className="font-semibold text-ink-800">Couldn’t load employees</p>
                <p className="max-w-sm text-sm text-slate-500">{errMsg(error)}</p>
                <button onClick={() => refetch()} className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">Retry</button>
              </div>
            ) : isLoading ? (
              <div className="flex items-center justify-center gap-3 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading employees…</div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-12 text-center">
                <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Users className="h-6 w-6" /></span>
                <p className="font-semibold text-ink-800">No employees yet</p>
                <p className="max-w-sm text-sm text-slate-500">Add staff members first, then come back to print their ID cards.</p>
              </div>
            ) : (
              <>
                <div className="mt-4 flex items-center justify-between border-b border-slate-100 pb-3">
                  <label className="flex items-center gap-2.5 text-sm font-medium text-ink-700">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200"
                      checked={allShownChecked}
                      onChange={(e) => setChecked((prev) => { const next = new Set(prev); filteredEmployees.forEach((s) => (e.target.checked ? next.add(s.id) : next.delete(s.id))); return next; })}
                    />
                    Select all ({filteredEmployees.length})
                  </label>
                  <span className="text-sm text-slate-400">{checked.size} selected</span>
                </div>
                <ul className="max-h-72 divide-y divide-slate-50 overflow-y-auto">
                  {filteredEmployees.map((s) => {
                    const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
                    const on = checked.has(s.id);
                    return (
                      <li key={s.id}>
                        <label className="flex cursor-pointer items-center gap-3 py-3 pr-1 transition hover:bg-slate-50/60">
                          <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200" checked={on} onChange={(e) => toggle(s.id, e.target.checked)} />
                          <Avatar name={name} seed={s.email ?? undefined} className="h-9 w-9" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-ink-800">{name}</p>
                            <p className="truncate text-xs text-slate-400">{s.designation}</p>
                          </div>
                          <span className="shrink-0 font-mono text-xs text-slate-500">{s.employee_no}</span>
                        </label>
                      </li>
                    );
                  })}
                  {filteredEmployees.length === 0 && <li className="py-8 text-center text-sm text-slate-400">No employees match your search.</li>}
                </ul>
              </>
            )}
          </div>
        )}
      </Card>

      {/* 2. Template Type */}
      <Card className="space-y-5">
        <h2 className="text-sm font-bold text-brand-700">Template Type</h2>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-6">
              {(["vertical", "horizontal"] as Orientation[]).map((o) => (
                <button key={o} type="button" data-feedback="off" onClick={() => setOrientation(o)} className="flex items-center gap-2 text-sm font-medium capitalize text-slate-700">
                  <RadioDot on={orientation === o} /> {o}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2.5 text-sm font-medium text-ink-700">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200" checked={removeLogo} onChange={(e) => setRemoveLogo(e.target.checked)} />
              Remove Logo
            </label>
          </div>
          <div className="w-full sm:w-56">
            <label className="mb-1.5 block text-xs font-medium text-slate-500">ID Type</label>
            <select value={idType} onChange={(e) => setIdType(e.target.value)} className={inp}>
              {ID_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        </div>

        {/* Each tile at least as wide as its 165px card: six fixed columns made
            tiles narrower than the card, which spilled into its neighbours
            (Principal BUG-023). As many as fit, then the row wraps. */}
        <div data-testid="id-template-grid" className="grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-3">
          {TEMPLATE_ACCENTS.map((accent, i) => {
            const on = template === i;
            return (
              <button
                key={i}
                type="button"
                data-feedback="off"
                onClick={() => { setTemplate(i); saveTplMut.mutate(i); }}
                className={`rounded-xl border p-2 text-left transition ${on ? "border-brand-300 ring-2 ring-brand-500" : "border-slate-200 hover:border-slate-300"}`}
              >
                <div className="mb-2 flex items-center gap-1.5">
                  <RadioDot on={on} />
                  <span className="text-xs font-medium text-ink-700">Template {i + 1}</span>
                </div>
                {/* Real, printable card preview (scaled to fit the tile). */}
                <div className="mx-auto max-w-full overflow-hidden" style={horizontal ? { width: 168, height: 107 } : { width: 165, height: 261 }}>
                  <div style={{ transform: `scale(${horizontal ? 0.4 : 0.62})`, transformOrigin: "top left" }}>
                    <IdCardView
                      template={resolveIdTemplate({ theme: accent.theme, accent: "custom", customHex: accent.hex, fields: savedFields })}
                      data={previewData}
                      side="front"
                      options={cardOptions}
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {/* 3. Generate */}
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {targetStaff.length > 0
            ? `${targetStaff.length} employee${targetStaff.length === 1 ? "" : "s"} ready to print.`
            : "Select at least one employee to generate ID cards."}
        </p>
        <button
          onClick={() => setPrintOpen(true)}
          disabled={targetStaff.length === 0}
          title={targetStaff.length === 0 ? "Select employees to print" : ""}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
        >
          <Printer className="h-4 w-4" /> Generate ID Cards{targetStaff.length > 0 ? ` (${targetStaff.length})` : ""}
        </button>
      </Card>

      {printOpen && (
        <PrintIdCardsModal
          template={idTemplate}
          cards={targetStaff.map(staffCardData)}
          onClose={() => setPrintOpen(false)}
          hasTemplate={!!templateQ.data?.value && Object.keys(templateQ.data.value).length > 0}
          options={cardOptions}
        />
      )}
    </div>
  );
}
