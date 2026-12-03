"use client";

import {
  AlertTriangle,
  BadgeCheck,
  ChevronDown,
  Download,
  Eye,
  FilePlus2,
  FileText,
  Info,
  Layers,
  Loader2,
  Plus,
  Printer,
  Search,
  Share2,
  Undo2,
} from "lucide-react";
import Link from "@principal/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiFetch, fetchAllPages, type Certificate, type CertStatus, type CertType, type Page, type StudentRecord } from "@skolar/api";
import { FilterBar, FilterSearch, FilterSelect, Pager } from "@skolar/ui";
import { distinctOptions, useClampedOffset } from "@principal/lib/ops-filters";
import { Card, StatCard, StatsBar } from "@principal/components/ui";
import { ConfirmModal, ModalShell, Toast, useToast, downloadCsv } from "@principal/components/actions";
import { useAuth } from "@principal/lib/auth";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { compareClasses } from "@principal/lib/class-order";
import { DOCUMENT_SANDBOX, inertDocumentHtml, printDocument } from "@/lib/safe-document";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const TYPE_LABEL: Record<CertType, string> = {
  bonafide: "Bonafide Certificate",
  transfer: "Transfer Certificate (TC)",
  character: "Character Certificate",
  study: "Study Certificate",
  fee: "No Dues Certificate",
  conduct: "Conduct Certificate",
  migration: "Migration Certificate",
  provisional: "Provisional Certificate",
  attendance: "Attendance Certificate",
  experience: "Experience Certificate",
  salary: "Salary Certificate",
  insurance: "Insurance Certificate",
};
const TYPE_TO_ENUM: Record<string, CertType> = Object.fromEntries(
  (Object.keys(TYPE_LABEL) as CertType[]).map((k) => [TYPE_LABEL[k], k]),
);
const TYPE_COLOR: Record<CertType, string> = {
  bonafide: "#0054F8",
  character: "#10b981",
  transfer: "#3b82f6",
  study: "#f59e0b",
  fee: "#ec4899",
  conduct: "#14b8a6",
  migration: "#1A6CF8",
  provisional: "#f97316",
  attendance: "#0ea5e9",
  experience: "#a855f7",
  salary: "#22c55e",
  insurance: "#ef4444",
};
const TYPE_TEXT: Record<CertType, string> = {
  bonafide: "text-brand-600",
  character: "text-emerald-600",
  transfer: "text-blue-600",
  study: "text-amber-600",
  fee: "text-pink-600",
  conduct: "text-teal-600",
  migration: "text-brand-700",
  provisional: "text-orange-600",
  attendance: "text-sky-600",
  experience: "text-purple-600",
  salary: "text-green-600",
  insurance: "text-red-600",
};

const STATUS_LABEL: Record<CertStatus, string> = {
  draft: "Draft", pending: "Pending", issued: "Issued", verified: "Verified", rejected: "Rejected", revoked: "Revoked",
};
const statusStyles: Record<CertStatus, string> = {
  issued: "bg-emerald-100 text-emerald-700",
  pending: "bg-amber-100 text-amber-700",
  draft: "bg-blue-100 text-blue-700",
  verified: "bg-green-100 text-green-700",
  rejected: "bg-red-100 text-red-600",
  revoked: "bg-slate-200 text-slate-600",
};

/** Where the printed "Verify at …" line and the QR code should land.
 *
 *  The verify page is this portal's own, so it lives under the portal's path:
 *  /app/verify/<token>, not /verify/<token> at the origin's root. And the base
 *  has to go with the *issue*, not only with the print — the document is
 *  rendered the moment a certificate is issued and kept byte-for-byte after
 *  that, so a base that arrives later cannot put a line on it (CERT-048). */
function verifyBaseUrl(): string {
  return `${window.location.origin}/app/verify`;
}

/** Issued from their own forms (Certificate > School Leaving / Migration), which
 *  ask for the leaving details the API requires. */
const LEAVING_FORM_ONLY = new Set<CertType>(["transfer", "migration"]);

/** The document type each certificate kind is rendered from — the same mapping the
 *  backend uses (`doc_type_for` in erp-service). A school edits these in
 *  Settings → Document Templates; the four kinds with no template of their own
 *  print from the generic custom certificate. */
const DOC_TYPE: Record<CertType, string> = {
  bonafide: "bonafide",
  transfer: "transfer",
  character: "character",
  study: "study",
  fee: "fee_certificate",
  conduct: "conduct",
  migration: "migration",
  attendance: "attendance",
  provisional: "custom_certificate",
  experience: "custom_certificate",
  salary: "custom_certificate",
  insurance: "custom_certificate",
};
const CERT_DOC_TYPES = [...new Set(Object.values(DOC_TYPE))];

/** Today on this computer's calendar, as YYYY-MM-DD. */
const todayIso = () => new Date().toLocaleDateString("en-CA");

function fmtDate(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
const studentName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

export default function CertificatesPage() {
  const qc = useQueryClient();
  const { activeSchool } = useAuth();
  const schoolName = activeSchool?.school_name ?? "School";
  const [toast, notify] = useToast();
  const [modal, setModal] = useState<null | "generate">(null);
  const [preview, setPreview] = useState<Certificate | null>(null);
  const [confirmReject, setConfirmReject] = useState<Certificate | null>(null);
  const [revoking, setRevoking] = useState<Certificate | null>(null);
  const [presetType, setPresetType] = useState<CertType>("bonafide");
  const [qa, setQa] = useState<null | "verify">(null);
  const [typeFilter, setTypeFilter] = useState("");
  // Class -> Section, read from the certificate's own "Class X - A" label.
  const [classFilter, setClassFilterRaw] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const setClassFilter = (v: string) => { setClassFilterRaw(v); setSectionFilter(""); };
  const [statusFilter, setStatusFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [query, setQuery] = useState("");

  // The school's own certificate layouts (§22–26). This card used to list
  // templates kept in a school setting that nothing printed from; these are the
  // templates a certificate is actually rendered with.
  const templatesQ = useQuery({
    queryKey: ["document-templates", "certificates"],
    queryFn: () => api.documentTemplates(),
  });
  const templates = useMemo(
    () => (templatesQ.data ?? []).filter((t) => CERT_DOC_TYPES.includes(t.doc_type)),
    [templatesQ.data],
  );
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = yearsQ.data?.items ?? [];
  // Every page: the list read only the first hundred, so older certificates
  // could not be found or filtered.
  const listQ = useQuery({
    queryKey: ["certificates", "all"],
    queryFn: () => fetchAllPages<Certificate>((l, o) => apiFetch<Page<Certificate>>(`/api/erp/certificates?limit=${l}&offset=${o}`)),
  });
  const summaryQ = useQuery({ queryKey: ["certificates-summary"], queryFn: () => api.certificatesSummary() });
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  const rows = useMemo(() => listQ.data?.items ?? [], [listQ.data]);
  const summary = summaryQ.data;

  // section_id → "Class 10 - A" (class name + section)
  const sectionLabel = useMemo(() => {
    const classById = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name]));
    const m = new Map<string, string>();
    (sectionsQ.data?.items ?? []).forEach((sec) => {
      const cls = classById.get(sec.class_id) ?? "Class";
      m.set(sec.id, `${cls} - ${sec.name}`);
    });
    return m;
  }, [classesQ.data, sectionsQ.data]);

  const studentByLabel = useMemo(() => {
    const m = new Map<string, StudentRecord>();
    (studentsQ.data?.items ?? []).forEach((s) => m.set(`${studentName(s)} — ${s.admission_no}`, s));
    return m;
  }, [studentsQ.data]);
  const studentOptions = useMemo(() => [...studentByLabel.keys()], [studentByLabel]);

  /** "Class 10 - A" -> ["Class 10", "A"]; a label with no section is all class. */
  const splitClassSection = (label: string | null | undefined): [string, string] => {
    const s = (label ?? "").trim();
    const at = s.lastIndexOf(" - ");
    return at > 0 ? [s.slice(0, at).trim(), s.slice(at + 3).trim()] : [s, ""];
  };
  // Each class name's place in teaching order (Nursery, LKG, UKG, Class 1 … 12).
  // `level` is 0 unless somebody typed it, which left the pre-primary years
  // after Class 12 (Teacher BUG-005).
  const classLevel = useMemo(() => {
    const m = new Map<string, number>();
    [...(classesQ.data?.items ?? [])].sort(compareClasses).forEach((c, i) => { if (!m.has(c.name)) m.set(c.name, i); });
    return m;
  }, [classesQ.data]);

  // The session filter bounds a certificate by the session it was issued (or
  // requested) in. `skip` leaves out the class/section test, so the Class
  // choices are the classes among the certificates the other filters keep.
  const passes = (r: Certificate, skipPlace = false) => {
    const q = query.trim().toLowerCase();
    const year = years.find((y) => y.id === yearFilter);
    if (typeFilter && r.cert_type !== typeFilter) return false;
    if (statusFilter && r.status !== statusFilter) return false;
    if (!skipPlace && classFilter) {
      const [c, s] = splitClassSection(r.class_section);
      if (c !== classFilter || (sectionFilter && s !== sectionFilter)) return false;
    }
    if (year?.start_date && year?.end_date) {
      const on = r.issued_date ?? r.request_date;
      if (!(on >= year.start_date && on <= year.end_date)) return false;
    }
    if (q && ![r.student_name, r.adm_no, r.certificate_no].some((v) => (v ?? "").toLowerCase().includes(q))) return false;
    return true;
  };
  const filtered = rows.filter((r) => passes(r));
  const placeRows = rows.filter((r) => passes(r, true));
  const classOptions = distinctOptions(placeRows, (r) => splitClassSection(r.class_section)[0], {
    keep: classFilter,
    order: (a, b) => (classLevel.get(a) ?? 999) - (classLevel.get(b) ?? 999) || a.localeCompare(b, undefined, { numeric: true }),
  });
  const sectionOptions = distinctOptions(
    placeRows.filter((r) => splitClassSection(r.class_section)[0] === classFilter),
    (r) => splitClassSection(r.class_section)[1],
    { keep: sectionFilter },
  );
  const activeFilters = [typeFilter, classFilter, sectionFilter, statusFilter, yearFilter, query].filter(Boolean).length;
  const clearFilters = () => { setTypeFilter(""); setClassFilter(""); setStatusFilter(""); setYearFilter(""); setQuery(""); notify("Filters cleared"); };
  const PER = 25;
  const filterKey = [typeFilter, classFilter, sectionFilter, statusFilter, yearFilter, query].join("|");
  const [offset, setOffset] = useClampedOffset(filtered.length, PER, filterKey);
  const pageRows = filtered.slice(offset, offset + PER);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["certificates"] });
    qc.invalidateQueries({ queryKey: ["certificates-summary"] });
  };
  const createMut = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.createCertificate(body as { student_name: string; cert_type: string }),
    // Open the generated certificate straight away so it can be printed or shared.
    onSuccess: (created) => { invalidate(); setModal(null); notify("Certificate generated ✓"); if (created) setPreview(created as Certificate); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn’t generate certificate"),
  });

  // Export confirmation + real Bulk Issue (issue one certificate type for every
  // student in a chosen class, in one go).
  const [exportConfirm, setExportConfirm] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  // A certificate's status moves here: a request is approved (which issues its
  // document) or rejected, and an issued one is marked verified.
  const statusMut = useMutation({
    mutationFn: ({ cert, status }: { cert: Certificate; status: "issued" | "verified" | "rejected"; done: string }) =>
      api.updateCertificate(cert.id, {
        status,
        ...(status === "issued" ? { approved_by: "Principal", verify_base_url: verifyBaseUrl() } : {}),
      }),
    onSuccess: (_row, { done }) => { invalidate(); setConfirmReject(null); notify(done); },
    onError: (e) => { setConfirmReject(null); notify(e instanceof Error ? e.message : "Couldn’t update the certificate"); },
  });

  // Withdraw an issued certificate (Parent BUG-110): it leaves the student's
  // and parent's lists, and its QR code answers "revoked".
  const revokeMut = useMutation({
    mutationFn: ({ cert, reason }: { cert: Certificate; reason: string }) => api.revokeCertificate(cert.id, reason),
    onSuccess: () => { invalidate(); setRevoking(null); notify("Certificate revoked"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn’t revoke the certificate"),
  });

  const bulkMut = useMutation({
    mutationFn: async ({ students, type, issuedDate }: { students: StudentRecord[]; type: CertType; issuedDate: string }) => {
      let ok = 0;
      for (const s of students) {
        await api.createCertificate({
          student_id: s.id, student_name: studentName(s), adm_no: s.admission_no ?? undefined,
          class_section: s.section_id ? sectionLabel.get(s.section_id) : undefined,
          cert_type: type, status: "issued", verify_base_url: verifyBaseUrl(), issued_date: issuedDate,
        });
        ok++;
      }
      return ok;
    },
    onSuccess: (n) => { invalidate(); setBulkOpen(false); notify(`${n} certificate${n === 1 ? "" : "s"} issued ✓`); },
    onError: (e) => notify(e instanceof Error ? e.message : "Bulk issue failed"),
  });

  const stats = [
    { label: "Certificates Issued", value: summary?.issued ?? 0, sub: "Issued & verified", subTone: "text-emerald-600" },
    { label: "Pending Requests", value: summary?.pending ?? 0, sub: "Needs approval", subTone: "text-orange-500" },
    { label: "Transfer Certificates", value: summary?.transfer ?? 0, sub: "TCs issued", subTone: "text-emerald-600" },
    { label: "Verification Requests", value: summary?.verification ?? 0, sub: "Verified", subTone: "text-blue-600" },
  ];

  const summaryRows = [
    { label: "Issued", value: summary?.issued ?? 0, dot: "bg-emerald-500" },
    { label: "Pending", value: summary?.pending ?? 0, dot: "bg-amber-500" },
    { label: "Verified", value: summary?.verified ?? 0, dot: "bg-blue-500" },
    { label: "Rejected", value: summary?.rejected ?? 0, dot: "bg-red-500" },
  ];

  const donutTotal = (summary?.types ?? []).reduce((a, t) => a + t.value, 0);

  function exportCertificates() {
    downloadCsv(
      "certificates",
      ["Student Name", "Adm No", "Class", "Certificate Type", "Request Date", "Issued Date", "Status", "Approved By"],
      filtered.map((r) => [r.student_name, r.adm_no ?? "", r.class_section ?? "", TYPE_LABEL[r.cert_type], fmtDate(r.request_date), fmtDate(r.issued_date), STATUS_LABEL[r.status], r.approved_by ?? ""]),
    );
    notify("Certificates exported");
  }

  function generate(v: Record<string, string>) {
    const student = v.student ? studentByLabel.get(v.student) : undefined;
    createMut.mutate({
      student_id: student?.id,
      student_name: student ? studentName(student) : (v.student ?? "").split(" — ")[0],
      adm_no: student?.admission_no ?? null,
      class_section: student?.section_id ? sectionLabel.get(student.section_id) ?? null : null,
      cert_type: TYPE_TO_ENUM[v.type ?? ""] ?? presetType,
      status: "issued",
      verify_base_url: verifyBaseUrl(),
      // Chosen in the wizard, and required by the API (Principal BUG-125).
      issued_date: v.issued_date,
    });
  }

  function openGenerate(type: CertType) {
    setPresetType(type);
    setModal("generate");
  }

  const alerts = [
    { label: `${summary?.pending ?? 0} requests pending approval`, icon: AlertTriangle, tone: "text-amber-500" },
    { label: `${summary?.rejected ?? 0} certificates rejected`, icon: AlertTriangle, tone: "text-red-500" },
    { label: `${summary?.verification ?? 0} verification requests resolved`, icon: Info, tone: "text-blue-500" },
  ];

  let acc = 0;

  return (
    <>
      {/* Header + actions */}
      <PageTitle>{"Certificates"}</PageTitle>
      {/* The heading itself sits in the top bar (PageTitle), so without this the
          page opened straight onto the KPI tiles and never said what it is for. */}
      <p className="mb-6 text-sm text-slate-500">Generate, issue, approve, and verify student certificates on school letterhead.</p>
      {/* KPI cards, with the page's actions beside them */}
      <StatsBar
        actions={
          <>
            <button data-feedback="off" onClick={() => openGenerate("bonafide")} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Generate Certificate</button>
            {/* A TC needs the leaving date, reason and pass status, which only the School Leaving form asks for (Parent BUG-112). */}
            <Link data-feedback="off" href="/certificate/school-leaving" className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><FilePlus2 className="h-4 w-4" /> Issue TC</Link>
            <Link data-feedback="off" href="/setup/document-templates" className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><Layers className="h-4 w-4" /> Edit Templates</Link>
            <button data-feedback="off" onClick={() => setBulkOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><FileText className="h-4 w-4" /> Bulk Issue</button>
            <button data-feedback="off" onClick={() => setQa("verify")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><BadgeCheck className="h-4 w-4" /> Verify Certificate</button>
            <button data-feedback="off" onClick={() => setExportConfirm(true)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Download className="h-4 w-4" /> Export</button>
          </>
        }
      >
        {stats.map((s) => (
          <StatCard key={s.label} label={s.label} value={summaryQ.isLoading ? "…" : s.value} hint={<span className={s.subTone}>{s.sub}</span>} />
        ))}
      </StatsBar>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        {/* Left */}
        <div className="min-w-0 space-y-6">
          {/* Filter bar */}
          <Card>
            <FilterBar active={activeFilters} onClear={clearFilters}>
              <FilterSearch value={query} onChange={setQuery} placeholder="Student, admission no or certificate ID" />
              <FilterSelect label="Session" value={yearFilter} onChange={setYearFilter} allLabel="All sessions" options={years.map((y) => ({ value: y.id, label: y.is_current ? `${y.name} (current)` : y.name }))} />
              <FilterSelect label="Certificate type" value={typeFilter} onChange={setTypeFilter} allLabel="All types" options={(Object.keys(TYPE_LABEL) as CertType[]).map((t) => ({ value: t, label: TYPE_LABEL[t] }))} />
              <FilterSelect label="Status" value={statusFilter} onChange={setStatusFilter} allLabel="All statuses" options={(Object.keys(STATUS_LABEL) as CertStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
              <FilterSelect label="Class" value={classFilter} onChange={setClassFilter} allLabel="All classes" options={classOptions} loading={listQ.isLoading} />
              <FilterSelect label="Section" value={sectionFilter} onChange={setSectionFilter} allLabel="All sections" options={sectionOptions} dependsOn={{ label: "Class", value: classFilter }} />
            </FilterBar>
          </Card>

          {/* Table */}
          <Card>
            <h2 className="mb-4 text-lg font-bold text-ink-900">Certificate Issuance &amp; Approval Overview</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="py-3 pr-3 font-medium">Student Name</th>
                    <th className="py-3 pr-3 font-medium">Adm No</th>
                    <th className="py-3 pr-3 font-medium">Class</th>
                    <th className="py-3 pr-3 font-medium">Certificate Type</th>
                    <th className="py-3 pr-3 font-medium">Request Date</th>
                    <th className="py-3 pr-3 font-medium">Issued Date</th>
                    <th className="py-3 pr-3 font-medium">Status</th>
                    <th className="py-3 pr-3 font-medium">Approved By</th>
                    <th className="py-3 pr-1 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {listQ.isLoading ? (
                    <tr><td colSpan={9} className="py-12 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                  ) : filtered.length === 0 ? (
                    <tr><td colSpan={9} className="py-12 text-center text-sm text-slate-400">
                      {rows.length === 0 ? "No certificates yet — generate one to get started." : "No certificates match your filters."}
                    </td></tr>
                  ) : pageRows.map((r: Certificate) => (
                    <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="py-3.5 pr-3 font-medium text-ink-800">{r.student_name}</td>
                      <td className="py-3.5 pr-3 font-mono text-xs text-slate-500">{r.adm_no ?? "—"}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{r.class_section ?? "—"}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{TYPE_LABEL[r.cert_type]}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{fmtDate(r.request_date)}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{fmtDate(r.issued_date)}</td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[r.status]}`}>{STATUS_LABEL[r.status]}</span></td>
                      <td className="py-3.5 pr-3 text-ink-700">{r.approved_by ?? "—"}</td>
                      <td className="py-3.5 pr-1 text-right">
                        {r.status === "pending" && (
                          <>
                            <button disabled={statusMut.isPending} onClick={() => statusMut.mutate({ cert: r, status: "issued", done: "Certificate approved and issued" })} className="mr-1.5 inline-flex h-8 items-center rounded-lg border border-emerald-200 px-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-60">Approve</button>
                            <button disabled={statusMut.isPending} onClick={() => setConfirmReject(r)} className="mr-1.5 inline-flex h-8 items-center rounded-lg border border-rose-200 px-2.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60">Reject</button>
                          </>
                        )}
                        {r.status === "issued" && (
                          <button disabled={statusMut.isPending} onClick={() => statusMut.mutate({ cert: r, status: "verified", done: "Certificate marked verified" })} className="mr-1.5 inline-flex h-8 items-center rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-60">Mark verified</button>
                        )}
                        {(r.status === "issued" || r.status === "verified") && (
                          <button disabled={revokeMut.isPending} onClick={() => setRevoking(r)} className="mr-1.5 inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 px-2.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60"><Undo2 className="h-3.5 w-3.5" /> Revoke</button>
                        )}
                        <button onClick={() => setPreview(r)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700"><Eye className="h-3.5 w-3.5" /> View</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <p className="text-sm text-slate-500">Showing {filtered.length} of {listQ.data?.meta.total ?? rows.length} certificates</p>
            </div>
            <Pager offset={offset} limit={PER} total={filtered.length} onOffset={setOffset} />
          </Card>
        </div>

        {/* Right sidebar */}
        <div className="space-y-6">
          {/* No Quick Actions card: Issue TC and Verify Certificate moved to the top; Issue Bonafide and Edit Templates repeated buttons already there. */}
          <Card>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-ink-900">Certificate Templates</h2>
              <Link href="/setup/document-templates" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 transition hover:text-brand-800"><Plus className="h-3.5 w-3.5" /> Edit</Link>
            </div>
            {templatesQ.isLoading ? (
              <div className="mt-4 flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-slate-300" /></div>
            ) : templatesQ.isError ? (
              <p className="mt-4 text-sm text-red-500">Couldn’t load templates.</p>
            ) : templates.length === 0 ? (
              <p className="mt-4 text-sm text-slate-400">
                None of your own yet — certificates print from the built-in layouts until you
                make one in <Link href="/setup/document-templates" className="font-semibold text-brand-700">Document Templates</Link>.
              </p>
            ) : (
              <ul className="mt-4 space-y-2">
                {templates.map((t) => (
                  <li key={t.id} className="flex items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600"><Layers className="h-4 w-4" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-800">{t.name}</p>
                      <p className="truncate text-xs text-slate-500">
                        {t.type_label}{t.is_default ? " · default" : ""}{t.current_version ? ` · v${t.current_version}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Certificate Summary</h2>
            <div className="mt-4 space-y-3">
              {summaryRows.map((s) => (
                <div key={s.label} className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2 text-ink-700"><span className={`h-2 w-2 rounded-full ${s.dot}`} /> {s.label}</span>
                  <span className="font-semibold tabular-nums text-ink-800">{s.value}</span>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Certificate Types</h2>
            {donutTotal === 0 ? (
              <p className="mt-4 text-sm text-slate-400">No certificates issued yet.</p>
            ) : (
              <div className="mt-4 flex items-center gap-4">
                <div className="relative grid h-28 w-28 shrink-0 place-items-center">
                  <svg viewBox="0 0 36 36" className="h-28 w-28 -rotate-90">
                    {(summary?.types ?? []).filter((t) => t.value > 0).map((t) => {
                      const pct = (t.value / donutTotal) * 100;
                      const seg = (
                        <circle key={t.cert_type} cx="18" cy="18" r="15.9155" fill="none" stroke={TYPE_COLOR[t.cert_type]} strokeWidth="4" pathLength={100} strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={-acc} />
                      );
                      acc += pct;
                      return seg;
                    })}
                  </svg>
                </div>
                <div className="flex-1 space-y-1.5">
                  {(summary?.types ?? []).map((t) => (
                    <div key={t.cert_type} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 text-ink-700"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: TYPE_COLOR[t.cert_type] }} /> {TYPE_LABEL[t.cert_type].replace(" Certificate", "")}</span>
                      <span className={`font-medium ${TYPE_TEXT[t.cert_type]}`}>{donutTotal ? Math.round((t.value / donutTotal) * 100) : 0}% ({t.value})</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Top Alerts</h2>
            <div className="mt-4 space-y-2.5">
              {alerts.map((a) => (
                <div key={a.label} className="flex w-full items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 text-left text-xs text-ink-700">
                  <a.icon className={`h-4 w-4 shrink-0 ${a.tone}`} />
                  <span className="flex-1">{a.label}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      {qa === "verify" && <VerifyCertificateModal onClose={() => setQa(null)} />}
      {modal === "generate" && (
        <GenerateWizard
          typeOptions={(Object.keys(TYPE_LABEL) as CertType[]).filter((t) => !LEAVING_FORM_ONLY.has(t)).map((t) => TYPE_LABEL[t])}
          studentOptions={studentOptions}
          initialType={TYPE_LABEL[presetType]}
          pending={createMut.isPending}
          onClose={() => setModal(null)}
          onSubmit={generate}
        />
      )}
      {preview && (
        <CertificatePreview cert={preview} schoolName={schoolName} onClose={() => setPreview(null)} />
      )}

      {confirmReject && (
        <ConfirmModal
          title="Reject this request?"
          message={`${confirmReject.student_name}'s ${TYPE_LABEL[confirmReject.cert_type]} request will be marked Rejected. No certificate will be issued.`}
          confirmLabel="Reject request"
          onClose={() => setConfirmReject(null)}
          onConfirm={() => statusMut.mutate({ cert: confirmReject, status: "rejected", done: "Request rejected" })}
        />
      )}

      {revoking && (
        <RevokeCertificateModal
          cert={revoking}
          busy={revokeMut.isPending}
          error={revokeMut.error instanceof Error ? revokeMut.error.message : null}
          onClose={() => { setRevoking(null); revokeMut.reset(); }}
          onRevoke={(reason) => revokeMut.mutate({ cert: revoking, reason })}
        />
      )}

      {exportConfirm && (
        <ConfirmModal
          title="Export certificates"
          message={`Download ${filtered.length} certificate${filtered.length === 1 ? "" : "s"} (current filters) as a CSV file?`}
          confirmLabel="Download CSV"
          onClose={() => setExportConfirm(false)}
          onConfirm={() => { exportCertificates(); setExportConfirm(false); }}
        />
      )}

      {bulkOpen && (
        <BulkIssueModal
          students={studentsQ.data?.items ?? []}
          sectionLabel={sectionLabel}
          busy={bulkMut.isPending}
          onClose={() => setBulkOpen(false)}
          onIssue={(students, type, issuedDate) => bulkMut.mutate({ students, type, issuedDate })}
        />
      )}
      <Toast message={toast} />
    </>
  );
}

/** Modal that shows the rendered certificate and can print / save it as PDF.
 *
 *  The markup comes from the backend, rendered from the school's own template
 *  (§22–26) and stored with the issued document, so what prints here is what the
 *  school designed — and a reprint years later is byte-for-byte what was signed.
 *  This screen used to build the certificate itself, letterhead and all, which is
 *  why every school's certificates carried the same placeholder telephone number. */
function CertificatePreview({ cert, schoolName, onClose }: { cert: Certificate; schoolName: string; onClose: () => void }) {
  const docQ = useQuery({
    queryKey: ["certificate-document", cert.id],
    queryFn: () => api.certificateDocument(cert.id, verifyBaseUrl()),
  });
  const html = docQ.data?.html ?? "";
  const [shareMsg, setShareMsg] = useState("");

  async function share() {
    const text = `${TYPE_LABEL[cert.cert_type]} for ${cert.student_name}${cert.adm_no ? ` (Adm ${cert.adm_no})` : ""}. Certificate No: ${cert.certificate_no}. Issued by ${schoolName}.`;
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({ title: `${TYPE_LABEL[cert.cert_type]} — ${cert.student_name}`, text });
      } else {
        await navigator.clipboard.writeText(text);
        setShareMsg("Certificate details copied to clipboard ✓");
        setTimeout(() => setShareMsg(""), 2500);
      }
    } catch { /* user dismissed the share sheet */ }
  }

  function print() {
    if (!html) return;
    // The rendered document is a whole page: it carries its own @page size,
    // margins and styles from the template. Printed from a hidden script-less
    // frame, never written into a same-origin window: it has a student's and a
    // guardian's names in it, which can come from the public enquiry form.
    printDocument(html);
  }

  return (
    <ModalShell title="Certificate Preview" subtitle={`${cert.student_name} · ${TYPE_LABEL[cert.cert_type]}`} onClose={onClose}>
      <div className="px-6 py-5">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          {docQ.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Rendering from your template…
            </div>
          ) : docQ.isError ? (
            <p className="py-16 text-center text-sm text-red-600">
              {docQ.error instanceof Error ? docQ.error.message : "Couldn’t render this certificate."}
            </p>
          ) : (
            <iframe
              title={`${TYPE_LABEL[cert.cert_type]} — ${cert.student_name}`}
              // Nothing allowed: no script in the document can run in this session.
              sandbox={DOCUMENT_SANDBOX}
              srcDoc={inertDocumentHtml(html)}
              className="mx-auto h-[70vh] w-full rounded-lg bg-white shadow-sm"
            />
          )}
        </div>
        {docQ.data?.revoked && (
          <p className="mt-3 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
            This document was revoked{docQ.data.revoke_reason ? `: ${docQ.data.revoke_reason}` : ""}. Verification now says so.
          </p>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4">
          {shareMsg && <span className="mr-auto text-sm font-medium text-emerald-600">{shareMsg}</span>}
          {docQ.data && (
            <span className="mr-auto font-mono text-xs text-slate-500">{docQ.data.document_no}</span>
          )}
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Close</button>
          <button type="button" onClick={share} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-5 text-sm font-semibold text-brand-700 transition hover:bg-brand-100"><Share2 className="h-4 w-4" /> Share</button>
          <button type="button" onClick={print} disabled={!html} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"><Printer className="h-4 w-4" /> Print / Save as PDF</button>
        </div>
      </div>
    </ModalShell>
  );
}

/** Bulk Issue: pick a class + certificate type → issue one certificate for every
 *  student in that class (real, unlike the old button that opened single-generate). */
function BulkIssueModal({ students, sectionLabel, busy, onClose, onIssue }: {
  students: StudentRecord[];
  sectionLabel: Map<string, string>;
  busy: boolean;
  onClose: () => void;
  onIssue: (students: StudentRecord[], type: CertType, issuedDate: string) => void;
}) {
  const classes = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => { if (s.section_id) { const l = sectionLabel.get(s.section_id); if (l) set.add(l); } });
    return [...set].sort();
  }, [students, sectionLabel]);
  const [cls, setCls] = useState("");
  const [type, setType] = useState<CertType>("bonafide");
  // Every certificate is dated, and the date is chosen (Principal BUG-125).
  const [issuedDate, setIssuedDate] = useState("");
  const [err, setErr] = useState("");
  const inClass = useMemo(() => students.filter((s) => s.section_id && sectionLabel.get(s.section_id) === cls), [students, sectionLabel, cls]);

  function go() {
    setErr("");
    if (!cls) return setErr("Select a class.");
    if (!inClass.length) return setErr("No students found in that class.");
    if (!issuedDate) return setErr("Choose the date of issue.");
    if (issuedDate > todayIso()) return setErr("The date of issue cannot be in the future.");
    onIssue(inClass, type, issuedDate);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold text-ink-900">Bulk Issue Certificates</h3>
        <p className="text-sm text-slate-500">Issue the same certificate to every student in a class.</p>
        <div className="mt-5 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">Class</label>
            <select value={cls} onChange={(e) => setCls(e.target.value)} className={inp}>
              <option value="">Select a class…</option>
              {classes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">Certificate Type</label>
            <select value={type} onChange={(e) => setType(e.target.value as CertType)} className={inp}>
              {(Object.keys(TYPE_LABEL) as CertType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">Date of Issue <span className="text-red-500">*</span></label>
            <input type="date" value={issuedDate} max={todayIso()} onChange={(e) => { setIssuedDate(e.target.value); setErr(""); }} className={inp} />
          </div>
          {cls && <div className="rounded-xl bg-brand-50 px-3.5 py-2.5 text-sm text-brand-700">{inClass.length} student{inClass.length === 1 ? "" : "s"} in {cls} will each receive a {TYPE_LABEL[type]}.</div>}
          {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{err}</p>}
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button onClick={onClose} disabled={busy} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={go} disabled={busy} className="rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{busy ? "Issuing…" : `Issue${inClass.length ? ` (${inClass.length})` : ""}`}</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Searchable single-select combobox: a plain <select> can't be typed into, so
 * this shows a filterable list. Closes on outside click or selection.
 */
function SearchableSelect({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle ? options.filter((o) => o.toLowerCase().includes(needle)) : options;
    return list.slice(0, 50);
  }, [q, options]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`${inp} flex items-center justify-between gap-2 text-left`}
      >
        <span className={value ? "truncate text-ink-800" : "truncate text-slate-400"}>{value || placeholder || "Select…"}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-20 mt-1.5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Type to search…"
                className={`${inp} pl-9`}
              />
            </div>
          </div>
          <ul className="max-h-56 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <li className="px-3 py-2.5 text-sm text-slate-400">No students match “{q}”.</li>
            ) : (
              filtered.map((o) => (
                <li key={o}>
                  <button
                    type="button"
                    onClick={() => { onChange(o); setOpen(false); setQ(""); }}
                    className={`w-full px-3 py-2.5 text-left text-sm transition hover:bg-brand-50 ${o === value ? "bg-brand-50 font-medium text-brand-700" : "text-slate-700"}`}
                  >
                    {o}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Two-step "Generate Certificate" wizard: pick the certificate type first, then
 * the student. Splitting it makes the flow explicit (type drives the letterhead
 * template) and keeps the student step focused.
 */
function GenerateWizard({
  typeOptions,
  studentOptions,
  initialType,
  pending,
  onClose,
  onSubmit,
}: {
  typeOptions: string[];
  studentOptions: string[];
  initialType: string;
  pending: boolean;
  onClose: () => void;
  onSubmit: (v: Record<string, string>) => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [type, setType] = useState(initialType);
  const [student, setStudent] = useState("");
  // The certificate's date: chosen, required, not ahead of today (BUG-125).
  const [issuedDate, setIssuedDate] = useState("");
  const [error, setError] = useState("");

  function next() {
    if (!type) return setError("Please choose a certificate type.");
    setError("");
    setStep(2);
  }
  function submit() {
    if (!student) return setError("Please select a student.");
    if (!issuedDate) return setError("Choose the date of issue.");
    if (issuedDate > todayIso()) return setError("The date of issue cannot be in the future.");
    onSubmit({ type, student, issued_date: issuedDate });
  }

  return (
    <ModalShell
      compact
      title="Generate Certificate"
      subtitle={step === 1 ? "Step 1 of 2 · Choose the certificate type" : "Step 2 of 2 · Select the student"}
      onClose={onClose}
    >
      <div className="px-6 py-5">
        {/* Stepper */}
        <div className="mb-6 flex items-center gap-3 text-xs font-semibold">
          <span className={`inline-flex items-center gap-1.5 ${step === 1 ? "text-brand-700" : "text-emerald-600"}`}>
            <span className={`grid h-5 w-5 place-items-center rounded-full text-[10px] ${step === 1 ? "bg-brand-100 text-brand-700" : "bg-emerald-100 text-emerald-700"}`}>1</span>
            Certificate Type
          </span>
          <span className="h-px flex-1 bg-slate-200" />
          <span className={`inline-flex items-center gap-1.5 ${step === 2 ? "text-brand-700" : "text-slate-400"}`}>
            <span className={`grid h-5 w-5 place-items-center rounded-full text-[10px] ${step === 2 ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-400"}`}>2</span>
            Student
          </span>
        </div>

        {step === 1 ? (
          <>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">
              Certificate Type <span className="text-red-500">*</span>
            </label>
            <select value={type} onChange={(e) => { setType(e.target.value); setError(""); }} className={inp}>
              {typeOptions.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
            <div className="mt-6 flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
              <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={next} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">Next</button>
            </div>
          </>
        ) : (
          <>
            <div className="mb-4 flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 text-sm">
              <span className="text-slate-500">Certificate type</span>
              <span className="font-semibold text-ink-800">{type}</span>
            </div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">
              Student <span className="text-red-500">*</span>
            </label>
            <SearchableSelect
              value={student}
              onChange={(v) => { setStudent(v); setError(""); }}
              options={studentOptions}
              placeholder="Search student by name or admission no…"
            />
            <label className="mb-1.5 mt-4 block text-xs font-medium text-slate-500">
              Date of Issue <span className="text-red-500">*</span>
            </label>
            <input type="date" value={issuedDate} max={todayIso()} onChange={(e) => { setIssuedDate(e.target.value); setError(""); }} className={inp} />
            {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
            <div className="mt-6 flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <button type="button" onClick={() => { setError(""); setStep(1); }} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Back</button>
              <button type="button" onClick={submit} disabled={pending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
                <Plus className="h-4 w-4" />
                {pending ? "Generating…" : "Generate Certificate"}
              </button>
            </div>
          </>
        )}
      </div>
    </ModalShell>
  );
}

/* ---------- Revoke an issued certificate ---------- */
function RevokeCertificateModal({ cert, busy, error, onClose, onRevoke }: {
  cert: Certificate; busy: boolean; error: string | null; onClose: () => void; onRevoke: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const ok = reason.trim().length >= 3;
  return (
    <ModalShell compact title="Revoke this certificate?" onClose={onClose}>
      <div className="space-y-4 px-6 py-5">
        <p className="text-sm text-ink-700">
          {cert.student_name}&apos;s {TYPE_LABEL[cert.cert_type]} ({cert.certificate_no}) will be marked Revoked. It stays in the
          register, the student and their parents no longer see it, and its QR code says it was revoked.
        </p>
        <label className="block">
          <span className="text-sm font-medium text-ink-800">Reason</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder="Why is this certificate being withdrawn?"
            className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
          <span className="mt-1 block text-xs text-slate-400">Printed on the verification page. At least 3 characters.</span>
        </label>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => onRevoke(reason.trim())} disabled={!ok || busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-rose-600 px-5 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Revoke certificate
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

/* ---------- Verify Certificate (look up by certificate number) ---------- */
function VerifyCertificateModal({ onClose }: { onClose: () => void }) {
  const [num, setNum] = useState("");
  const [result, setResult] = useState<null | { found: boolean; cert?: Certificate }>(null);
  const verifyMut = useMutation({
    mutationFn: async (q: string) => {
      const page = await api.certificates({ q, limit: 10 });
      return (page.items ?? []).find((c) => c.certificate_no.toLowerCase() === q.trim().toLowerCase()) ?? null;
    },
    onSuccess: (cert) => setResult({ found: !!cert, cert: cert ?? undefined }),
    onError: () => setResult({ found: false }),
  });
  const submit = () => { if (num.trim()) verifyMut.mutate(num.trim()); };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold text-ink-900">Verify Certificate</h3>
        <p className="text-sm text-slate-500">Enter a certificate number to confirm it was issued by this school.</p>
        <div className="mt-5 flex gap-2">
          <input autoFocus value={num} onChange={(e) => { setNum(e.target.value); setResult(null); }} onKeyDown={(e) => e.key === "Enter" && submit()} placeholder="e.g. BON/2026/001" className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          <button onClick={submit} disabled={verifyMut.isPending || !num.trim()} className="shrink-0 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{verifyMut.isPending ? "…" : "Verify"}</button>
        </div>
        {result && (
          result.found && result.cert ? (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="text-sm font-semibold text-emerald-700">✓ Valid — issued by this school</p>
              <div className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <div><span className="text-slate-400">Student</span><p className="font-medium text-ink-800">{result.cert.student_name}</p></div>
                <div><span className="text-slate-400">Type</span><p className="font-medium text-ink-800">{TYPE_LABEL[result.cert.cert_type] ?? result.cert.cert_type}</p></div>
                <div><span className="text-slate-400">Issued</span><p className="font-medium text-ink-800">{result.cert.issued_date ?? "—"}</p></div>
                <div><span className="text-slate-400">Status</span><p className="font-medium text-ink-800">{result.cert.status}</p></div>
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-600">✗ Not found — no certificate with that number was issued by this school.</div>
          )
        )}
        <div className="mt-5 flex justify-end">
          <button onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-slate-50">Close</button>
        </div>
      </div>
    </div>
  );
}
