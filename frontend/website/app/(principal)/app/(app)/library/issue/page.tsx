"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type LibraryBook, type StudentRecord } from "@skolar/api";
import { ScanLine, BookOpen, User, CheckCircle2, Camera, RotateCcw, X, Loader2, BookMarked } from "lucide-react";
import { FilterBar, FilterSearch, FilterSelect, Pager } from "@skolar/ui";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { FilterDate, inRange, useClampedOffset } from "@principal/lib/ops-filters";
import { addDaysIso, firstDueDate, loanDaysFrom, type LoanSettings } from "../loan-days";
import { compareClasses } from "@principal/lib/class-order";

const PER = 25;

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
// The local calendar day: toISOString() is UTC's, which is still yesterday before 05:30 IST.
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// Local too, for the same reason: a one-day loan issued before 05:30 IST came out due today.
const plusDays = (n: number) => addDaysIso(todayISO(), n);
const fmt = (iso: string) => (iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export default function LibraryIssuePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  // Loans are rows in `library_loans`, against books in `library_books` — the
  // same tables the Library dashboard and the student portal read. They used to
  // be a JSON blob in a settings key, which meant availability was whatever this
  // screen felt like: a title with one copy could be issued any number of times.
  const booksQ = useQuery({ queryKey: ["lib-books"], queryFn: () => api.libBooks() });
  const loansQ = useQuery({ queryKey: ["lib-loans"], queryFn: () => api.libLoans() });
  const books = useMemo(() => booksQ.data ?? [], [booksQ.data]);
  const loans = useMemo(() => loansQ.data ?? [], [loansQ.data]);

  const classById = useMemo(() => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const)), [classesQ.data]);
  const sectionClass = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sectionsQ.data?.items ?? []) m.set(s.id, classById.get(s.class_id) ?? "");
    return m;
  }, [sectionsQ.data, classById]);
  const students = useMemo(() => (studentsQ.data?.items ?? []) as StudentRecord[], [studentsQ.data]);
  const classOf = (s: StudentRecord) => (s.section_id ? sectionClass.get(s.section_id) : "") || str((s.profile as Record<string, unknown> | null)?.class) || "—";

  const [studentInput, setStudentInput] = useState("");
  const [selected, setSelected] = useState<StudentRecord | null>(null);
  const [bookCode, setBookCode] = useState("");
  const [book, setBook] = useState<LibraryBook | null>(null);
  // The school's loan period until the librarian picks a date themselves.
  const settingsQ = useQuery({
    queryKey: ["setting", "library_settings"],
    queryFn: () => api.getLibrary<LoanSettings>("library_settings"),
    retry: false,
  });
  const [pickedDue, setPickedDue] = useState<string | null>(null);
  const dueDate = pickedDue ?? plusDays(loanDaysFrom(settingsQ.data?.value));
  const [returnInput, setReturnInput] = useState("");
  const studentRef = useRef<HTMLInputElement | null>(null);
  const bookRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => { studentRef.current?.focus(); }, []);

  function resolveStudent(code: string) {
    const q = code.trim().toLowerCase();
    if (!q) return;
    const found = students.find((s) => {
      const p = (s.profile ?? {}) as Record<string, unknown>;
      return [s.admission_no, s.roll_no, str(p.regNo), str(p.registrationNo), str(p.rfid), str(p.barcode)]
        .some((x) => (x ?? "").toLowerCase() === q)
        || `${s.first_name} ${s.last_name ?? ""}`.trim().toLowerCase().includes(q);
    });
    if (!found) { notify(`No student matches "${code}"`); return; }
    setSelected(found);
    setStudentInput("");
    notify(`Student: ${`${found.first_name} ${found.last_name ?? ""}`.trim()} ✓`);
    setTimeout(() => bookRef.current?.focus(), 60);
  }

  /** A scanned code is an ISBN / accession number, or the title itself. */
  function findBook(code: string): LibraryBook | undefined {
    const q = code.trim().toLowerCase();
    if (!q) return undefined;
    return books.find((b) => (b.isbn ?? "").toLowerCase() === q)
      ?? books.find((b) => b.id.toLowerCase() === q)
      ?? books.find((b) => b.title.toLowerCase() === q)
      ?? books.find((b) => b.title.toLowerCase().includes(q));
  }

  function resolveBook(code: string) {
    const found = findBook(code);
    // An unrecognised code used to be accepted as a loan of a book the library
    // does not own, which is how the catalogue and the loan list drifted apart.
    if (!found) { setBook(null); notify(`No book in the catalogue matches "${code.trim()}"`); return undefined; }
    setBook(found);
    return found;
  }

  const issueMut = useMutation({
    mutationFn: (v: { book_id: string; student_id: string; due_date?: string }) => api.issueBook(v),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["lib-loans"] });
      qc.invalidateQueries({ queryKey: ["lib-books"] });
    },
  });
  const returnMut = useMutation({
    mutationFn: (loanId: string) => api.returnBook(loanId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["lib-loans"] });
      qc.invalidateQueries({ queryKey: ["lib-books"] });
    },
  });

  async function issueBook() {
    if (!selected) { notify("Scan a student first"); studentRef.current?.focus(); return; }
    if (!bookCode.trim()) { notify("Scan a book barcode"); bookRef.current?.focus(); return; }
    const found = book ?? resolveBook(bookCode);
    if (!found) { bookRef.current?.focus(); return; }
    // Due after the day it is issued (Principal TEST 2 BUG-049); the API refuses it too.
    if (!dueDate || dueDate < firstDueDate(todayISO())) { notify("The due date must be after the issue date: tomorrow or later."); return; }
    // The server is the authority — it decrements the copy count in the same
    // transaction — but saying so before the round-trip is the clearer message.
    if (found.available_copies <= 0) {
      notify(found.total_copies === 1
        ? `Out of stock — the only copy of "${found.title}" is issued`
        : `Out of stock — all ${found.total_copies} copies of "${found.title}" are issued`);
      return;
    }
    try {
      await issueMut.mutateAsync({ book_id: found.id, student_id: selected.id, due_date: dueDate });
      notify(`"${found.title}" issued to ${`${selected.first_name} ${selected.last_name ?? ""}`.trim()} ✓`);
      setSelected(null); setBookCode(""); setBook(null); setPickedDue(null);
      setTimeout(() => studentRef.current?.focus(), 60);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "The issue could not be saved";
      notify(/no copies available/i.test(msg) ? `Out of stock — "${found.title}" has no copies available to issue` : msg);
    }
  }

  async function returnBook(id: string) {
    try {
      await returnMut.mutateAsync(id);
      notify("Book returned ✓");
    } catch (e) {
      notify(e instanceof Error ? e.message : "The return could not be saved");
    }
  }

  function returnByScan(code: string) {
    const found = findBook(code);
    if (!found) { notify(`No book in the catalogue matches "${code.trim()}"`); return; }
    const open = loans.find((l) => l.book_id === found.id && l.status !== "returned");
    if (!open) { notify(`No open loan found for "${found.title}"`); return; }
    setReturnInput("");
    void returnBook(open.id);
  }

  // ---- Optional camera scan (native BarcodeDetector; supports QR + 1D barcodes) ----
  const [camOpen, setCamOpen] = useState<null | "student" | "book">(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const supportsCam = typeof window !== "undefined" && "BarcodeDetector" in window && !!navigator.mediaDevices?.getUserMedia;

  function stopCam() {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }
  function onCameraCode(target: "student" | "book", raw: string) {
    const code = raw.trim();
    if (!code) return;
    if (target === "student") resolveStudent(code);
    else { setBookCode(code); resolveBook(code); }
  }
  useEffect(() => {
    if (!camOpen) return;
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) { v.srcObject = stream; await v.play().catch(() => {}); }
        const Detector = (window as unknown as { BarcodeDetector: new (o?: unknown) => { detect: (s: unknown) => Promise<{ rawValue?: string }[]> } }).BarcodeDetector;
        const detector = new Detector({ formats: ["qr_code", "code_128", "code_39", "ean_13", "ean_8", "upc_a", "upc_e", "codabar", "itf"] });
        const tick = async () => {
          if (cancelled) return;
          try {
            const vv = videoRef.current;
            if (vv && vv.readyState >= 2) {
              const codes = await detector.detect(vv);
              const raw = codes?.[0]?.rawValue ?? "";
              if (raw) { onCameraCode(camOpen, String(raw)); setCamOpen(null); return; }
            }
          } catch { /* keep scanning */ }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      } catch { notify("Couldn't access the camera — use a USB scanner or type the code."); setCamOpen(null); }
    })();
    return () => { cancelled = true; stopCam(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camOpen]);

  const overdue = (due: string | null, status: string) => status !== "returned" && !!due && due < todayISO();
  const busy = issueMut.isPending || returnMut.isPending;

  // ---- Register filters: status, Session -> Class -> Section (where the
  // borrower sits, by id), the day issued, and a search.
  const [fq, setFq] = useState("");
  const [fStatus, setFStatus] = useState("");
  const [fYear, setFYearRaw] = useState("");
  const [fClass, setFClassRaw] = useState("");
  const [fSection, setFSection] = useState("");
  const setFYear = (v: string) => { setFYearRaw(v); setFClassRaw(""); setFSection(""); };
  const setFClass = (v: string) => { setFClassRaw(v); setFSection(""); };
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const placeOf = useMemo(() => {
    const sec = new Map((sectionsQ.data?.items ?? []).map((s) => [s.id, s] as const));
    const cls = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c] as const));
    const m = new Map<string, { sectionId: string; classId: string; yearId: string }>();
    for (const s of students) {
      const se = s.section_id ? sec.get(s.section_id) : undefined;
      const c = se ? cls.get(se.class_id) : undefined;
      m.set(s.id, { sectionId: se?.id ?? "", classId: c?.id ?? "", yearId: c?.academic_year_id ?? "" });
    }
    return m;
  }, [students, sectionsQ.data, classesQ.data]);
  const statusOf = (r: (typeof loans)[number]) => (r.status === "returned" ? "returned" : overdue(r.due_date, r.status) ? "overdue" : "issued");
  const shown = loans.filter((r) => {
    const t = fq.trim().toLowerCase();
    if (t && ![r.student_name, r.book_title, r.author].some((v) => (v ?? "").toLowerCase().includes(t))) return false;
    if (fStatus && statusOf(r) !== fStatus) return false;
    if (fYear || fClass || fSection) {
      const p = placeOf.get(r.student_id);
      if (fYear && p?.yearId !== fYear) return false;
      if (fSection ? p?.sectionId !== fSection : fClass && p?.classId !== fClass) return false;
    }
    return inRange(r.issued_at, fFrom, fTo);
  });
  const yearOptions = (yearsQ.data?.items ?? []).map((y) => ({ value: y.id, label: y.is_current ? `${y.name} (current)` : y.name }));
  const classOptions = (classesQ.data?.items ?? []).filter((c) => c.academic_year_id === fYear).sort(compareClasses).map((c) => ({ value: c.id, label: c.name }));
  const sectionOptions = (sectionsQ.data?.items ?? []).filter((s) => s.class_id === fClass).sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ value: s.id, label: s.name }));
  const activeFilters = [fq, fStatus, fYear, fClass, fSection, fFrom, fTo].filter(Boolean).length;
  const clearFilters = () => { setFq(""); setFStatus(""); setFYear(""); setFFrom(""); setFTo(""); };
  const filterKey = [fq, fStatus, fYear, fClass, fSection, fFrom, fTo].join("|");
  const [offset, setOffset] = useClampedOffset(shown.length, PER, filterKey);
  const pageLoans = shown.slice(offset, offset + PER);

  // Pick the borrower by Class -> Student when there is no card to scan
  // (sheet round 9, BUG-127). Only classes that have students are offered.
  const [pickClass, setPickClass] = useState("");
  const yearName = new Map((yearsQ.data?.items ?? []).map((y) => [y.id, y.name] as const));
  const allClasses = classesQ.data?.items ?? [];
  const pickClasses = allClasses
    .filter((c) => students.some((s) => placeOf.get(s.id)?.classId === c.id))
    .sort(compareClasses)
    .map((c) => ({ id: c.id, label: allClasses.filter((o) => o.name === c.name).length > 1 && yearName.get(c.academic_year_id ?? "") ? `${c.name} (${yearName.get(c.academic_year_id ?? "")})` : c.name }));
  const pickStudents = pickClass
    ? students.filter((s) => placeOf.get(s.id)?.classId === pickClass)
        .sort((a, b) => `${a.first_name} ${a.last_name ?? ""}`.localeCompare(`${b.first_name} ${b.last_name ?? ""}`))
    : [];
  function pickStudent(id: string) {
    const found = students.find((s) => s.id === id);
    if (!found) return;
    setSelected(found);
    notify(`Student: ${`${found.first_name} ${found.last_name ?? ""}`.trim()} ✓`);
    setTimeout(() => bookRef.current?.focus(), 60);
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Quick Issue (Scan)"}</PageTitle>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Step 1 — Student */}
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900"><User className="h-4 w-4 text-brand-600" /> 1 · Scan Student</h2>
          {selected ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-emerald-600 text-sm font-bold text-white">{`${selected.first_name?.[0] ?? ""}`.toUpperCase()}</span>
                <div>
                  <p className="font-semibold text-ink-800">{`${selected.first_name} ${selected.last_name ?? ""}`.trim()}</p>
                  <p className="text-xs text-slate-500">Adm: {selected.admission_no} · {classOf(selected)} · Roll {selected.roll_no ?? "—"}</p>
                </div>
              </div>
              <button onClick={() => { setSelected(null); setTimeout(() => studentRef.current?.focus(), 40); }} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-white"><X className="h-4 w-4" /></button>
            </div>
          ) : (
            <>
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">Student ID / Admission No / Reg No</label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <ScanLine className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input ref={studentRef} value={studentInput} onChange={(e) => setStudentInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && resolveStudent(studentInput)} placeholder="Scan / type and press Enter…" className={`${inp} pl-9`} autoFocus />
                </div>
                <button onClick={() => resolveStudent(studentInput)} className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">Find</button>
                {supportsCam && <button onClick={() => setCamOpen("student")} title="Scan with camera" className="grid h-11 w-11 place-items-center rounded-xl border border-slate-200 text-ink-700 transition hover:bg-slate-50"><Camera className="h-4 w-4" /></button>}
              </div>
              <p className="mt-2 text-xs text-slate-400">Works with a USB barcode scanner (types the code + Enter){supportsCam ? ", or tap the camera to scan a QR/barcode" : " — camera scan isn't supported on this browser"}.</p>
              <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-slate-700">Or pick: Class</label>
                  <select value={pickClass} onChange={(e) => setPickClass(e.target.value)} className={inp} data-testid="issue-pick-class">
                    <option value="">{classesQ.isLoading ? "Loading classes…" : "Choose a class"}</option>
                    {pickClasses.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-slate-700">Student</label>
                  <select value="" disabled={!pickClass} onChange={(e) => pickStudent(e.target.value)} className={`${inp} disabled:bg-slate-50 disabled:text-slate-400`} data-testid="issue-pick-student">
                    <option value="">{pickClass ? (pickStudents.length ? "Choose a student" : "No students in this class") : "Choose a class first"}</option>
                    {pickStudents.map((s) => <option key={s.id} value={s.id}>{`${s.first_name} ${s.last_name ?? ""}`.trim()}{s.roll_no ? ` · Roll ${s.roll_no}` : ""} · {s.admission_no}</option>)}
                  </select>
                </div>
              </div>
            </>
          )}
        </section>

        {/* Step 2 — Book */}
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900"><BookOpen className="h-4 w-4 text-brand-600" /> 2 · Scan Book</h2>
          <label className="mb-1.5 block text-sm font-semibold text-slate-700">Book ISBN / Accession No / Title</label>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <ScanLine className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                ref={bookRef}
                value={bookCode}
                onChange={(e) => { const v = e.target.value; setBookCode(v); setBook(findBook(v) ?? null); }}
                onKeyDown={(e) => { if (e.key === "Enter" && bookCode.trim()) void issueBook(); }}
                placeholder="Scan / type book code…"
                className={`${inp} pl-9`}
              />
              {book && <CheckCircle2 className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-500" />}
            </div>
            {supportsCam && <button onClick={() => setCamOpen("book")} title="Scan with camera" className="grid h-11 w-11 place-items-center rounded-xl border border-slate-200 text-ink-700 transition hover:bg-slate-50"><Camera className="h-4 w-4" /></button>}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">Book</label>
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm" data-testid="book-availability">
                {book ? (
                  <>
                    <span className="font-medium text-ink-800">{book.title}</span>
                    <span className={`ml-2 text-xs font-semibold ${book.available_copies > 0 ? "text-emerald-600" : "text-rose-600"}`}>
                      {book.available_copies} of {book.total_copies} available
                    </span>
                  </>
                ) : <span className="text-slate-400">{bookCode.trim() ? "Not in the catalogue" : "Scan a book to see its availability"}</span>}
              </div>
            </div>
            <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Due Date</label><input type="date" min={firstDueDate(todayISO())} value={dueDate} onChange={(e) => setPickedDue(e.target.value)} className={inp} /></div>
          </div>
        </section>
      </div>

      {/* Issue */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <p className="text-sm text-slate-500">{selected ? <>Issuing to <b className="text-slate-700">{`${selected.first_name} ${selected.last_name ?? ""}`.trim()}</b></> : "Scan a student and a book to issue."}</p>
        <button onClick={() => void issueBook()} disabled={!selected || !bookCode.trim() || busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookMarked className="h-4 w-4" />} Issue Book
        </button>
      </section>

      {/* Return by scan */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-ink-900"><RotateCcw className="h-4 w-4 text-brand-600" /> Return a Book — Scan</h2>
        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:max-w-md">
            <ScanLine className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={returnInput} onChange={(e) => setReturnInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && returnByScan(returnInput)} placeholder="Scan a returned book's barcode…" className={`${inp} pl-9`} />
          </div>
          <button onClick={() => returnByScan(returnInput)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><RotateCcw className="h-4 w-4" /> Return</button>
        </div>
        <p className="mt-2 text-xs text-slate-400">Scanning finds the open loan for that book, marks it returned and puts the copy back on the shelf.</p>
      </section>

      {/* Loans */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900"><BookMarked className="h-4 w-4 text-brand-600" /> Issued Books <span className="text-sm font-normal text-slate-400">· {shown.length} of {loans.length} on the register</span></h2>
        {loans.length > 0 && (
          <div className="mb-4">
            <FilterBar active={activeFilters} onClear={clearFilters}>
              <FilterSearch value={fq} onChange={setFq} placeholder="Student or book" />
              <FilterSelect label="Status" value={fStatus} onChange={setFStatus} allLabel="All loans" options={[{ value: "issued", label: "Issued" }, { value: "overdue", label: "Overdue" }, { value: "returned", label: "Returned" }]} />
              <FilterSelect label="Session" value={fYear} onChange={setFYear} options={yearOptions} allLabel="All sessions" loading={yearsQ.isLoading} />
              <FilterSelect label="Class" value={fClass} onChange={setFClass} options={classOptions} allLabel="All classes" dependsOn={{ label: "Session", value: fYear }} />
              <FilterSelect label="Section" value={fSection} onChange={setFSection} options={sectionOptions} allLabel="All sections" dependsOn={{ label: "Class", value: fClass }} />
              <FilterDate label="Issued from" value={fFrom} onChange={setFFrom} max={fTo} />
              <FilterDate label="Issued to" value={fTo} onChange={setFTo} min={fFrom} />
            </FilterBar>
          </div>
        )}
        {loansQ.isLoading ? <p className="py-6 text-center text-sm text-slate-400"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…</p>
          : loans.length === 0 ? <p className="py-8 text-center text-sm text-slate-400">No books issued yet. Scan a student and a book above.</p>
          : shown.length === 0 ? <p className="py-8 text-center text-sm text-slate-400">No loans match your filters.</p>
          : (
            <div className="overflow-x-auto rounded-xl border border-slate-100">
              <table className="w-full min-w-[820px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3">Student</th><th className="px-4 py-3">Book</th><th className="px-4 py-3">Issued</th><th className="px-4 py-3">Due</th><th className="px-4 py-3">Fine</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pageLoans.map((r) => (
                    <tr key={r.id} data-loan-book={r.book_title} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-medium text-ink-800">{r.student_name ?? "—"}</td>
                      <td className="px-4 py-3"><p className="font-medium text-ink-800">{r.book_title}</p><p className="text-xs text-slate-400">{r.author ?? ""}</p></td>
                      <td className="whitespace-nowrap px-4 py-3 text-ink-700">{fmt(r.issued_at ?? "")}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-ink-700">{fmt(r.due_date ?? "")}</td>
                      <td className="px-4 py-3 text-ink-700">{r.fine_amount ? `₹${r.fine_amount}` : "—"}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.status === "returned" ? "bg-slate-100 text-slate-500" : overdue(r.due_date, r.status) ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>
                          {r.status === "returned" ? "Returned" : overdue(r.due_date, r.status) ? "Overdue" : "Issued"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {r.status !== "returned"
                          ? <button onClick={() => void returnBook(r.id)} disabled={busy} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><RotateCcw className="h-3.5 w-3.5" /> Return</button>
                          : <span className="inline-flex items-center gap-1 text-xs text-emerald-600"><CheckCircle2 className="h-3.5 w-3.5" /> {fmt(r.returned_at ?? "")}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pager offset={offset} limit={PER} total={shown.length} onOffset={setOffset} />
            </div>
          )}
      </section>

      {/* Camera scan modal */}
      {camOpen && (
        <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/70" onClick={() => setCamOpen(null)}>
          <div className="h-full w-full overflow-y-auto bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
              <h3 className="flex items-center gap-2 text-sm font-bold text-ink-900"><Camera className="h-4 w-4 text-brand-600" /> Scan {camOpen === "student" ? "student" : "book"} code</h3>
              <button onClick={() => setCamOpen(null)} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50"><X className="h-4 w-4" /></button>
            </div>
            <div className="relative mx-auto aspect-square w-full max-w-md bg-black">
              <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
              <div className="pointer-events-none absolute inset-8 rounded-xl border-2 border-white/70" />
            </div>
            <p className="px-5 py-3 text-center text-xs text-slate-400">Point the camera at the QR / barcode.</p>
          </div>
        </div>
      )}

      <Toast message={toast} />
    </div>
  );
}
