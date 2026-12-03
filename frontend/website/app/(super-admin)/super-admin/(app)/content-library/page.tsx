"use client";

/**
 * The content bank's library, as the platform operator fills it.
 *
 * One bank serves every school: a file uploaded here is read by every school
 * teaching that board, which is the point — no school uploads the NCERT
 * chapter or types the syllabus itself. Nothing here is school data, so this
 * page is deliberately not scoped to the operator's current school context.
 */

import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  ApiClientError,
  LIBRARY_KIND_LABEL,
  LIBRARY_SOURCE_LABEL,
  type LibraryAdminFile,
  type LibraryAudience,
  type LibraryResourceKind,
  type LibrarySource,
} from "@skolar/api";
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from "@super-admin/components/ui";
import { ConfirmModal, Toast, useToast } from "@super-admin/components/actions";
import { CloudUpload, Trash2 } from "lucide-react";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const lbl = "mb-1 block text-xs font-semibold text-slate-600";

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * After an upload timed out on our side, did the file reach the bank anyway?
 *
 * The browser giving up says nothing about the server: a file whose bytes had
 * all arrived is still stored and listed a moment later. Saying "failed" then
 * sent the operator to retry, and the retry was refused as "already in the
 * bank". So look for a row that was not there before (`known`), with this
 * file's name and size, for a few seconds before calling it lost.
 */
async function landedAfterTimeout(offering: string, file: File, known: Set<string> | null) {
  for (let i = 0; i < 3; i++) {
    if (i) await pause(5_000);
    try {
      const { resources } = await api.libraryAdminFiles(offering);
      const hit = resources.find((r) =>
        r.status !== "retired" && r.file_name === file.name && r.size_bytes === file.size && !known?.has(r.id));
      if (hit) return hit;
    } catch {
      // The check is best-effort; the caller says the outcome is unknown.
    }
  }
  return null;
}

function sizeOf(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function ContentLibraryPage() {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [toast, notify] = useToast();
  const [retiring, setRetiring] = useState<LibraryAdminFile | null>(null);

  const [board, setBoard] = useState("");
  const [classLevel, setClassLevel] = useState<number | "">("");
  const [offering, setOffering] = useState("");
  const [chapterId, setChapterId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<LibraryResourceKind>("notes");
  const [source, setSource] = useState<LibrarySource>("ncert");
  const [audience, setAudience] = useState<LibraryAudience>("both");
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  /** Back to the form as the page opened: every choice, the file, the message. */
  function resetForm() {
    setBoard("");
    setClassLevel("");
    setOffering("");
    setChapterId("");
    setTitle("");
    setDescription("");
    setKind("notes");
    setSource("ncert");
    setAudience("both");
    setProblem(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  const boardsQ = useQuery({ queryKey: ["lib-boards"], queryFn: () => api.libraryBoards() });
  const classesQ = useQuery({
    queryKey: ["lib-classes", board], queryFn: () => api.libraryClasses(board), enabled: !!board,
  });
  const subjectsQ = useQuery({
    queryKey: ["lib-subjects", board, classLevel],
    queryFn: () => api.librarySubjects(board, Number(classLevel)),
    enabled: !!board && classLevel !== "",
  });
  const syllabusQ = useQuery({
    queryKey: ["lib-syllabus", offering], queryFn: () => api.librarySyllabus(offering), enabled: !!offering,
  });
  const filesQ = useQuery({
    queryKey: ["lib-admin-files", offering],
    queryFn: () => api.libraryAdminFiles(offering || undefined),
  });

  const upload = useMutation({
    mutationFn: async () => {
      const file = fileRef.current?.files?.[0];
      if (!file) throw new Error("Choose a file first.");
      if (!offering) throw new Error("Choose the board, class and subject first.");
      const name = title.trim() || file.name;
      const form = new FormData();
      form.append("file", file);
      form.append("offering", offering);
      form.append("title", name);
      if (chapterId) form.append("chapter_id", chapterId);
      if (description.trim()) form.append("description", description.trim());
      form.append("resource_kind", kind);
      form.append("source", source);
      form.append("audience", audience);
      // What this subject's list held before, so a timeout check below can
      // tell this upload's row from one that was already there.
      const cached = qc.getQueryData<{ resources: LibraryAdminFile[] }>(["lib-admin-files", offering]);
      const known = cached ? new Set(cached.resources.map((r) => r.id)) : null;
      try {
        await api.libraryUpload(form);
      } catch (e) {
        if (!(e instanceof ApiClientError && e.error.code === "timeout")) throw e;
        if (await landedAfterTimeout(offering, file, known)) return { name, offering };
        throw new Error(
          "The upload took too long and the file is not in the list yet. It may still arrive: check the list "
          + "below in a minute before trying again, since a file already in the bank is refused.",
        );
      }
      return { name, offering };
    },
    // Only the title, description and file used to clear, so the board,
    // subject, chapter and kind of the last file sat ready to be re-used for a
    // file they did not describe. The list below shows everything uploaded.
    onSuccess: (r) => {
      resetForm();
      setDone(`Uploaded "${r.name}" to ${r.offering}.`);
      qc.invalidateQueries({ queryKey: ["lib-admin-files"] });
    },
    // The server's own words: "already in the bank", "not accepted", a size cap.
    onError: (e: unknown) => setProblem(e instanceof Error ? e.message : "That upload didn't go through."),
  });

  // Retiring deletes the stored file as well, so it is confirmed first and a
  // failure is said out loud (it used to fail silently, leaving the row as it was).
  const retire = useMutation({
    mutationFn: (r: LibraryAdminFile) => api.libraryRetireFile(r.id),
    onSuccess: (_, r) => {
      setRetiring(null);
      notify(`Retired "${r.title}".`);
      qc.invalidateQueries({ queryKey: ["lib-admin-files"] });
    },
    onError: (e) => {
      setRetiring(null);
      notify(errText(e, "Couldn't retire that file."));
    },
  });

  const rows = useMemo(() => filesQ.data?.resources ?? [], [filesQ.data]);

  return (
    <>
      <PageHeader
        title="Content Library"
        subtitle="The syllabus notes and files every school on a board reads. Uploaded once here, never by a school."
      />

      <Card className="mb-6">
        <p className="mb-4 text-sm font-semibold text-ink-900">Upload a file</p>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className={lbl}>Board</label>
            <select className={inp} value={board}
              onChange={(e) => { setBoard(e.target.value); setClassLevel(""); setOffering(""); setChapterId(""); }}>
              <option value="">Choose…</option>
              {(boardsQ.data?.boards ?? []).map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
            </select>
          </div>
          <div>
            <label className={lbl}>Class</label>
            <select className={inp} value={classLevel} disabled={!board}
              onChange={(e) => { setClassLevel(e.target.value ? Number(e.target.value) : ""); setOffering(""); setChapterId(""); }}>
              <option value="">Choose…</option>
              {(classesQ.data?.classes ?? []).map((c) => <option key={c} value={c}>Class {c}</option>)}
            </select>
          </div>
          <div>
            <label className={lbl}>Subject</label>
            <select className={inp} value={offering} disabled={classLevel === ""}
              onChange={(e) => { setOffering(e.target.value); setChapterId(""); }}>
              <option value="">Choose…</option>
              {(subjectsQ.data?.subjects ?? []).map((s) => (
                <option key={s.offering} value={s.offering}>{s.title} ({s.chapters} chapters)</option>
              ))}
            </select>
          </div>

          <div>
            <label className={lbl}>Chapter</label>
            <select className={inp} value={chapterId} disabled={!offering}
              onChange={(e) => setChapterId(e.target.value)}>
              {/* No chapter is a real choice: a syllabus document or a whole book
                  belongs to the subject, not to one of its chapters. */}
              <option value="">Whole subject</option>
              {(syllabusQ.data?.chapters ?? []).map((c) => (
                <option key={c.id} value={c.id}>{c.position}. {c.title}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={lbl}>What it is</label>
            <select className={inp} value={kind} onChange={(e) => setKind(e.target.value as LibraryResourceKind)}>
              {Object.entries(LIBRARY_KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div>
            <label className={lbl}>Whose material</label>
            <select className={inp} value={source} onChange={(e) => setSource(e.target.value as LibrarySource)}>
              {Object.entries(LIBRARY_SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className={lbl}>Title</label>
            <input className={inp} value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="Left empty, the file's own name is used" />
          </div>
          <div>
            <label className={lbl}>Who sees it</label>
            <select className={inp} value={audience} onChange={(e) => setAudience(e.target.value as LibraryAudience)}>
              <option value="both">Students and teachers</option>
              <option value="student">Students only</option>
              <option value="teacher">Teachers only</option>
            </select>
          </div>

          <div className="sm:col-span-3">
            <label className={lbl}>Description</label>
            <input className={inp} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

          <div className="sm:col-span-3">
            <label className={lbl}>File</label>
            <input ref={fileRef} type="file" className={inp}
              accept=".pdf,.doc,.docx,.ppt,.pptx,.txt,.md,.png,.jpg,.jpeg,.webp,.zip" />
            <p className="mt-1 text-xs text-slate-500">PDF, Word, PowerPoint, text, Markdown, an image or a ZIP. Up to 40 MB.</p>
          </div>
        </div>

        {problem && <p className="mt-3 text-sm font-medium text-rose-600">{problem}</p>}
        {done && !problem && <p className="mt-3 text-sm font-medium text-emerald-700" role="status">{done}</p>}

        <div className="mt-4">
          <Button onClick={() => { setDone(null); upload.mutate(); }} disabled={upload.isPending || !offering}>
            <CloudUpload className="h-4 w-4" /> {upload.isPending ? "Uploading…" : "Upload"}
          </Button>
        </div>
      </Card>

      <Card>
        <p className="mb-4 text-sm font-semibold text-ink-900">
          {offering ? `Files in ${offering}` : "Everything uploaded"}
        </p>
        {filesQ.isLoading ? (
          <Spinner />
        ) : filesQ.isError ? (
          <ErrorState message={`Couldn't load the files: ${errText(filesQ.error, "the content service did not answer.")}`} />
        ) : rows.length === 0 ? (
          <EmptyState title="Nothing uploaded yet" hint="Choose a board, class and subject above, then upload a file." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="pb-2 pr-4">Title</th>
                  <th className="pb-2 pr-4">Subject</th>
                  <th className="pb-2 pr-4">Chapter</th>
                  <th className="pb-2 pr-4">Kind</th>
                  <th className="pb-2 pr-4">Audience</th>
                  <th className="pb-2 pr-4">Size</th>
                  <th className="pb-2 pr-4">Status</th>
                  <th className="pb-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className={r.status === "retired" ? "opacity-50" : ""}>
                    <td className="py-2.5 pr-4 font-medium text-ink-900">{r.title}</td>
                    <td className="py-2.5 pr-4 text-slate-600">{r.offering}</td>
                    <td className="py-2.5 pr-4 text-slate-600">{r.chapter_code ?? "—"}</td>
                    <td className="py-2.5 pr-4 text-slate-600">{LIBRARY_KIND_LABEL[r.kind]}</td>
                    <td className="py-2.5 pr-4 text-slate-600">{r.audience}</td>
                    <td className="py-2.5 pr-4 text-slate-600">{sizeOf(r.size_bytes)}</td>
                    <td className="py-2.5 pr-4">
                      <Badge tone={r.status === "published" ? "green" : "slate"}>{r.status}</Badge>
                    </td>
                    <td className="py-2.5 text-right">
                      {r.status !== "retired" && (
                        <button
                          onClick={() => setRetiring(r)}
                          disabled={retire.isPending}
                          aria-label={`Retire ${r.title}`}
                          title="Take it off the air and delete the file"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {retiring && (
        <ConfirmModal
          title="Retire this file"
          message={
            <>
              <b>{retiring.title}</b> comes off the air for every school, and the stored file is deleted. To bring it
              back it has to be uploaded again.
            </>
          }
          confirmLabel={retire.isPending ? "Retiring…" : "Retire"}
          tone="danger"
          onClose={() => setRetiring(null)}
          onConfirm={() => { if (!retire.isPending) retire.mutate(retiring); }}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
