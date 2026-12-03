"use client";

/**
 * The teacher's tools on the teaching board — in a live class and on the Smart
 * Board page alike.
 *
 *   Open a note  — a PDF or picture from My Notes, one board page per PDF page,
 *                  to write over.
 *   Explain      — what the selected part of the board says and means (AI).
 *   Make notes   — the page as structured lesson notes, kept in My Notes (AI).
 *
 * The AI tools appear only when the school's plan includes the smart board.
 */

import { type MutableRefObject, useState } from "react";
import { api, board as boardApi, type BoardLookup, type BoardNotes } from "@skolar/api";
import type { BoardHandle } from "@skolar/classroom";
import { FileText, Loader2, Save, ScanSearch, Sparkles, X } from "lucide-react";
import { aiErrorText, useMyNotes } from "@staff/components/ai-kit";
import { useAiAccess } from "@staff/lib/hooks";

const tool =
  "inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-slate-700 hover:bg-white disabled:opacity-40";

/** A board export, as the JPEG data URL the board AI takes (long side ≤ 2400px). */
async function toAiImage(blob: Blob): Promise<string> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("Could not read the board."));
      i.src = url;
    });
    const scale = Math.min(1, 2400 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function b64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{title}</p>
      <ul className="list-disc space-y-0.5 pl-5 text-sm text-ink-800">{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  );
}

export function BoardTools({
  board,
  sectionId,
  subjectId,
  notify,
}: {
  board: MutableRefObject<BoardHandle | null>;
  /** The class the board is for — whose notes to offer, where notes are kept. */
  sectionId?: string | null;
  subjectId?: string | null;
  notify?: (m: string) => void;
}) {
  const aiBoard = useAiAccess().allows("board");
  const [panel, setPanel] = useState<"notes" | "explain" | "make" | null>(null);
  const [busy, setBusy] = useState(false);
  const [lookup, setLookup] = useState<BoardLookup | null>(null);
  const [made, setMade] = useState<BoardNotes | null>(null);
  const [share, setShare] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const tell = (m: string) => (notify ? notify(m) : setMsg(m));

  const explain = async () => {
    const png = await board.current?.selectionPng();
    if (!png) return tell("Select what to explain first: drag a box around it with the selection tool.");
    setPanel("explain");
    setLookup(null);
    setBusy(true);
    try {
      setLookup(await boardApi.lookup(await toAiImage(png)));
    } catch (e) {
      tell(aiErrorText(e));
      setPanel(null);
    } finally {
      setBusy(false);
    }
  };

  const makeNotes = async () => {
    const png = await board.current?.pagePng();
    if (!png) return tell("This page is empty.");
    setPanel("make");
    setMade(null);
    setBusy(true);
    try {
      setMade(await boardApi.notes(await toAiImage(png)));
    } catch (e) {
      tell(aiErrorText(e));
      setPanel(null);
    } finally {
      setBusy(false);
    }
  };

  const keep = async () => {
    if (!made || !sectionId) return;
    setBusy(true);
    try {
      await boardApi.saveNotes({ class_id: sectionId, subject_id: subjectId ?? null, notes: made, share });
      tell(share ? "Saved to My Notes and shared with the class." : "Saved to My Notes.");
      setPanel(null);
    } catch (e) {
      tell(aiErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className={tool} onClick={() => setPanel(panel === "notes" ? null : "notes")}>
        <FileText className="h-3.5 w-3.5" /> Open a note
      </button>
      {aiBoard && (
        <>
          <button type="button" className={tool} onClick={explain} disabled={busy}>
            <ScanSearch className="h-3.5 w-3.5" /> Explain
          </button>
          <button type="button" className={tool} onClick={makeNotes} disabled={busy}>
            <Sparkles className="h-3.5 w-3.5" /> Make notes
          </button>
        </>
      )}
      {msg && !notify && (
        <span className="ml-1 max-w-[16rem] truncate text-xs text-amber-700" title={msg}>{msg}</span>
      )}

      {panel && (
        <div className="absolute right-3 top-12 z-30 max-h-[70vh] w-[22rem] max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-left text-ink-900 shadow-xl">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm font-bold">
              {panel === "notes" ? "Open a note on the board" : panel === "explain" ? "Explain" : "Notes from this page"}
            </p>
            <button type="button" onClick={() => setPanel(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="Close"><X className="h-4 w-4" /></button>
          </div>
          {panel === "notes" && (
            <NotesList
              sectionId={sectionId}
              onOpen={async (id, title) => {
                setBusy(true);
                try {
                  const f = await api.courseMaterialFile(id);
                  const n = await board.current!.importFile(b64ToBlob(f.file_data, f.file_type), f.file_name || title);
                  tell(n > 1 ? `Opened ${n} pages.` : "Opened on a new page.");
                  setPanel(null);
                } catch (e) {
                  tell(e instanceof Error ? e.message : "Couldn't open that note.");
                } finally {
                  setBusy(false);
                }
              }}
              busy={busy}
            />
          )}
          {panel === "explain" &&
            (busy || !lookup ? (
              <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Reading the selection…</p>
            ) : (
              <div className="space-y-2 text-sm">
                <p className="font-semibold">
                  {lookup.title}
                  <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{lookup.kind.toLowerCase()}</span>
                </p>
                {lookup.isUnreadable && <p className="text-amber-700">Parts of this could not be read clearly.</p>}
                {lookup.transcription && <p className="rounded-lg bg-slate-50 p-2 font-mono text-xs">{lookup.transcription}</p>}
                <p className="text-ink-700">{lookup.explanation}</p>
                {lookup.relatedTerms.length > 0 && <p className="text-xs text-slate-500">Related: {lookup.relatedTerms.join(", ")}</p>}
              </div>
            ))}
          {panel === "make" &&
            (busy && !made ? (
              <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Reading the page…</p>
            ) : made ? (
              <div className="space-y-3 text-sm">
                <p className="font-semibold">{made.title}</p>
                {made.summary && <p className="text-ink-700">{made.summary}</p>}
                <List title="Key points" items={made.keyPoints} />
                <List title="Definitions" items={made.definitions.map((d) => `${d.term} — ${d.meaning}`)} />
                <List title="Formulas" items={made.formulas} />
                <List title="Questions to think about" items={made.followUpQuestions} />
                {sectionId ? (
                  <div className="border-t border-slate-100 pt-3">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> Share with the class
                    </label>
                    <button type="button" onClick={keep} disabled={busy} className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-3 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save to My Notes
                    </button>
                  </div>
                ) : (
                  <p className="border-t border-slate-100 pt-3 text-xs text-slate-500">Pick a class above the board to keep these in My Notes.</p>
                )}
              </div>
            ) : null)}
        </div>
      )}
    </>
  );
}

function NotesList({
  sectionId,
  onOpen,
  busy,
}: {
  sectionId?: string | null;
  onOpen: (id: string, title: string) => void;
  busy: boolean;
}) {
  const q = useMyNotes(sectionId ? { sectionId } : undefined);
  const notes = (q.data ?? []).filter(
    (n) => n.file_type === "application/pdf" || n.file_type.startsWith("image/") || n.file_name.toLowerCase().endsWith(".pdf"),
  );
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading your notes…</p>;
  if (!notes.length) {
    return (
      <p className="text-sm text-slate-500">
        No PDF or picture notes{sectionId ? " for this class" : ""} yet. Upload them under My Notes; PDFs open a page at a time.
      </p>
    );
  }
  return (
    <ul className="space-y-1">
      {notes.map((n) => (
        <li key={n.id}>
          <button type="button" disabled={busy} onClick={() => onOpen(n.id, n.title)} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-slate-50 disabled:opacity-50">
            <FileText className="h-4 w-4 shrink-0 text-brand-600" />
            <span className="min-w-0 flex-1 truncate">{n.title}</span>
            <span className="shrink-0 text-[11px] uppercase text-slate-400">{n.file_type === "application/pdf" ? "PDF" : "Picture"}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
