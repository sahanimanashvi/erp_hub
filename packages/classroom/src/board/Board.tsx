"use client";

/**
 * The teaching board: Excalidraw, with pages, shared live with the class.
 *
 * The same board runs three ways:
 *   - on its own (a projector in the room): no channel, the teacher just draws;
 *   - the teacher's board in a live class: every change goes out as it is made;
 *   - a student's view: follows the teacher's page, read-only until the teacher
 *     hands them the pen.
 *
 * Changes travel as the elements that changed, never the whole scene: each
 * Excalidraw element carries a version, the board remembers the last version
 * it sent or received for each one, and anything newer is sent. Incoming
 * elements are merged with Excalidraw's own reconcileElements, the way its
 * collaboration mode does it, so two people drawing at once both keep their
 * strokes. A late joiner asks for the whole board once ("sync?").
 *
 * Load this client-only (next/dynamic with ssr: false): Excalidraw needs a DOM.
 */

import "@excalidraw/excalidraw/index.css";

import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  exportToBlob,
  reconcileElements,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { ChevronLeft, ChevronRight, Maximize, Plus, X } from "lucide-react";
import { type MutableRefObject, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { imageToPicture, type PagePicture, pdfToPictures } from "./pdf";
import { asBoard, type BoardChannel, type BoardMessage, type BoardPage, type BoardState, emptyBoard, newPage } from "./types";

export type BoardHandle = {
  getState(): BoardState;
  setState(s: BoardState): void;
  /** Add pictures as new pages (a PDF's pages, a photo); returns how many. */
  addPictures(pics: PagePicture[], name: string): number;
  /** Open a PDF or picture onto new pages. */
  importFile(file: Blob, name: string): Promise<number>;
  /** The page as a PNG (the current one when no id is given). */
  pagePng(pageId?: string): Promise<Blob | null>;
  /** Just what is selected, as a PNG — for "explain this". */
  selectionPng(): Promise<Blob | null>;
  /** Every page that has something on it, as PNGs in order. */
  allPagesPng(): Promise<Blob[]>;
};

type Props = {
  initial?: BoardState | null;
  canEdit: boolean;
  /** The teacher: turns pages for everyone and answers "sync?". */
  isHost: boolean;
  channel?: BoardChannel | null;
  /** Called with the whole board a moment after it stops changing. */
  onChange?: (s: BoardState) => void;
  /** Extra buttons at the end of the page bar. */
  toolbar?: ReactNode;
  /** false: no page bar or menus — the recording layout. */
  chrome?: boolean;
  apiRef?: MutableRefObject<BoardHandle | null>;
  className?: string;
};

const NEVER = CaptureUpdateAction.NEVER;

function pageFiles(elements: readonly any[], all: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const el of elements) {
    if (el.type === "image" && el.fileId && !el.isDeleted && all[el.fileId]) out[el.fileId] = all[el.fileId];
  }
  return out;
}

/** Merge elements into a stored page (not on screen) by version. */
function mergeInto(page: BoardPage, incoming: any[]): BoardPage {
  const byId = new Map(page.elements.map((e) => [e.id, e]));
  for (const e of incoming) {
    const have = byId.get(e.id);
    if (!have || have.version < e.version || (have.version === e.version && have.versionNonce > e.versionNonce)) {
      byId.set(e.id, e);
    }
  }
  return { ...page, elements: [...byId.values()] };
}

export function Board({
  initial,
  canEdit,
  isHost,
  channel,
  onChange,
  toolbar,
  chrome = true,
  apiRef,
  className,
}: Props) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const state = useRef<BoardState>(asBoard(initial) ?? emptyBoard());
  const [pages, setPages] = useState(() => state.current.pages.map(({ id, name }) => ({ id, name })));
  const [current, setCurrent] = useState(state.current.current);
  // The last version of each element this board sent or received, and the
  // pictures already sent — what is newer than this is what goes out.
  const seen = useRef(new Map<string, number>());
  const sentFiles = useRef(new Set<string>());
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const collaborators = useRef(new Map<string, any>());
  const live = useRef({ canEdit, isHost, channel, onChange });
  live.current = { canEdit, isHost, channel, onChange };
  // What arrives before Excalidraw is ready waits here rather than being lost:
  // a late joiner's first message is usually the whole board.
  const queue = useRef<[BoardMessage, string][]>([]);
  const handler = useRef<((msg: BoardMessage, from: string) => void) | null>(null);
  // The starting page goes in as Excalidraw's own initial data. Setting it with
  // updateScene once the API appears is too early: Excalidraw loads its initial
  // data after that, and would replace the scene with an empty one.
  const [initialData] = useState(() => {
    const page = state.current.pages.find((p) => p.id === state.current.current)!;
    return {
      elements: page.elements as any,
      files: page.files as any,
      appState: { viewBackgroundColor: "#ffffff", currentItemStrokeWidth: 2 },
      scrollToContent: page.elements.some((e) => !e.isDeleted),
    };
  });

  const markSeen = (els: readonly any[]) => {
    for (const e of els) {
      const v = seen.current.get(e.id);
      if (v === undefined || v < e.version) seen.current.set(e.id, e.version);
    }
  };

  const syncPagesList = () => setPages(state.current.pages.map(({ id, name }) => ({ id, name })));

  /** Copy what is on screen into the stored page. */
  const flush = useCallback(() => {
    if (!api) return;
    const els = api.getSceneElementsIncludingDeleted();
    state.current = {
      ...state.current,
      pages: state.current.pages.map((p) =>
        p.id === state.current.current ? { ...p, elements: els, files: pageFiles(els, api.getFiles()) } : p,
      ),
    };
  }, [api]);

  /** Send what changed on the current page since last time. */
  const push = useCallback(() => {
    const { canEdit: edit, channel: ch } = live.current;
    if (!api || !edit || !ch) return;
    const p = state.current.current;
    const els = api.getSceneElementsIncludingDeleted();
    const changed = els.filter((e) => (seen.current.get(e.id) ?? -1) < e.version);
    const files = api.getFiles();
    const fresh: Record<string, any> = {};
    for (const e of els) {
      if (e.type === "image" && (e as any).fileId && files[(e as any).fileId] && !sentFiles.current.has((e as any).fileId)) {
        fresh[(e as any).fileId] = files[(e as any).fileId];
      }
    }
    if (Object.keys(fresh).length) {
      ch.send({ t: "files", p, f: fresh }, { big: true });
      Object.keys(fresh).forEach((id) => sentFiles.current.add(id));
    }
    if (changed.length) {
      ch.send({ t: "els", p, e: changed as any[] }, { big: changed.length > 40 });
      markSeen(changed);
    }
  }, [api]);

  const scheduleSave = () => {
    if (!live.current.onChange) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      flush();
      live.current.onChange?.(state.current);
    }, 2000);
  };

  /** Show a page. The teacher's turn is everyone's turn. */
  const show = useCallback(
    (id: string, announce: boolean) => {
      if (!api) return;
      push();
      flush();
      const page = state.current.pages.find((p) => p.id === id);
      if (!page) return;
      state.current = { ...state.current, current: id };
      markSeen(page.elements);
      Object.keys(page.files).forEach((f) => sentFiles.current.add(f));
      const files = Object.values(page.files);
      if (files.length) api.addFiles(files as any);
      api.updateScene({ elements: page.elements as any, captureUpdate: NEVER });
      api.history.clear();
      if (page.elements.some((e) => !e.isDeleted)) {
        api.scrollToContent(undefined, { fitToContent: true, animate: false });
      }
      setCurrent(id);
      if (announce && live.current.isHost && live.current.channel) {
        live.current.channel.send({ t: "page", p: id, pages: state.current.pages.map(({ id: i, name }) => ({ id: i, name })) });
      }
      scheduleSave();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, flush, push],
  );

  const replace = useCallback(
    (s: BoardState) => {
      const b = asBoard(s);
      if (!b || !api) return;
      state.current = b;
      for (const p of b.pages) {
        markSeen(p.elements);
        Object.keys(p.files).forEach((f) => sentFiles.current.add(f));
      }
      syncPagesList();
      const page = b.pages.find((p) => p.id === b.current)!;
      const files = b.pages.flatMap((p) => Object.values(p.files));
      if (files.length) api.addFiles(files as any);
      api.updateScene({ elements: page.elements as any, captureUpdate: NEVER });
      api.history.clear();
      if (page.elements.some((e) => !e.isDeleted)) api.scrollToContent(undefined, { fitToContent: true, animate: false });
      setCurrent(b.current);
    },
    [api],
  );

  // Once Excalidraw is ready: what the starting board already holds counts as
  // seen (so it is not sent again), then anything that arrived meanwhile.
  useEffect(() => {
    if (!api) return;
    for (const p of state.current.pages) {
      markSeen(p.elements);
      Object.keys(p.files).forEach((f) => sentFiles.current.add(f));
    }
    const waiting = queue.current;
    queue.current = [];
    waiting.forEach(([m, f]) => handler.current?.(m, f));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  // A joiner (not the teacher) asks for the board as it is right now. The
  // teacher also sends it to everyone who joins, in case this is lost.
  useEffect(() => {
    if (api && channel && !isHost) channel.send({ t: "sync?" });
  }, [api, channel, isHost]);

  // What the rest of the class sends.
  useEffect(() => {
    if (!channel) return;
    return channel.subscribe((msg: BoardMessage, from: string) => {
      if (!handler.current) queue.current.push([msg, from]);
      else handler.current(msg, from);
    });
  }, [channel]);

  handler.current = !api
    ? null
    : (msg: BoardMessage, from: string) => {
      switch (msg.t) {
        case "els": {
          markSeen(msg.e);
          if (msg.p === state.current.current) {
            const merged = reconcileElements(
              api.getSceneElementsIncludingDeleted(),
              msg.e as any,
              api.getAppState(),
            );
            api.updateScene({ elements: merged as any, captureUpdate: NEVER });
          } else {
            const has = state.current.pages.some((p) => p.id === msg.p);
            const pagesNow = has ? state.current.pages : [...state.current.pages, { ...newPage(state.current.pages.length + 1), id: msg.p }];
            state.current = { ...state.current, pages: pagesNow.map((p) => (p.id === msg.p ? mergeInto(p, msg.e) : p)) };
            if (!has) syncPagesList();
          }
          scheduleSave();
          break;
        }
        case "files": {
          Object.keys(msg.f).forEach((id) => sentFiles.current.add(id));
          api.addFiles(Object.values(msg.f) as any);
          state.current = {
            ...state.current,
            pages: state.current.pages.map((p) => (p.id === msg.p ? { ...p, files: { ...p.files, ...msg.f } } : p)),
          };
          break;
        }
        case "page": {
          flush();
          const known = new Map(state.current.pages.map((p) => [p.id, p]));
          state.current = {
            ...state.current,
            pages: msg.pages.map((m, i) => ({ ...(known.get(m.id) ?? { ...newPage(i + 1), id: m.id }), name: m.name })),
          };
          syncPagesList();
          if (!live.current.isHost) show(msg.p, false);
          break;
        }
        case "snap":
          replace(msg.s);
          break;
        case "sync?":
          if (live.current.isHost && live.current.channel) {
            flush();
            live.current.channel.send({ t: "snap", s: state.current }, { to: [from], big: true });
          }
          break;
        case "ptr": {
          if (msg.on && msg.p === state.current.current) {
            collaborators.current.set(from, { pointer: { x: msg.x, y: msg.y, tool: "laser" }, button: "down", username: "" });
          } else {
            collaborators.current.delete(from);
          }
          api.updateScene({ collaborators: new Map(collaborators.current) as any, captureUpdate: NEVER });
          break;
        }
      }
    };

  const addPage = () => {
    if (!api) return;
    flush();
    const p = newPage(state.current.pages.length + 1);
    state.current = { ...state.current, pages: [...state.current.pages, p] };
    syncPagesList();
    show(p.id, true);
  };

  const removePage = (id: string) => {
    if (state.current.pages.length < 2) return;
    flush();
    const idx = state.current.pages.findIndex((p) => p.id === id);
    const rest = state.current.pages.filter((p) => p.id !== id);
    state.current = { ...state.current, pages: rest };
    syncPagesList();
    const next = id === state.current.current ? (rest[Math.max(0, idx - 1)] ?? rest[0]!).id : state.current.current;
    show(next, true);
  };

  const exportPage = useCallback(
    async (page: BoardPage | undefined, only?: readonly any[]) => {
      if (!api || !page) return null;
      const els = (only ?? page.elements).filter((e) => !e.isDeleted);
      if (!els.length) return null;
      return exportToBlob({
        elements: els as any,
        files: { ...api.getFiles(), ...page.files } as any,
        mimeType: "image/png",
        exportPadding: 24,
        appState: { exportBackground: true, viewBackgroundColor: "#ffffff" } as any,
        maxWidthOrHeight: 2400,
      });
    },
    [api],
  );

  const addPictures = useCallback(
    (pics: PagePicture[], name: string) => {
      if (!api || !pics.length) return 0;
      push();
      flush();
      const made: BoardPage[] = [];
      for (const [i, pic] of pics.entries()) {
        const fileId = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        const file = { id: fileId, dataURL: pic.dataURL, mimeType: pic.dataURL.slice(5, pic.dataURL.indexOf(";")), created: Date.now() };
        const width = 1000;
        const [el] = convertToExcalidrawElements([
          { type: "image", fileId: fileId as any, x: 0, y: 0, width, height: Math.round((width * pic.height) / pic.width), locked: true } as any,
        ]);
        const base = newPage(state.current.pages.length + made.length + 1);
        made.push({
          ...base,
          name: pics.length > 1 ? `${name} ${i + 1}` : name,
          elements: [el],
          files: { [fileId]: file },
        });
      }
      state.current = { ...state.current, pages: [...state.current.pages, ...made] };
      syncPagesList();
      const ch = live.current.channel;
      if (ch && live.current.isHost) {
        ch.send({ t: "page", p: state.current.current, pages: state.current.pages.map(({ id, name: n }) => ({ id, name: n })) });
        for (const p of made) {
          ch.send({ t: "files", p: p.id, f: p.files }, { big: true });
          ch.send({ t: "els", p: p.id, e: p.elements as any[] });
          markSeen(p.elements);
          Object.keys(p.files).forEach((f) => sentFiles.current.add(f));
        }
      }
      show(made[0]!.id, true);
      return made.length;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, flush, push, show],
  );

  useEffect(() => {
    if (!apiRef) return;
    apiRef.current = {
      getState: () => {
        flush();
        return state.current;
      },
      setState: (s) => replace(s),
      addPictures,
      importFile: async (file, name) => {
        const pics =
          file.type === "application/pdf" || name.toLowerCase().endsWith(".pdf")
            ? await pdfToPictures(await file.arrayBuffer())
            : [await imageToPicture(file)];
        return addPictures(pics, name.replace(/\.[a-z0-9]+$/i, ""));
      },
      pagePng: async (pageId) => {
        flush();
        return exportPage(state.current.pages.find((p) => p.id === (pageId ?? state.current.current)));
      },
      selectionPng: async () => {
        if (!api) return null;
        const ids = api.getAppState().selectedElementIds || {};
        const sel = api.getSceneElements().filter((e) => ids[e.id]);
        if (!sel.length) return null;
        flush();
        return exportPage(state.current.pages.find((p) => p.id === state.current.current), sel);
      },
      allPagesPng: async () => {
        flush();
        const out: Blob[] = [];
        for (const p of state.current.pages) {
          const b = await exportPage(p);
          if (b) out.push(b);
        }
        return out;
      },
    };
  }, [apiRef, api, flush, replace, addPictures, exportPage]);

  useEffect(
    () => () => {
      if (pushTimer.current) clearTimeout(pushTimer.current);
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    [],
  );

  const idx = pages.findIndex((p) => p.id === current);
  const turn = (d: number) => {
    const next = pages[idx + d];
    if (next) show(next.id, true);
  };

  return (
    <div className={`relative flex h-full min-h-0 flex-col bg-white ${className ?? ""}`}>
      {chrome && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 px-2 py-1.5">
          {isHost ? (
            <>
              <button type="button" onClick={() => turn(-1)} disabled={idx <= 0} className="grid h-8 w-8 place-items-center rounded-lg text-slate-600 hover:bg-white disabled:opacity-30" aria-label="Previous page">
                <ChevronLeft className="h-4 w-4" />
              </button>
              {pages.map((p) => (
                <span key={p.id} className={`group inline-flex shrink-0 items-center rounded-lg text-xs font-semibold ${p.id === current ? "bg-white text-ink-900 shadow-sm ring-1 ring-slate-200" : "text-slate-500 hover:bg-white"}`}>
                  <button type="button" onClick={() => show(p.id, true)} className="max-w-[10rem] truncate px-2.5 py-1.5">{p.name}</button>
                  {pages.length > 1 && p.id === current && (
                    <button type="button" onClick={() => removePage(p.id)} className="mr-1 rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label={`Remove ${p.name}`}>
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
              <button type="button" onClick={() => turn(1)} disabled={idx >= pages.length - 1} className="grid h-8 w-8 place-items-center rounded-lg text-slate-600 hover:bg-white disabled:opacity-30" aria-label="Next page">
                <ChevronRight className="h-4 w-4" />
              </button>
              <button type="button" onClick={addPage} className="ml-1 inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-brand-700 hover:bg-white">
                <Plus className="h-3.5 w-3.5" /> Page
              </button>
            </>
          ) : (
            <span className="px-2 text-xs font-semibold text-slate-600">
              {pages[idx]?.name ?? "Board"} <span className="font-normal text-slate-400">· {idx + 1} of {pages.length}</span>
            </span>
          )}
          <button type="button" onClick={() => api?.scrollToContent(undefined, { fitToContent: true })} className="ml-auto inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-slate-600 hover:bg-white" title="Fit the page on screen">
            <Maximize className="h-3.5 w-3.5" /> Fit
          </button>
          {toolbar}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <Excalidraw
          excalidrawAPI={setApi}
          viewModeEnabled={!canEdit}
          zenModeEnabled={!chrome}
          gridModeEnabled={false}
          detectScroll={false}
          handleKeyboardGlobally={false}
          initialData={initialData}
          UIOptions={{
            canvasActions: {
              loadScene: false,
              saveToActiveFile: false,
              export: false,
              saveAsImage: canEdit,
              toggleTheme: false,
              clearCanvas: canEdit,
              changeViewBackgroundColor: canEdit,
            },
            tools: { image: canEdit },
          }}
          onChange={() => {
            if (!live.current.canEdit) return;
            if (!pushTimer.current) {
              pushTimer.current = setTimeout(() => {
                pushTimer.current = null;
                push();
              }, 60);
            }
            scheduleSave();
          }}
          onPointerUpdate={({ pointer, button }) => {
            const { canEdit: edit, channel: ch } = live.current;
            if (!edit || !ch || !api) return;
            if (api.getAppState().activeTool.type !== "laser") return;
            ch.send({ t: "ptr", x: pointer.x, y: pointer.y, p: state.current.current, on: button === "down" });
          }}
        />
      </div>
    </div>
  );
}

export default Board;
