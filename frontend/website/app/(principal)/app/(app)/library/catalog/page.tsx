"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type LibraryBook } from "@skolar/api";
import { ChevronDown, BookPlus, Trash2, ScanLine, Loader2, Library } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { NO_CATEGORIES_HINT, useLibraryCategories } from "../library-categories";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/**
 * The Book Catalog is the library's own catalogue (`/api/erp/lib/books`): the
 * one the Library page counts and lends from, Issue (Scan) looks codes up in,
 * and students browse. It used to keep its own list in the settings store under
 * "library_books", which nothing else read, so a book added here could never be
 * found or lent (LIB-036). The barcode / accession number is the book's `isbn`,
 * the field Issue (Scan) matches a scanned code against.
 */
const LEGACY_KEY = "library_books";
// The category list is the school's own, from Setup > Library Setup. It was a
// built-in one (Textbook, Reference, Fiction, Magazine ...) that never showed
// the categories the school made (Principal TEST 2 BUG-046), and the built-in
// options are gone (BUG-048). A book already filed under one keeps it, and it
// is shown as it is in the list below.

type LegacyBook = { id: string; title: string; author: string; barcode: string; category: string; copies: number };
export type Book = { id: string; title: string; author: string; barcode: string; category: string; copies: number };

function fromLibrary(b: LibraryBook): Book {
  return { id: b.id, title: b.title, author: b.author ?? "", barcode: b.isbn ?? "", category: b.category ?? "", copies: b.total_copies };
}

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

export default function LibraryCatalogPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  // Same query key as the Library page, so a book added here shows there at once.
  const booksQ = useQuery({ queryKey: ["lib-books"], queryFn: () => api.libBooks() });
  const books = useMemo<Book[]>(() => (booksQ.data ?? []).map(fromLibrary), [booksQ.data]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["lib-books"] });

  const addMut = useMutation({
    mutationFn: (b: Omit<Book, "id">) => api.createLibBook({
      title: b.title, author: b.author || undefined, isbn: b.barcode, category: b.category || undefined, total_copies: b.copies,
    }),
    onSuccess: refresh,
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't add the book"),
  });
  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteLibBook(id),
    onSuccess: () => { refresh(); notify("Book removed ✓"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't remove the book"),
  });

  // Books saved by the old version of this page, which no other screen could
  // see. They are offered once, to move into the library, and the old list is
  // emptied after the move so it is not offered again.
  const legacyQ = useQuery({
    queryKey: ["setting", LEGACY_KEY],
    queryFn: () => api.getLibrary<{ items: LegacyBook[] }>(LEGACY_KEY),
    retry: false,
  });
  const legacy = useMemo<LegacyBook[]>(() => {
    const items = legacyQ.data?.value?.items;
    if (!Array.isArray(items) || !booksQ.data) return [];
    const have = new Set(books.map((b) => b.barcode.toLowerCase()).filter(Boolean));
    return items.filter((b) => b && b.title && !have.has(String(b.barcode ?? "").toLowerCase()));
  }, [legacyQ.data, booksQ.data, books]);
  const moveMut = useMutation({
    mutationFn: async () => {
      for (const b of legacy) {
        await api.createLibBook({
          title: b.title, author: b.author || undefined, isbn: b.barcode || undefined,
          // Only a category the school lists, when it lists any: the API refuses the rest.
          category: categories.names.length
            ? categories.names.find((c) => c.toLowerCase() === (b.category ?? "").trim().toLowerCase())
            : b.category || undefined,
          total_copies: Math.max(1, Number(b.copies) || 1),
        });
      }
      await api.putLibrary(LEGACY_KEY, { items: [] });
      return legacy.length;
    },
    onSuccess: (n) => {
      refresh();
      qc.invalidateQueries({ queryKey: ["setting", LEGACY_KEY] });
      notify(`${n} book${n === 1 ? "" : "s"} moved into the library ✓`);
    },
    onError: (e) => { refresh(); notify(e instanceof Error ? e.message : "Couldn't move the books"); },
  });

  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [barcode, setBarcode] = useState("");
  const [category, setCategory] = useState("");
  const categories = useLibraryCategories();
  const [copies, setCopies] = useState("1");
  const [delId, setDelId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  function add() {
    if (!title.trim()) return notify("Title is required");
    if (!barcode.trim()) return notify("Barcode / accession no is required");
    if (books.some((b) => b.barcode.toLowerCase() === barcode.trim().toLowerCase())) return notify("A book with this barcode already exists");
    if (category && !categories.names.includes(category)) return notify("Pick one of the library's categories");
    const rec = { title: title.trim(), author: author.trim(), barcode: barcode.trim(), category, copies: Math.max(1, Number(copies) || 1) };
    addMut.mutate(rec, { onSuccess: () => { notify(`"${rec.title}" added to the library ✓`); setTitle(""); setAuthor(""); setBarcode(""); setCategory(""); setCopies("1"); } });
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return books.filter((b) => !q || [b.title, b.author, b.barcode, b.category].some((x) => x.toLowerCase().includes(q)));
  }, [books, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Books"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900"><BookPlus className="h-4 w-4 text-brand-600" /> Add Book</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2"><Lbl req>Title</Lbl><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Wings of Fire" className={inp} /></div>
          <div><Lbl>Author</Lbl><input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="e.g. A.P.J. Abdul Kalam" className={inp} /></div>
          <div>
            <Lbl req>Barcode / Accession No</Lbl>
            <div className="relative">
              <ScanLine className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={barcode} onChange={(e) => setBarcode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="Scan / type code…" className={`${inp} pl-9`} />
            </div>
          </div>
          <div>
            <Lbl>Category</Lbl>
            <Sel value={category} onChange={setCategory} options={categories.names} placeholder={categories.loading ? "Loading categories…" : categories.names.length ? "No category" : "No categories yet"} />
            {!categories.loading && !categories.names.length && <p className="mt-1.5 text-xs text-slate-400">{NO_CATEGORIES_HINT}</p>}
          </div>
          <div><Lbl>Copies</Lbl><input value={copies} onChange={(e) => setCopies(e.target.value)} type="number" min={1} className={inp} /></div>
        </div>
        <div className="mt-4 flex justify-end">
          <button onClick={add} disabled={addMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">{addMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookPlus className="h-4 w-4" />} Add Book</button>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900"><Library className="h-4 w-4 text-brand-600" /> All Books <span className="text-sm font-normal text-slate-400">· in the library ({books.length})</span></h2>
        {legacy.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <span>{legacy.length} book{legacy.length === 1 ? " was" : "s were"} saved on this page before it was joined to the library, so {legacy.length === 1 ? "it cannot" : "they cannot"} be lent yet: {legacy.map((b) => b.title).join(", ")}.</span>
            <button onClick={() => moveMut.mutate()} disabled={moveMut.isPending} className="inline-flex h-9 items-center gap-2 rounded-lg bg-amber-600 px-4 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50">{moveMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Move into the library</button>
          </div>
        )}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        {booksQ.isLoading ? <p className="py-6 text-center text-sm text-slate-400"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…</p> : (
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3">Title</th><th className="px-4 py-3">Author</th><th className="px-4 py-3">Barcode</th><th className="px-4 py-3">Category</th><th className="px-4 py-3">Copies</th><th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">No books yet — add one above.</td></tr>
                ) : pageRows.map((b) => (
                  <tr key={b.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3 font-medium text-ink-800">{b.title}</td>
                    <td className="px-4 py-3 text-ink-700">{b.author || "—"}</td>
                    <td className="px-4 py-3 font-mono text-ink-700">{b.barcode}</td>
                    <td className="px-4 py-3 text-ink-700">{b.category || "Uncategorised"}</td>
                    <td className="px-4 py-3 text-ink-700">{b.copies}</td>
                    <td className="px-4 py-3 text-right"><button onClick={() => setDelId(b.id)} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 ml-auto"><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>

      {delId != null && (
        <ConfirmModal title="Delete book" message="Remove this book from the catalog?" confirmLabel="Delete" tone="danger" onClose={() => setDelId(null)} onConfirm={() => { const id = delId; setDelId(null); delMut.mutate(id); }} />
      )}
      <Toast message={toast} />
    </div>
  );
}
