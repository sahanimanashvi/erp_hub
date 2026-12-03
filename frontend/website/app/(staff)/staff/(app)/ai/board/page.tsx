"use client";

/**
 * Smart Board — the teaching board, for the classroom projector or a live class.
 *
 * The same board the live classroom runs: pages, pen and shapes, notes opened
 * onto it a page at a time, and the AI (explain a selection, make notes of a
 * page) where the school's plan includes it. It keeps itself in this browser
 * between visits, goes to My Notes as a PDF, and "Go live with this board"
 * starts a live class for the chosen class with the board as it stands.
 */

import dynamic from "next/dynamic";
import Link from "@staff/link";
import { useRouter } from "@staff/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@skolar/api";
import type { BoardHandle, BoardState } from "@skolar/classroom";
import { Circle, Loader2, MonitorPlay, Save } from "lucide-react";
import { Toast, useToast } from "@staff/components/actions";
import { ClassSubjectPicker, type Scope } from "@staff/components/ai-kit";
import { BoardTools } from "@staff/components/board-tools";

const Board = dynamic(() => import("@skolar/classroom").then((m) => m.Board), {
  ssr: false,
  loading: () => (
    <div className="grid h-full place-items-center">
      <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
    </div>
  ),
});

const KEY = "skolar.smart-board";

function loadSaved(): BoardState | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as BoardState) : null;
  } catch {
    return null;
  }
}

export default function SmartBoardPage() {
  const router = useRouter();
  const [toast, notify] = useToast();
  const board = useRef<BoardHandle | null>(null);
  const [initial, setInitial] = useState<BoardState | null | undefined>(undefined);
  const [scope, setScope] = useState<Scope>({ sectionId: "", subjectId: "" });
  const [busy, setBusy] = useState<"save" | "live" | null>(null);

  // Read after mount: localStorage is not there during the server render.
  useEffect(() => setInitial(loadSaved()), []);

  const keep = (s: BoardState) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      // Over the browser's storage allowance (large pictures): the board still
      // works, it just won't be here after a reload. Save it to My Notes instead.
    }
  };

  async function saveToNotes() {
    if (!scope.sectionId) return notify("Choose the class to keep it for.");
    setBusy("save");
    try {
      const { picturesToPdf } = await import("@skolar/classroom");
      const pngs = (await board.current?.allPagesPng()) ?? [];
      if (!pngs.length) return notify("The board is empty.");
      const pdf = await picturesToPdf(pngs);
      const b64 = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onerror = () => rej(new Error("Could not read the board."));
        r.onload = () => res(String(r.result).split(",")[1] ?? "");
        r.readAsDataURL(pdf);
      });
      const title = `Board, ${new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}`;
      await api.createCourseMaterial({
        section_id: scope.sectionId,
        subject_id: scope.subjectId || null,
        title,
        category: "note",
        visible_to_students: false,
        file_name: `${title}.pdf`,
        file_type: "application/pdf",
        file_size: pdf.size,
        file_data: b64,
      });
      notify("Saved to My Notes (not shared with the class yet).");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save the board.");
    } finally {
      setBusy(null);
    }
  }

  async function goLive() {
    if (!scope.sectionId) return notify("Choose the class to teach.");
    setBusy("live");
    try {
      const row = await api.goLive({ section_id: scope.sectionId, subject_id: scope.subjectId || null });
      const s = board.current?.getState();
      if (s) await api.saveClassBoard(row.id, s).catch(() => {});
      router.push(`/online-class/live/${row.id}`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't start the class.");
      setBusy(null);
    }
  }

  return (
    <div className="flex h-[calc(100dvh-8rem)] min-h-[32rem] flex-col">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-ink-900">
            <MonitorPlay className="h-6 w-6 text-brand-600" /> Smart Board
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Teach on the board in class, open your notes on it a page at a time, or take it into a live class.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-[28rem] max-w-full">
            <ClassSubjectPicker value={scope} onChange={setScope} requireSubject={false} />
          </div>
          <button type="button" onClick={saveToNotes} disabled={!!busy} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save to My Notes
          </button>
          <button type="button" onClick={goLive} disabled={!!busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60">
            {busy === "live" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Circle className="h-3.5 w-3.5 fill-current" />} Go live with this board
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-soft">
        {initial !== undefined && (
          <Board
            initial={initial}
            canEdit
            isHost
            onChange={keep}
            apiRef={board}
            toolbar={<BoardTools board={board} sectionId={scope.sectionId || null} subjectId={scope.subjectId || null} notify={notify} />}
          />
        )}
      </div>
      <p className="mt-2 text-xs text-slate-400">
        Kept in this browser between visits. <Link href="/online-class/schedule" className="font-semibold text-brand-600 hover:underline">Online Class</Link> schedules classes ahead.
      </p>
      <Toast message={toast} />
    </div>
  );
}
