"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Sections, type Section } from "@/lib/sections";

/**
 * The editable page, live.
 *
 * One canvas for the whole editor — there is no "text mode" and no "layout
 * mode". Every region the templates annotated is typed into where it sits,
 * every block is dragged where it goes, and both happen on the same document at
 * the same time. The split that used to exist here was a storage boundary
 * (site-wide content vs. this page's blocks) wearing a mode's clothes; it is now
 * a *property* of each region, shown as its colour, and nothing else.
 *
 * The portal frames this **same-origin** (portal /site-canvas/* proxies to this
 * app), so it is driven by direct calls on ``window.__skolarCanvas`` rather than
 * postMessage. That is what lets a drag begun over the portal's block library
 * deliver real dragover events in here, which a cross-origin frame never does.
 *
 * The portal stays the authority: it owns the arrays that get saved and hands
 * them back through ``setSections``. This app holds a read-only preview token
 * and still cannot save anything itself.
 */

export type CanvasHandlers = {
  onInsert?: (type: string, index: number) => void;
  onReorder?: (from: number, to: number) => void;
  onRemove?: (id: string) => void;
  /** A block, a field inside one, or a site-wide field, was chosen. */
  onSelect?: (blockId: string | null, fieldKey?: string) => void;
  onText?: (key: string, value: string) => void;
  onImage?: (key: string, current: string) => void;
  onCounts?: (c: { texts: number; images: number }) => void;
};

export type CanvasApi = {
  setSections: (s: Section[]) => void;
  setSelected: (id: string | null) => void;
  setPreview: (on: boolean) => void;
  /** Which block types occupy a single-occupancy slot. From the catalogue, so
   *  the canvas never learns the word "hero". */
  setSlotTypes: (types: string[]) => void;
  beginDrag: (p: {
    type: string;
    defaults: Record<string, unknown>;
    name: string;
    /** Set for a slotted block. `taken` when the page already has one. */
    slot?: string | null;
    taken?: boolean;
  }) => void;
  endDrag: () => void;
  handlers: CanvasHandlers;
};

declare global {
  interface Window {
    __skolarCanvas?: CanvasApi;
  }
}

/** Scope lives in the key: a block's fields are addressed "sections.<id>.…". */
const BLOCK_PREFIX = "sections.";
const blockIdOf = (key: string) =>
  key.startsWith(BLOCK_PREFIX) ? (key.slice(BLOCK_PREFIX.length).split(".")[0] ?? null) : null;

const SITE = "8 145 178"; // teal — appears on every page
const PAGE = "124 58 237"; // violet — this page only
const REJECT = "225 29 72";

/** The id the previewed block renders under; never reaches the saved array. */
const GHOST_ID = "__skolar_ghost__";

type Zone = "inside" | "outside";
type Box = { top: number; left: number; width: number; height: number };
const sameBox = (a: Box | null, b: Box | null) =>
  a === b ||
  (!!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);

/** `<em>x</em>` round-trips as `*x*` — the CMS field's own emphasis syntax. */
function readText(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("em").forEach((em) => em.replaceWith(`*${em.textContent ?? ""}*`));
  return (clone.innerText ?? clone.textContent ?? "").replace(/ /g, " ").trim();
}

export function Canvas({ initial }: { initial: Section[] }) {
  const [sections, setSections] = useState<Section[]>(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [ghost, setGhost] = useState<Section | null>(null);
  const [ghostName, setGhostName] = useState("");
  const [zone, setZone] = useState<Zone | null>(null);
  const [slotBox, setSlotBox] = useState<Box | null>(null);
  const [ptr, setPtr] = useState<{ x: number; y: number } | null>(null);
  const [lifted, setLifted] = useState<number | null>(null);

  const [slotTypes, setSlotTypes] = useState<string[]>([]);
  /** The slot of the block currently being dragged, if it has one. */
  const [dragSlot, setDragSlot] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const dragging = useRef<{ type: string; name: string; slot?: string | null; taken?: boolean } | null>(null);
  const reordering = useRef<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const handlers = useRef<CanvasHandlers>({});

  const clearDrag = useCallback(() => {
    dragging.current = null;
    reordering.current = null;
    setDropAt(null);
    setGhost(null);
    setGhostName("");
    setZone(null);
    setSlotBox(null);
    setPtr(null);
    setLifted(null);
    setRefusal(null);
    setDragSlot(null);
  }, []);

  /* ── the API the portal drives this by ───────────────────────────────── */
  useEffect(() => {
    const api: CanvasApi = {
      setSections: (s) => setSections(s ?? []),
      setSelected: (id) => setSelected(id),
      setPreview: (on) => setPreview(on),
      setSlotTypes: (t) => setSlotTypes(t ?? []),
      beginDrag: (p) => {
        dragging.current = { type: p.type, name: p.name, slot: p.slot, taken: p.taken };
        setDragSlot(p.taken ? null : (p.slot ?? null));
        // Built once per drag, not per dragover: the content is fixed for the
        // whole gesture, and re-cloning it 60 times a second would remount the
        // preview's subtree on every pointer move.
        setGhost({ id: GHOST_ID, type: p.type, content: structuredClone(p.defaults ?? {}), visible: true });
        setGhostName(p.name || label(p.type));
      },
      endDrag: clearDrag,
      handlers: handlers.current,
    };
    window.__skolarCanvas = api;
    // Same-origin, so the portal is simply told rather than messaged.
    window.parent?.dispatchEvent(new CustomEvent("skolar:canvas-ready"));
    return () => {
      if (window.__skolarCanvas === api) delete window.__skolarCanvas;
    };
  }, [clearDrag]);

  /* ── inline editing, delegated ───────────────────────────────────────── */
  // Delegated rather than bound per region: the section list re-renders on every
  // drop and reorder, and re-walking 160 nodes to re-attach listeners each time
  // is both wasteful and easy to get wrong. contenteditable is set on the way in
  // and taken off on the way out, so the page is never left globally editable.
  useEffect(() => {
    const editableAt = (t: EventTarget | null) =>
      (t as HTMLElement)?.closest?.<HTMLElement>("[data-cms-key]") ?? null;

    const onClick = (e: MouseEvent) => {
      if (preview) return;
      const img = (e.target as HTMLElement)?.closest?.<HTMLElement>("[data-cms-image]");
      if (img) {
        e.preventDefault();
        e.stopPropagation();
        const key = img.dataset.cmsImage!;
        handlers.current.onSelect?.(blockIdOf(key), key);
        handlers.current.onImage?.(key, img.dataset.cmsImageValue ?? "");
        return;
      }
      const el = editableAt(e.target);
      if (!el) return;
      e.stopPropagation();
      const key = el.dataset.cmsKey!;
      if (el.getAttribute("contenteditable") !== "plaintext-only") {
        el.setAttribute("contenteditable", "plaintext-only");
        el.spellcheck = false;
        el.dataset.cmsWas = readText(el);
        el.focus();
      }
      handlers.current.onSelect?.(blockIdOf(key), key);
    };

    const onBlur = (e: FocusEvent) => {
      const el = editableAt(e.target);
      if (!el || !el.dataset.cmsKey) return;
      el.removeAttribute("contenteditable");
      const value = readText(el);
      if (value !== el.dataset.cmsWas) {
        el.dataset.cmsWas = value;
        handlers.current.onText?.(el.dataset.cmsKey, value);
      }
    };

    const onKey = (e: KeyboardEvent) => {
      const el = editableAt(e.target);
      if (!el) return;
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        el.blur();
      }
      if (e.key === "Escape") {
        el.textContent = el.dataset.cmsWas ?? "";
        el.blur();
      }
    };

    document.addEventListener("click", onClick, true);
    document.addEventListener("focusout", onBlur, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("focusout", onBlur, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [preview]);

  // Region counts, for the editor's status line. Recomputed when the page
  // changes shape, which is the only time the number can move.
  useEffect(() => {
    handlers.current.onCounts?.({
      texts: document.querySelectorAll("[data-cms-key]").length,
      images: document.querySelectorAll("[data-cms-image]").length,
    });
  }, [sections]);

  /* ── drop geometry ───────────────────────────────────────────────────── */
  /** Which gap the pointer is nearest, from the rendered blocks' own geometry. */
  const indexAt = useCallback((clientY: number) => {
    // Reads only committed blocks. The preview carries no data-block-index, and
    // that is load-bearing: it occupies the gap it was positioned into, so
    // measuring it would move the boundary that placed it and the preview would
    // oscillate between two gaps under a motionless cursor.
    const blocks = Array.from(wrapRef.current?.querySelectorAll<HTMLElement>("[data-block-index]") ?? []);
    for (const el of blocks) {
      const box = el.getBoundingClientRect();
      if (clientY < box.top + box.height / 2) return Number(el.dataset.blockIndex);
    }
    return blocks.length;
  }, []);

  /**
   * Is the pointer over the editable area?
   *
   * The template owns the masthead, nav, hero and footer and renders this canvas
   * into one slot between them, but the drag listeners are on `document` — the
   * whole frame. Without this test the drop line appears inside the slot while
   * the cursor is over the footer, promising a drop the page cannot take.
   */
  const zoneAt = useCallback((x: number, y: number): Zone => {
    const el = wrapRef.current;
    if (!el) return "outside";
    const b = el.getBoundingClientRect();
    return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom ? "inside" : "outside";
  }, []);

  const handleMove = useCallback(
    (x: number, y: number) => {
      // The page already has one of these. Refused for the whole gesture rather
      // than at the moment of release: a drop that silently does nothing reads
      // as a broken editor, and one that lands then vanishes reads as worse.
      if (dragging.current?.taken) {
        setZone("outside");
        setDropAt(null);
        setPtr({ x, y });
        const b0 = wrapRef.current?.getBoundingClientRect();
        setSlotBox((cur) => {
          const next = b0 ? { top: b0.top, left: b0.left, width: b0.width, height: b0.height } : null;
          return sameBox(cur, next) ? cur : next;
        });
        setRefusal("This page already has one");
        return;
      }
      // A slotted block has exactly one destination, so there is nowhere on the
      // page it *cannot* go. Refusing it over the template's own banner — the
      // one place a principal naturally aims a hero — said the banner was in the
      // way, when the banner is precisely what it replaces.
      if (dragging.current?.slot) {
        setZone("inside");
        setPtr(null);
        setSlotBox(null);
        setDropAt(0);
        return;
      }
      const where = zoneAt(x, y);
      setZone(where);
      if (where === "outside") {
        setDropAt(null);
        setPtr({ x, y });
        const b = wrapRef.current?.getBoundingClientRect();
        const next = b ? { top: b.top, left: b.left, width: b.width, height: b.height } : null;
        // Skip identical rects: this runs many times a second and the rejection
        // overlay is otherwise re-laid-out on every one of them.
        setSlotBox((cur) => (sameBox(cur, next) ? cur : next));
        return;
      }
      setPtr(null);
      setSlotBox(null);
      // A slotted block has exactly one legal position, so the indicator never
      // follows the pointer down the page — it stays where the block will go.
      setDropAt(dragging.current?.slot ? 0 : indexAt(y));
    },
    [zoneAt, indexAt],
  );

  const handleDrop = useCallback(
    (x: number, y: number) => {
      if (dragging.current?.taken) {
        clearDrag();
        return;
      }
      // Released anywhere at all is a valid drop for a slotted block, template
      // chrome included — its position never depended on the pointer.
      if (dragging.current?.slot) {
        handlers.current.onInsert?.(dragging.current.type, 0);
        clearDrag();
        return;
      }
      if (zoneAt(x, y) === "outside") {
        clearDrag();
        return;
      }
      const at = indexAt(y);
      if (reordering.current !== null) handlers.current.onReorder?.(reordering.current, at);
      else if (dragging.current !== null) handlers.current.onInsert?.(dragging.current.type, at);
      clearDrag();
    },
    [zoneAt, indexAt, clearDrag],
  );

  /**
   * Native drag events — for *both* kinds of drag now.
   *
   * A block reordered inside this frame always fired these. A block dragged in
   * from the portal's library did not, while the frame was cross-origin: Chrome
   * keeps a drag session in the renderer that began it, so no dragover ever
   * arrived and the portal had to cover the frame and relay coordinates. Now
   * that the frame is same-origin the browser delivers the real events, and both
   * paths run the same geometry with no relay and no overlay.
   */
  useEffect(() => {
    const active = () => reordering.current !== null || dragging.current !== null;
    const onOver = (e: DragEvent) => {
      if (!active()) return;
      e.preventDefault();
      if (e.dataTransfer)
        e.dataTransfer.dropEffect =
          zoneAt(e.clientX, e.clientY) === "inside" ? (reordering.current !== null ? "move" : "copy") : "none";
      handleMove(e.clientX, e.clientY);
    };
    const onDrop = (e: DragEvent) => {
      if (!active()) return;
      e.preventDefault();
      handleDrop(e.clientX, e.clientY);
    };
    const onLeave = (e: DragEvent) => {
      if (e.relatedTarget === null && active()) {
        setDropAt(null);
        setZone(null);
        setSlotBox(null);
        setPtr(null);
      }
    };
    document.addEventListener("dragover", onOver);
    document.addEventListener("drop", onDrop);
    document.addEventListener("dragleave", onLeave);
    return () => {
      document.removeEventListener("dragover", onOver);
      document.removeEventListener("drop", onDrop);
      document.removeEventListener("dragleave", onLeave);
    };
  }, [zoneAt, handleMove, handleDrop]);

  useEffect(() => {
    document.documentElement.classList.toggle("cv-viewing", preview);
    return () => document.documentElement.classList.remove("cv-viewing");
  }, [preview]);

  // The template draws the banner from the hero block, here as on the published
  // page, so there is no band for this component to hide. What it does own is
  // the moment *before* a hero exists: while one is being dragged in, the band
  // steps aside so the preview sits where the real banner will.
  useEffect(() => {
    document.documentElement.classList.toggle("cv-hero-incoming", !!dragSlot);
    return () => document.documentElement.classList.remove("cv-hero-incoming");
  }, [dragSlot]);

  // Bring the selection into view. "nearest" so a block chosen by clicking it on
  // the page — already under the pointer — does not jump; only a selection made
  // in the editor's layers list actually scrolls.
  useEffect(() => {
    if (!selected) return;
    const i = sections.findIndex((s) => s.id === selected);
    if (i < 0) return;
    document
      .querySelector<HTMLElement>(`[data-block-index="${i}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [selected, sections]);

  const previewBlock =
    ghost && zone === "inside" && dropAt !== null ? <GhostBlock sec={ghost} name={ghostName} /> : null;

  return (
    <div ref={wrapRef}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />

      {sections.length === 0 && !previewBlock && !preview && (
        <div className="cv-empty">
          <p>Drag a block from the left onto this page</p>
          <span>It will appear here straight away.</span>
        </div>
      )}

      {sections.map((sec, i) => (
        <div key={sec.id}>
          {dropAt === i && previewBlock}
          <div
            data-block-index={i}
            className={`cv-block ${selected === sec.id ? "is-selected" : ""} ${lifted === i ? "is-lifted" : ""}`}
            onClick={(e) => {
              // A click that landed on a field has already selected that field.
              if ((e.target as HTMLElement).closest("[data-cms-key],[data-cms-image]")) return;
              handlers.current.onSelect?.(sec.id);
            }}
          >
            <div className="cv-chrome">
              <span
                className="cv-handle"
                draggable={!slotTypes.includes(sec.type)}
                title={slotTypes.includes(sec.type) ? "Always at the top of the page" : "Drag to move"}
                onDragStart={(e) => {
                  reordering.current = i;
                  e.dataTransfer.effectAllowed = "move";
                  // The block itself is the preview when reordering — the
                  // content is already here, so nothing has to be sent.
                  setGhost(sec);
                  setGhostName(label(sec.type));
                  setLifted(i);
                }}
                onDragEnd={clearDrag}
              >
                ⠿
              </span>
              <span className="cv-name">{label(sec.type)}</span>
              {/* A slotted block has one legal position, so it gets no way to
                  leave it — offering arrows that refuse to work is worse than
                  offering none. */}
              {!slotTypes.includes(sec.type) && (
                <>
                  <button type="button" title="Move up"
                    onClick={(e) => { e.stopPropagation(); handlers.current.onReorder?.(i, i - 1); }}>↑</button>
                  <button type="button" title="Move down"
                    onClick={(e) => { e.stopPropagation(); handlers.current.onReorder?.(i, i + 2); }}>↓</button>
                </>
              )}
              <button type="button" title="Remove" className="cv-danger"
                onClick={(e) => { e.stopPropagation(); handlers.current.onRemove?.(sec.id); }}>✕</button>
            </div>
            {NO_FLOW.has(sec.type) ? (
              // A pop-up renders over the page, not in it, so on the canvas it
              // would be a zero-height block: impossible to point at, select or
              // delete. It gets a stand-in that occupies real space.
              <div className="cv-ghost">
                <b>{label(sec.type)}</b>
                <span>Appears over the page — not in the layout</span>
              </div>
            ) : (
              <Sections sections={[sec]} />
            )}
          </div>
        </div>
      ))}

      {dropAt === sections.length && previewBlock}
      {zone === "outside" && slotBox && (
        <Rejection box={slotBox} ptr={ptr} name={ghostName} reason={refusal} />
      )}
    </div>
  );
}

/**
 * The block being dragged, rendered where it would land.
 *
 * It is the real renderer, not a facsimile — the same component the published
 * page uses, inheriting the template's own styling through the theme variables.
 */
function GhostBlock({ sec, name }: { sec: Section; name: string }) {
  return (
    <div className="cv-preview" aria-hidden>
      <span className="cv-preview-tag">{name}</span>
      {NO_FLOW.has(sec.type) ? (
        <div className="cv-ghost">
          <b>{name}</b>
          <span>Appears over the page — position doesn&apos;t matter</span>
        </div>
      ) : (
        <Sections sections={[{ ...sec, id: GHOST_ID, visible: true }]} />
      )}
    </div>
  );
}

/** Everything outside the editable slot, greyed out in rose. */
function Rejection({
  box, ptr, name, reason,
}: {
  box: Box; ptr: { x: number; y: number } | null; name: string; reason?: string | null;
}) {
  const bottom = box.top + box.height;
  const right = box.left + box.width;
  return (
    <div className="cv-reject" aria-hidden>
      <div className="cv-veil" style={{ top: 0, left: 0, right: 0, height: Math.max(0, box.top) }} />
      <div className="cv-veil" style={{ top: bottom, left: 0, right: 0, bottom: 0 }} />
      <div className="cv-veil" style={{ top: box.top, left: 0, width: Math.max(0, box.left), height: box.height }} />
      <div className="cv-veil" style={{ top: box.top, left: right, right: 0, height: box.height }} />
      <div className="cv-target" style={{ top: box.top, left: box.left, width: box.width, height: box.height }} />
      {ptr && (
        <span className="cv-reject-tag" style={{ top: ptr.y, left: ptr.x }}>
          {reason ? `${name || "This block"} — ${reason}` : name ? `${name} can't go here` : "Can't drop here"}
          <em>
            {reason
              ? "Delete the one on the page, or change its style in the panel on the right"
              : "Part of the template — drop inside the outlined area"}
          </em>
        </span>
      )}
    </div>
  );
}

const LABELS: Record<string, string> = {
  rich_text: "Text", carousel: "Carousel", notice_board: "Notice board",
  table: "Table", stats: "Key figures", cards: "Cards", gallery: "Photo gallery",
  faq: "Questions & answers", cta: "Call to action", video: "Video",
  popup: "Pop-up notice", contact: "Contact & enquiry", map: "Location map",
  hero: "Hero",
};
const label = (t: string) => LABELS[t] ?? t;

/** Blocks that render over the page rather than in it. */
const NO_FLOW = new Set(["popup"]);

const CSS = `
/* ---- editable regions -------------------------------------------------- */
/* Only outline and background — never position, display or size. Templates
   position their own elements (the Early Years photo stack is absolutely placed
   and rotated), and a layer that sets position:relative on them silently
   reflows the design it is supposed to be showing.

   The two colours are the two scopes, and they are the whole of what used to be
   a mode switch: teal appears on every page, violet only on this one. */
[data-cms-key], [data-cms-image] {
  outline: 1.5px dashed transparent; outline-offset: 3px; border-radius: 2px;
  transition: outline-color .13s, background-color .13s;
}
[data-cms-key] { cursor: text; }
[data-cms-image] { cursor: pointer; }

[data-cms-key]:not([data-cms-key^="sections."]):hover,
[data-cms-image]:not([data-cms-image^="sections."]):hover {
  outline-color: rgb(${SITE} / .85); background-color: rgb(${SITE} / .08);
}
[data-cms-key^="sections."]:hover, [data-cms-image^="sections."]:hover {
  outline-color: rgb(${PAGE} / .85); background-color: rgb(${PAGE} / .07);
}
[data-cms-key]:focus {
  outline: 2px solid rgb(79 70 229); outline-offset: 3px;
  background-color: rgb(79 70 229 / .07);
}

/* Links and buttons would navigate the frame away mid-edit. */
a, button { pointer-events: none; }
.cv-chrome, .cv-chrome * { pointer-events: auto; }

/* ---- preview: the page as a visitor sees it ---------------------------- */
/* "cv-viewing", not "cv-preview": the latter is the drag ghost's class, and
   putting it on <html> handed the whole document the ghost's own opacity,
   dashed outline and pointer-events:none. */
.cv-viewing [data-cms-key], .cv-viewing [data-cms-image] { outline: 0 !important; background: none !important; cursor: auto; }
.cv-viewing .cv-chrome, .cv-viewing .cv-empty { display: none !important; }
.cv-viewing .cv-block { outline: 0 !important; }
.cv-viewing a, .cv-viewing button { pointer-events: auto; }

/* The template's own band, while a hero is being dragged in to replace it. */
.cv-hero-incoming .hero { display: none !important; }

/* ---- blocks ------------------------------------------------------------ */
.cv-block { position: relative; outline: 1.5px solid transparent; outline-offset: -1px;
  transition: outline-color 120ms cubic-bezier(0.23,1,0.32,1),
              opacity 120ms cubic-bezier(0.23,1,0.32,1); }
.cv-block:hover { outline-color: rgb(${PAGE} / .45); }
.cv-block.is-selected { outline-color: rgb(${PAGE}); outline-width: 2px; }
/* The block being dragged, still in its old place: present enough to keep the
   page's shape readable, faint enough that the preview is the live one. */
.cv-block.is-lifted { opacity: .3; }

.cv-chrome {
  position: absolute; top: 6px; right: 6px; z-index: 40;
  display: flex; align-items: center; gap: 2px;
  padding: 4px 5px; border-radius: 8px;
  background: rgb(${PAGE}); color: #fff;
  font: 600 11px/1 ui-sans-serif, system-ui, sans-serif;
  opacity: 0; transform: translateY(-2px);
  transition: opacity 120ms cubic-bezier(0.23,1,0.32,1),
              transform 120ms cubic-bezier(0.23,1,0.32,1);
  pointer-events: none;
  box-shadow: 0 2px 8px rgb(${PAGE} / .3);
}
.cv-block:hover .cv-chrome, .cv-block.is-selected .cv-chrome {
  opacity: 1; transform: translateY(0); pointer-events: auto;
}
.cv-handle { cursor: grab; opacity: .75; padding: 0 4px; font-size: 13px; }
.cv-handle:active { cursor: grabbing; }
.cv-name { padding: 0 8px 0 2px; letter-spacing: .02em; opacity: .95; }
.cv-chrome button {
  width: 22px; height: 22px; border: 0; border-radius: 6px; cursor: pointer;
  background: rgb(255 255 255 / .16); color: #fff; font-size: 12px; line-height: 1;
  transition: background 120ms ease, transform 120ms cubic-bezier(0.23,1,0.32,1);
}
.cv-chrome button:hover { background: rgb(255 255 255 / .3); }
.cv-chrome button:active { transform: scale(0.94); }
.cv-chrome .cv-danger:hover { background: #E11D48; }

/* ---- the block under the cursor, where it would land ------------------- */
/* Held back from full opacity so it reads as proposed rather than placed.
   Nothing here may affect layout: the preview's height is the gap the real
   block will occupy, so a margin or scale would make the promise inaccurate. */
.cv-preview {
  position: relative; opacity: .72;
  outline: 2px dashed rgb(${PAGE}); outline-offset: -2px;
  background: rgb(${PAGE} / .04);
  pointer-events: none;
}
.cv-preview-tag {
  position: absolute; top: 8px; left: 8px; z-index: 41;
  display: inline-flex; align-items: center;
  padding: 4px 9px; border-radius: 999px;
  background: rgb(${PAGE}); color: #fff;
  font: 600 11px/1 ui-sans-serif, system-ui, sans-serif;
  letter-spacing: .02em; white-space: nowrap;
  box-shadow: 0 1px 3px rgb(0 0 0 / .18);
}

/* ---- pointer is over template chrome ----------------------------------- */
.cv-reject { position: fixed; inset: 0; z-index: 60; pointer-events: none; }
.cv-veil { position: absolute; background: rgb(${REJECT} / .07); }
.cv-target { position: absolute; outline: 2px dashed rgb(${PAGE} / .8); outline-offset: -2px; border-radius: 3px; }
.cv-reject-tag {
  position: absolute; transform: translate(14px, 14px); display: block;
  padding: 6px 10px; border-radius: 7px; max-width: 260px;
  background: #101114; color: #fff;
  font: 600 11.5px/1.3 ui-sans-serif, system-ui, sans-serif;
  box-shadow: 0 2px 10px rgb(0 0 0 / .25);
}
.cv-reject-tag em { display: block; font-style: normal; font-weight: 500; opacity: .6; margin-top: 2px; }

/* ---- empty page -------------------------------------------------------- */
.cv-empty {
  padding: 64px 24px; text-align: center;
  font: 500 14px/1.5 ui-sans-serif, system-ui, sans-serif; color: #64748b;
}
.cv-empty p { margin: 0 0 4px; font-weight: 650; color: #334155; }
.cv-empty span { font-size: 12.5px; opacity: .8; }

.cv-ghost {
  padding: 22px; text-align: center; border: 1.5px dashed rgb(${PAGE} / .45);
  border-radius: 10px; margin: 10px;
  font: 500 12.5px/1.5 ui-sans-serif, system-ui, sans-serif; color: #64748b;
}
.cv-ghost b { display: block; font-weight: 700; color: #334155; margin-bottom: 2px; }
`;
