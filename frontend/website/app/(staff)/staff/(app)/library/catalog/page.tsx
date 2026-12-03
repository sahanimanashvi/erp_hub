"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type LibraryBook, type StudentRecord } from "@skolar/api";
import { FilterBar, FilterSearch, FilterSelect } from "@skolar/ui";
import {
  Library, BookCopy, CheckCircle2, BookMarked, BookPlus, Pencil, Trash2,
  Send, RotateCcw, X, Loader2,
} from "lucide-react";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, Badge } from "@staff/components/ui";
import { ConfirmModal, Toast, useToast } from "@staff/components/actions";

// ---- Active loan row (shape returned by api.libLoans) ----
type Loan = {
  id: string; book_id: string; student_id: string; student_name: string | null;
  book_title: string; author: string | null; issued_at: string | null;
  due_date: string | null; returned_at: string | null; fine_amount: number; status: string;
};

// The categories the school made in Setup > Library Setup, not a built-in list
// (Principal TEST 2 BUG-046 / BUG-048; the API holds a new or changed category
// to the school's list). A book being edited keeps its own category on offer.
function useLibraryCategories(current?: string | null): string[] {
  const q = useQuery({
    queryKey: ["setting", "library_settings"],
    queryFn: () => api.getLibrary<{ cats?: Array<{ name?: string }> }>("library_settings"),
    retry: false,
  });
  return useMemo(() => {
    const cats = q.data?.value?.cats;
    const names = Array.from(new Set((Array.isArray(cats) ? cats : []).map((c) => (typeof c?.name === "string" ? c.name.trim() : "")).filter(Boolean)));
    const c = (current ?? "").trim();
    return c && !names.some((n) => n.toLowerCase() === c.toLowerCase()) ? [...names, c] : names;
  }, [q.data, current]);
}

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

// The local calendar day: toISOString() is UTC's, still yesterday before 05:30 IST.
const localISO = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const todayISO = () => localISO(new Date());
const plusDaysISO = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localISO(d); };
const fmt = (iso: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const studentName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

function Field({ label, req, children }: { label: string; req?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-semibold text-slate-700">{label}{req && <span className="text-rose-500">*</span>}</label>
      {children}
    </div>
  );
}

function Modal({ title, icon, onClose, children, footer, compact }: {
  title: string; icon: React.ReactNode; onClose: () => void; children: React.ReactNode; footer: React.ReactNode;
  /** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */
  compact?: boolean;
}) {
  return (
    <div className={compact ? "fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50"} onClick={onClose}>
      <div className={compact ? "w-full max-w-lg rounded-2xl bg-white shadow-xl" : "h-full w-full overflow-y-auto bg-white shadow-xl"} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="flex items-center gap-2 text-base font-bold text-ink-900">{icon}{title}</h3>
          <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50"><X className="h-4 w-4" /></button>
        </div>
        <div className="px-5 py-5">{children}</div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>
      </div>
    </div>
  );
}

const btnPrimary = "inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50";

// ---- Add / Edit book modal ----
type BookForm = { title: string; author: string; isbn: string; category: string; total_copies: string };

function BookModal({ mode, initial, pending, onClose, onSubmit }: {
  mode: "add" | "edit";
  initial: LibraryBook | null;
  pending: boolean;
  onClose: () => void;
  onSubmit: (v: { title: string; author: string; isbn: string; category: string; total_copies: number }) => void;
}) {
  const [f, setF] = useState<BookForm>({
    title: initial?.title ?? "",
    author: initial?.author ?? "",
    isbn: initial?.isbn ?? "",
    category: initial?.category ?? "",
    total_copies: String(initial?.total_copies ?? 1),
  });
  const set = (k: keyof BookForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }));
  const categories = useLibraryCategories(initial?.category);

  return (
    <Modal
      title={mode === "add" ? "Add Book" : "Edit Book"}
      icon={mode === "add" ? <BookPlus className="h-4 w-4 text-brand-600" /> : <Pencil className="h-4 w-4 text-brand-600" />}
      onClose={onClose}
      compact={mode === "edit"}
      footer={
        <>
          <button onClick={onClose} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button
            disabled={pending || !f.title.trim()}
            onClick={() => onSubmit({
              title: f.title.trim(), author: f.author.trim(), isbn: f.isbn.trim(),
              category: f.category, total_copies: Math.max(1, Number(f.total_copies) || 1),
            })}
            className={btnPrimary}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookPlus className="h-4 w-4" />} {mode === "add" ? "Add Book" : "Save Changes"}
          </button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Title" req><input value={f.title} onChange={set("title")} placeholder="e.g. Wings of Fire" className={inp} autoFocus /></Field></div>
        <Field label="Author"><input value={f.author} onChange={set("author")} placeholder="e.g. A.P.J. Abdul Kalam" className={inp} /></Field>
        <Field label="Category">
          <select value={f.category} onChange={set("category")} className={`${inp} ${f.category ? "" : "text-slate-400"}`}>
            <option value="">{categories.length ? "No category" : "No categories yet (Setup > Library Setup)"}</option>
            {categories.map((c) => <option key={c} value={c} className="text-ink-800">{c}</option>)}
          </select>
        </Field>
        {mode === "add" && <Field label="ISBN"><input value={f.isbn} onChange={set("isbn")} placeholder="e.g. 978-81-…" className={inp} /></Field>}
        <Field label="Total Copies"><input value={f.total_copies} onChange={set("total_copies")} type="number" min={1} className={inp} /></Field>
      </div>
      {mode === "edit" && <p className="mt-3 text-xs text-slate-400">Changing total copies adjusts how many are available for issue.</p>}
    </Modal>
  );
}

// ---- Issue modal ----
function IssueModal({ book, students, studentsLoading, pending, onClose, onSubmit }: {
  book: LibraryBook;
  students: StudentRecord[];
  studentsLoading: boolean;
  pending: boolean;
  onClose: () => void;
  onSubmit: (v: { student_id: string; due_date: string }) => void;
}) {
  const [studentId, setStudentId] = useState("");
  const [dueDate, setDueDate] = useState(plusDaysISO(14));

  return (
    <Modal
      compact
      title="Issue Book"
      icon={<Send className="h-4 w-4 text-brand-600" />}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button disabled={pending || !studentId || !dueDate || dueDate < plusDaysISO(1)} title={dueDate && dueDate < plusDaysISO(1) ? "The due date must be after the issue date: tomorrow or later." : undefined} onClick={() => onSubmit({ student_id: studentId, due_date: dueDate })} className={btnPrimary}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Issue
          </button>
        </>
      }
    >
      <div className="mb-4 rounded-xl border border-slate-100 bg-slate-50 px-4 py-3">
        <p className="font-semibold text-ink-800">{book.title}</p>
        <p className="text-xs text-slate-500">{book.author || "Unknown author"} · {book.available_copies} of {book.total_copies} available</p>
      </div>
      <div className="grid gap-4">
        <Field label="Student" req>
          <select value={studentId} onChange={(e) => setStudentId(e.target.value)} disabled={studentsLoading} className={`${inp} ${studentId ? "" : "text-slate-400"}`}>
            <option value="">{studentsLoading ? "Loading students…" : "Select a student…"}</option>
            {students.map((s) => <option key={s.id} value={s.id} className="text-ink-800">{studentName(s)}{s.admission_no ? ` — ${s.admission_no}` : ""}</option>)}
          </select>
        </Field>
        <Field label="Due Date"><input type="date" value={dueDate} min={plusDaysISO(1)} onChange={(e) => setDueDate(e.target.value)} className={inp} /></Field>
      </div>
    </Modal>
  );
}

export default function LibraryCatalogPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const booksQ = useQuery({ queryKey: ["lib-books"], queryFn: () => api.libBooks() });
  const loansQ = useQuery({ queryKey: ["lib-loans"], queryFn: () => api.libLoans(true) as Promise<Loan[]> });
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });

  const books = useMemo(() => booksQ.data ?? [], [booksQ.data]);
  const loans = useMemo(() => loansQ.data ?? [], [loansQ.data]);
  const students = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data]);

  const [query, setQuery] = useState("");
  const [fCategory, setFCategory] = useState("");
  const [fAvail, setFAvail] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [editBook, setEditBook] = useState<LibraryBook | null>(null);
  const [issueTarget, setIssueTarget] = useState<LibraryBook | null>(null);
  const [delBook, setDelBook] = useState<LibraryBook | null>(null);

  const invalidateBooks = () => qc.invalidateQueries({ queryKey: ["lib-books"] });
  const invalidateLoans = () => qc.invalidateQueries({ queryKey: ["lib-loans"] });
  const onErr = (e: unknown) => notify(e instanceof Error ? e.message : "Something went wrong");

  const createMut = useMutation({
    mutationFn: (b: { title: string; author: string; isbn: string; category: string; total_copies: number }) => api.createLibBook(b),
    onSuccess: (_d, v) => { invalidateBooks(); setAddOpen(false); notify(`"${v.title}" added to the catalogue ✓`); },
    onError: onErr,
  });
  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { title: string; author: string; category: string; total_copies: number } }) => api.updateLibBook(id, body),
    onSuccess: () => { invalidateBooks(); setEditBook(null); notify("Book updated ✓"); },
    onError: onErr,
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteLibBook(id),
    onSuccess: () => { invalidateBooks(); setDelBook(null); notify("Book removed from the catalogue ✓"); },
    onError: (e) => { onErr(e); setDelBook(null); },
  });
  const issueMut = useMutation({
    mutationFn: ({ book_id, student_id, due_date }: { book_id: string; student_id: string; due_date: string }) => api.issueBook({ book_id, student_id, due_date }),
    onSuccess: () => { invalidateBooks(); invalidateLoans(); const t = issueTarget?.title; setIssueTarget(null); notify(`"${t}" issued ✓`); },
    onError: onErr,
  });
  const returnMut = useMutation({
    mutationFn: (loanId: string) => api.returnBook(loanId),
    onSuccess: (loan) => {
      invalidateBooks(); invalidateLoans();
      const fine = Number(loan?.fine_amount ?? 0);
      notify(fine > 0 ? `Book returned ✓ — fine ₹${fine} collected` : "Book returned ✓ — no fine");
    },
    onError: onErr,
  });

  const kpis = useMemo(() => ({
    titles: books.length,
    totalCopies: books.reduce((s, b) => s + (b.total_copies ?? 0), 0),
    available: books.reduce((s, b) => s + (b.available_copies ?? 0), 0),
    out: loans.length,
  }), [books, loans]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return books.filter((b) =>
      (!q || [b.title, b.author, b.category, b.isbn].some((x) => (x ?? "").toLowerCase().includes(q))) &&
      (!fCategory || (fCategory === "__none" ? !b.category : b.category === fCategory)) &&
      (!fAvail || (fAvail === "available" ? b.available_copies > 0 : b.available_copies <= 0)),
    );
  }, [books, query, fCategory, fAvail]);
  // The categories the catalogue actually uses, not the fixed list the form offers.
  const categoryOptions = useMemo(() => {
    const set = new Set(books.map((b) => b.category).filter((c): c is string => !!c));
    const opts = [...set].sort().map((c) => ({ value: c, label: c }));
    if (books.some((b) => !b.category)) opts.push({ value: "__none", label: "No category" });
    return opts;
  }, [books]);
  const activeFilters = [query, fCategory, fAvail].filter(Boolean).length;

  const today = todayISO();
  const returningId = returnMut.isPending ? returnMut.variables : null;

  return (
    <>
      <PageHeader
        title="Books"
        subtitle="Manage the book catalogue and issue or return books to students."
        action={
          <button onClick={() => setAddOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
            <BookPlus className="h-4 w-4" /> Add Book
          </button>
        }
      />

      {/* KPIs */}
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-brand-50 text-brand-600"><Library className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{kpis.titles}</p><p className="text-sm text-slate-500">Titles</p></div></Card>
        <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-brand-50 text-brand-600"><BookCopy className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{kpis.totalCopies}</p><p className="text-sm text-slate-500">Total Copies</p></div></Card>
        <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-emerald-50 text-emerald-600"><CheckCircle2 className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{kpis.available}</p><p className="text-sm text-slate-500">Copies Available</p></div></Card>
        <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-amber-50 text-amber-600"><BookMarked className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{kpis.out}</p><p className="text-sm text-slate-500">Books Out</p></div></Card>
      </div>

      {/* Catalogue */}
      <Card className="mt-6 p-0">
        <div className="space-y-3 border-b border-slate-100 p-4">
          <h2 className="flex items-center gap-2 text-base font-bold text-ink-900">
            <Library className="h-4 w-4 text-brand-600" /> Catalogue
            {activeFilters > 0 && <span className="text-sm font-normal text-slate-400">{filtered.length} of {books.length}</span>}
          </h2>
          <FilterBar active={activeFilters} onClear={() => { setQuery(""); setFCategory(""); setFAvail(""); }}>
            <FilterSearch value={query} onChange={setQuery} placeholder="Search title, author, ISBN" />
            <FilterSelect label="Category" value={fCategory} onChange={setFCategory} options={categoryOptions} />
            <FilterSelect label="Availability" value={fAvail} onChange={setFAvail} options={[{ value: "available", label: "Copies available" }, { value: "out", label: "All copies out" }]} />
          </FilterBar>
        </div>

        {booksQ.isLoading ? (
          <Spinner />
        ) : booksQ.isError ? (
          <div className="p-4"><ErrorState message="Couldn't load the catalogue. Please try again." /></div>
        ) : filtered.length === 0 ? (
          <div className="p-4"><EmptyState title={books.length === 0 ? "No books in the catalogue yet" : "No books match these filters"} hint={books.length === 0 ? "Add your first book to get started." : "Clear a filter to see more."} /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3">Title</th><th className="px-4 py-3">Author</th><th className="px-4 py-3">Category</th><th className="px-4 py-3">Availability</th><th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((b) => {
                  const out = b.available_copies <= 0;
                  return (
                    <tr key={b.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3"><p className="font-medium text-ink-800">{b.title}</p>{b.isbn && <p className="font-mono text-xs text-slate-400">{b.isbn}</p>}</td>
                      <td className="px-4 py-3 text-ink-700">{b.author || "—"}</td>
                      <td className="px-4 py-3">{b.category ? <Badge>{b.category}</Badge> : <span className="text-slate-400">—</span>}</td>
                      <td className="px-4 py-3"><span className={`font-semibold ${out ? "text-rose-600" : "text-slate-700"}`}>{b.available_copies} / {b.total_copies}</span></td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button onClick={() => setIssueTarget(b)} disabled={out} title={out ? "No copies available" : "Issue this book"} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 transition hover:bg-brand-50 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-40"><Send className="h-3.5 w-3.5" /> Issue</button>
                          <button onClick={() => setEditBook(b)} title="Edit" className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-slate-700"><Pencil className="h-3.5 w-3.5" /></button>
                          <button onClick={() => setDelBook(b)} title="Delete" className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Active Loans */}
      <Card className="mt-6 p-0">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 p-4">
          <h2 className="flex items-center gap-2 text-base font-bold text-ink-900"><BookMarked className="h-4 w-4 text-brand-600" /> Active Loans</h2>
          <span className="text-sm text-slate-400">{loans.length} out</span>
        </div>

        {loansQ.isLoading ? (
          <Spinner />
        ) : loansQ.isError ? (
          <div className="p-4"><ErrorState message="Couldn't load active loans. Please try again." /></div>
        ) : loans.length === 0 ? (
          <div className="p-4"><EmptyState title="No books are out right now" hint="Issue a book from the catalogue above and it will appear here." /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3">Student</th><th className="px-4 py-3">Book</th><th className="px-4 py-3">Issued</th><th className="px-4 py-3">Due</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {loans.map((l) => {
                  const overdue = !l.returned_at && !!l.due_date && l.due_date.slice(0, 10) < today;
                  const busy = returningId === l.id;
                  return (
                    <tr key={l.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-medium text-ink-800">{l.student_name || "—"}</td>
                      <td className="px-4 py-3"><p className="font-medium text-ink-800">{l.book_title}</p>{l.author && <p className="text-xs text-slate-400">{l.author}</p>}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-ink-700">{fmt(l.issued_at)}</td>
                      <td className={`whitespace-nowrap px-4 py-3 font-medium ${overdue ? "text-rose-600" : "text-ink-700"}`}>{fmt(l.due_date)}</td>
                      <td className="px-4 py-3">{overdue ? <Badge tone="amber">Overdue</Badge> : <Badge tone="green">On loan</Badge>}</td>
                      <td className="px-4 py-3 text-right">
                        <button onClick={() => returnMut.mutate(l.id)} disabled={busy} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Return
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Modals */}
      {addOpen && (
        <BookModal mode="add" initial={null} pending={createMut.isPending} onClose={() => setAddOpen(false)} onSubmit={(v) => createMut.mutate(v)} />
      )}
      {editBook && (
        <BookModal
          mode="edit"
          initial={editBook}
          pending={updateMut.isPending}
          onClose={() => setEditBook(null)}
          onSubmit={(v) => updateMut.mutate({ id: editBook.id, body: { title: v.title, author: v.author, category: v.category, total_copies: v.total_copies } })}
        />
      )}
      {issueTarget && (
        <IssueModal
          book={issueTarget}
          students={students}
          studentsLoading={studentsQ.isLoading}
          pending={issueMut.isPending}
          onClose={() => setIssueTarget(null)}
          onSubmit={({ student_id, due_date }) => issueMut.mutate({ book_id: issueTarget.id, student_id, due_date })}
        />
      )}
      {delBook && (
        <ConfirmModal
          title="Delete book"
          message={`Remove "${delBook.title}" from the catalogue? This can't be undone.`}
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setDelBook(null)}
          onConfirm={() => deleteMut.mutate(delBook.id)}
        />
      )}

      <Toast message={toast} />
    </>
  );
}
