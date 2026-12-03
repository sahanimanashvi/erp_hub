/** One page of the board: Excalidraw elements plus the pictures they show. */
export type BoardPage = {
  id: string;
  name: string;
  // Excalidraw's own element and file shapes; kept loose here so the protocol
  // does not depend on Excalidraw's internal type paths.
  elements: readonly any[];
  files: Record<string, any>;
};

/** The whole board: its pages and which one is showing. What the server keeps. */
export type BoardState = { v: 1; pages: BoardPage[]; current: string };

/**
 * What travels between the people in a class (topic "board").
 *
 *   els   — elements that changed on a page (a stroke, a moved shape)
 *   page  — the teacher turned to a page; the page list as it now is
 *   snap  — the whole board (a late joiner, or after a reload)
 *   files — pictures, sent once when added
 *   sync? — "send me the whole board" (a joiner asking the teacher)
 *   pen   — the teacher hands the pen to someone, or takes it back (null)
 *   ptr   — the laser pointer
 */
export type BoardMessage =
  | { t: "els"; p: string; e: any[] }
  | { t: "page"; p: string; pages: { id: string; name: string }[] }
  | { t: "snap"; s: BoardState }
  | { t: "files"; p: string; f: Record<string, any> }
  | { t: "sync?" }
  | { t: "pen"; to: string | null }
  | { t: "ptr"; x: number; y: number; p: string; on: boolean };

/** How the board talks to the rest of the class. The classroom provides one; a
 *  board used on its own (a projector in the room) has none. */
export interface BoardChannel {
  send(msg: BoardMessage, opts?: { to?: string[]; big?: boolean }): void;
  subscribe(handler: (msg: BoardMessage, from: string) => void): () => void;
}

export const newPage = (n: number): BoardPage => ({
  id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
  name: `Page ${n}`,
  elements: [],
  files: {},
});

export const emptyBoard = (): BoardState => {
  const p = newPage(1);
  return { v: 1, pages: [p], current: p.id };
};

/** A board as stored, checked enough that a bad one cannot break the screen. */
export function asBoard(raw: unknown): BoardState | null {
  const b = raw as BoardState | null;
  if (!b || !Array.isArray(b.pages) || !b.pages.length) return null;
  const pages = b.pages
    .filter((p) => p && typeof p.id === "string")
    .map((p, i) => ({
      id: p.id,
      name: typeof p.name === "string" ? p.name : `Page ${i + 1}`,
      elements: Array.isArray(p.elements) ? p.elements : [],
      files: p.files && typeof p.files === "object" ? p.files : {},
    }));
  if (!pages.length) return null;
  const current = pages.some((p) => p.id === b.current) ? b.current : pages[0]!.id;
  return { v: 1, pages, current };
}
