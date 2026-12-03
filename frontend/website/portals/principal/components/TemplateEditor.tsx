"use client";

/**
 * A word-processor editor for a document template (Principal BUG-122).
 *
 * A template is HTML with {{placeholders}} the server's renderer fills in
 * (skolar_common/doc_render.py). Schools were asked to type that HTML and those
 * placeholders by hand. Here they type text, make it bold or centre it, add the
 * school's logo, and drop in a field such as "Student's name" from a button;
 * what is saved is still the same HTML with the same {{placeholders}}, so the
 * renderer, the versions and every document already issued are untouched.
 *
 * How the HTML survives being edited in the browser:
 *
 *  - Every {{…}} outside a tag is turned into an HTML comment before the markup
 *    is parsed. The parser keeps a comment exactly where it is, even between
 *    two table rows, where it would move plain text out of the table: the
 *    built-in layouts wrap rows in {{#if}}…{{/if}}, and a naive editor would
 *    have torn those blocks apart.
 *  - A value in running text ({{student.name}}) is then shown as a chip with its
 *    label ("Student's name"), which cannot be typed into, only deleted whole.
 *    Blocks ({{#if}}, {{#each}}, {{/if}}) stay invisible comments: they are
 *    kept as they are, and changed only in the Advanced (code) view.
 *  - An image whose address is a variable (the logo) shows a placeholder.
 *  - On every change the editor is written back to HTML, comments and chips
 *    becoming their {{…}} again.
 *
 * Before a layout is opened here it is checked: one with scripts, event
 * handlers or embedded pages is not loaded into the page, and one whose
 * {{…}} would not come back the same after the round trip is left to the
 * Advanced view, with the reason said. Nothing is ever saved half-converted.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ImagePlus, Italic, List, ListOrdered,
  Minus, Plus, Redo2, Search, Underline, Undo2, X,
} from "lucide-react";

export type TemplateVariable = { path: string; label: string; example: string; repeated: boolean };

const MARK = "skolar:";
const VALUE = /^\{\{\s*([a-zA-Z_][\w.]*)\s*\}\}$/;
const TOKENS = /\{\{[^{}]*\}\}/g;
/** Where a chip (an inline element) would be moved out of place by the parser. */
const TABLE_CONTEXT = new Set(["TABLE", "TBODY", "THEAD", "TFOOT", "TR", "COLGROUP", "SELECT"]);
/** Never loaded into the live page: they could run code in the admin's session. */
const UNSAFE = "script,iframe,frame,frameset,object,embed,link,meta,base,form,style,svg,math,template,noscript";
/** Variables that are an image's address, inserted as a picture, not as text. */
export const IMAGE_VAR = /(^|\.)(logo|stamp|signature|photo)_url$/;

/** The fields asked for by name (Student Name, DOB, Class) and the next most used. */
export const COMMON_FIELDS = [
  "student.name", "student.dob", "student.class", "student.section", "student.admission_no",
  "student.father_name", "school.name", "document.issue_date", "today",
];

const GROUPS: Record<string, string> = {
  school: "School", session: "Session", document: "Document", student: "Student", staff: "Employee",
  employee: "Employee", invoice: "Fee", receipt: "Receipt", transfer: "Leaving details",
};

/** The {{…}} of a template, in order: what has to come back unchanged. */
export function templateTokens(html: string): string[] {
  return html.match(TOKENS) ?? [];
}

/** Every {{…}} outside a tag (and outside a comment) as an HTML comment. */
export function protectTokens(html: string): string {
  let out = "";
  let i = 0;
  while (i < html.length) {
    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      const stop = end < 0 ? html.length : end + 3;
      out += html.slice(i, stop);
      i = stop;
      continue;
    }
    const ch = html[i]!;
    if (ch === "<" && /[a-zA-Z/!?]/.test(html[i + 1] ?? "")) {
      // A tag, copied as it is (a {{…}} inside an attribute stays there).
      let j = i + 1;
      let quote = "";
      while (j < html.length) {
        const c = html[j]!;
        if (quote) { if (c === quote) quote = ""; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
        j++;
      }
      out += html.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === "{" && html[i + 1] === "{") {
      const end = html.indexOf("}}", i + 2);
      const tok = end < 0 ? "" : html.slice(i, end + 2);
      if (tok && !/[{}<>]|--/.test(tok.slice(2, -2))) {
        out += `<!--${MARK}${tok}-->`;
        i = end + 2;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** What an image variable shows while editing: a dashed box with its name. */
export function imagePlaceholder(label: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='140' height='64'><rect x='1' y='1' width='138' height='62' rx='6' fill='#EEF4FF' stroke='#0A55EB' stroke-dasharray='4 3'/><text x='70' y='37' font-family='Inter,Arial,sans-serif' font-size='12' fill='#0A55EB' text-anchor='middle'>${esc(label)}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function unsafeReason(root: Element): string {
  if (root.querySelector(UNSAFE)) return "it has scripts, styles or embedded pages in it";
  for (const el of Array.from(root.querySelectorAll("*"))) {
    for (const a of Array.from(el.attributes)) {
      if (/^on/i.test(a.name)) return "it has event handlers in it";
      if (/^\s*javascript:/i.test(a.value)) return "it has a script link in it";
    }
  }
  return "";
}

/** The editor's content written back as the template's HTML. */
export function serializeEditor(root: Element): string {
  const clone = root.cloneNode(true) as Element;
  const doc = clone.ownerDocument;
  clone.querySelectorAll("span[data-var]").forEach((s) => {
    s.replaceWith(doc.createTextNode(`{{${s.getAttribute("data-var") ?? ""}}}`));
  });
  clone.querySelectorAll("img[data-tpl-src]").forEach((img) => {
    img.setAttribute("src", img.getAttribute("data-tpl-src") ?? "");
    img.removeAttribute("data-tpl-src");
  });
  const walker = doc.createTreeWalker(clone, NodeFilter.SHOW_COMMENT);
  const marks: Comment[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((n as Comment).data.startsWith(MARK)) marks.push(n as Comment);
  }
  for (const c of marks) c.replaceWith(doc.createTextNode(c.data.slice(MARK.length)));
  return clone.innerHTML;
}

export type Loaded = { ok: true; html: string; hasBlocks: boolean } | { ok: false; reason: string };

/** A template made ready for the editor, or why it cannot be opened in it. */
export function loadForEditor(html: string, labelOf: (path: string) => string): Loaded {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${protectTokens(html)}</body></html>`, "text/html");
  const body = doc.body;
  const unsafe = unsafeReason(body);
  if (unsafe) return { ok: false, reason: `This part opens only in Advanced (code), because ${unsafe}.` };
  let hasBlocks = false;
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  const marks: Comment[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((n as Comment).data.startsWith(MARK)) marks.push(n as Comment);
  }
  for (const c of marks) {
    const tok = c.data.slice(MARK.length);
    const m = VALUE.exec(tok);
    const parent = c.parentNode;
    if (!m || !parent || TABLE_CONTEXT.has(parent.nodeName)) {
      hasBlocks = true;
      continue;
    }
    const chip = doc.createElement("span");
    chip.className = "tpl-chip";
    chip.setAttribute("data-var", m[1]!);
    chip.setAttribute("contenteditable", "false");
    chip.textContent = labelOf(m[1]!);
    parent.replaceChild(chip, c);
  }
  body.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src") ?? "";
    if (!src.includes("{{")) return;
    const path = VALUE.exec(src.trim())?.[1];
    img.setAttribute("data-tpl-src", src);
    img.setAttribute("src", imagePlaceholder(path ? labelOf(path) : "Image"));
  });
  // The round trip has to give back every {{…}}, in order; if it would not,
  // the visual editor would lose a field or a block, so it is not offered.
  if (templateTokens(serializeEditor(body)).join("\n") !== templateTokens(html).join("\n")) {
    return { ok: false, reason: "This part has fields placed where the visual editor cannot keep them in place. Edit it in Advanced (code)." };
  }
  return { ok: true, html: body.innerHTML, hasBlocks };
}

const EDITOR_CSS = `
.tpl-editor { font-family: Inter, ui-sans-serif, system-ui, sans-serif; font-size: 14px; line-height: 1.65; color: #0f172a; outline: none; }
.tpl-editor:empty::before { content: attr(data-placeholder); color: #94a3b8; }
.tpl-editor h1 { font-size: 1.6rem; font-weight: 700; margin: .5em 0; }
.tpl-editor h2 { font-size: 1.3rem; font-weight: 700; margin: .5em 0; }
.tpl-editor h3 { font-size: 1.1rem; font-weight: 600; margin: .5em 0; }
.tpl-editor p, .tpl-editor div { margin: .35em 0; }
.tpl-editor ul { list-style: disc; padding-left: 1.6em; }
.tpl-editor ol { list-style: decimal; padding-left: 1.6em; }
.tpl-editor hr { border: 0; border-top: 1px solid #cbd5e1; margin: 1em 0; }
.tpl-editor table { border-collapse: collapse; width: 100%; margin: .5em 0; }
.tpl-editor th, .tpl-editor td { border: 1px solid #e2e8f0; padding: 4px 8px; text-align: left; vertical-align: top; }
.tpl-editor th { background: #f8fafc; font-weight: 600; }
.tpl-editor img { display: inline-block; max-width: 100%; }
.tpl-editor img[data-tpl-src] { height: 64px; }
.tpl-editor .tpl-chip { display: inline-block; margin: 0 1px; padding: 0 6px; border-radius: 6px; border: 1px solid #c7d7fb; background: #eef4ff; color: #0a55eb; font-size: .86em; font-weight: 600; line-height: 1.6; white-space: nowrap; user-select: all; cursor: default; }
`;

function ToolButton({ label, onClick, children, active }: { label: string; onClick: () => void; children: ReactNode; active?: boolean }) {
  return (
    <button
      type="button"
      data-feedback="off"
      title={label}
      aria-label={label}
      // Keeps the caret in the text: a click on the toolbar must not take the focus away.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`grid h-8 w-8 place-items-center rounded-lg transition ${active ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100 hover:text-ink-900"}`}
    >
      {children}
    </button>
  );
}

export function VisualTemplateEditor({
  value, onChange, variables, placeholder, minHeight = 420, onAdvanced,
}: {
  value: string;
  onChange: (html: string) => void;
  variables: TemplateVariable[];
  placeholder?: string;
  minHeight?: number;
  /** Opens the code view, for a part the visual editor cannot open. */
  onAdvanced: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const emitted = useRef<string | null>(null);
  const saved = useRef<Range | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; reason?: string; hasBlocks?: boolean }>({ ok: true });
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState("");

  const labels = useMemo(() => new Map(variables.map((v) => [v.path, v.label] as const)), [variables]);
  const labelOf = (p: string) => labels.get(p) ?? p;
  // Placeholder paths like student.custom.<field_key> are not insertable as they are.
  const usable = useMemo(() => variables.filter((v) => !v.repeated && !/[<>]/.test(v.path)), [variables]);
  const common = useMemo(
    () => COMMON_FIELDS.map((p) => usable.find((v) => v.path === p)).filter((v): v is TemplateVariable => !!v),
    [usable],
  );
  const logo = usable.find((v) => v.path === "school.logo_url");

  // Load the layout into the editor, unless this value is the editor's own
  // last change coming back (reloading it would throw the caret away).
  useEffect(() => {
    if (value === emitted.current) return;
    emitted.current = null;
    const loaded = loadForEditor(value ?? "", (p) => labels.get(p) ?? p);
    if (!loaded.ok) { setStatus({ ok: false, reason: loaded.reason }); return; }
    setStatus({ ok: true, hasBlocks: loaded.hasBlocks });
    if (ref.current) ref.current.innerHTML = loaded.html;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // The labels arrive after the layout on a first load: name the chips then.
  useEffect(() => {
    ref.current?.querySelectorAll<HTMLElement>("span[data-var]").forEach((s) => {
      s.textContent = labels.get(s.dataset.var ?? "") ?? s.dataset.var ?? "";
    });
  }, [labels]);

  // Where the caret was, so a field or a logo lands there after a click elsewhere.
  useEffect(() => {
    const track = () => {
      const sel = document.getSelection();
      if (sel && sel.rangeCount && ref.current?.contains(sel.anchorNode)) saved.current = sel.getRangeAt(0).cloneRange();
    };
    document.addEventListener("selectionchange", track);
    return () => document.removeEventListener("selectionchange", track);
  }, []);

  function emit() {
    if (!ref.current) return;
    const html = serializeEditor(ref.current);
    emitted.current = html;
    onChange(html);
  }

  function restore(): Selection | null {
    const el = ref.current;
    if (!el) return null;
    el.focus();
    const sel = document.getSelection();
    if (!sel) return null;
    if (saved.current && el.contains(saved.current.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(saved.current);
    } else if (!sel.rangeCount || !el.contains(sel.anchorNode)) {
      const r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    return sel;
  }

  function exec(cmd: string, arg?: string) {
    restore();
    document.execCommand(cmd, false, arg);
    emit();
  }

  function insertNodes(nodes: Node[]) {
    const sel = restore();
    if (!sel || !sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const frag = document.createDocumentFragment();
    nodes.forEach((n) => frag.appendChild(n));
    const last = frag.lastChild;
    r.insertNode(frag);
    if (last) {
      r.setStartAfter(last);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    emit();
  }

  function insertField(v: TemplateVariable) {
    if (IMAGE_VAR.test(v.path)) return insertImage(v);
    const chip = document.createElement("span");
    chip.className = "tpl-chip";
    chip.setAttribute("data-var", v.path);
    chip.setAttribute("contenteditable", "false");
    chip.textContent = v.label;
    // A space after it, so typing goes on after the chip rather than into it.
    insertNodes([chip, document.createTextNode(" ")]);
    setPicker(false);
  }

  /** A picture from a variable (the logo), shown only on documents that have one. */
  function insertImage(v: TemplateVariable) {
    const img = document.createElement("img");
    img.setAttribute("data-tpl-src", `{{${v.path}}}`);
    img.setAttribute("src", imagePlaceholder(v.label));
    img.setAttribute("alt", v.label);
    img.setAttribute("style", "height:64px");
    insertNodes([
      document.createComment(`${MARK}{{#if ${v.path}}}`),
      img,
      document.createComment(`${MARK}{{/if}}`),
    ]);
    setPicker(false);
  }

  const found = useMemo(() => {
    const q = search.trim().toLowerCase();
    return usable.filter((v) => !q || v.label.toLowerCase().includes(q) || (GROUPS[v.path.split(".")[0]!] ?? "").toLowerCase().includes(q));
  }, [usable, search]);
  const grouped = useMemo(() => {
    const m = new Map<string, TemplateVariable[]>();
    for (const v of found) {
      const g = GROUPS[v.path.split(".")[0]!] ?? "Other";
      m.set(g, [...(m.get(g) ?? []), v]);
    }
    return [...m.entries()];
  }, [found]);

  return (
    <div data-testid="visual-template-editor">
      <style>{EDITOR_CSS}</style>
      {!status.ok ? (
        <div className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-6 text-sm text-amber-900">
          <p>{status.reason}</p>
          <button type="button" onClick={onAdvanced} className="mt-3 rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100">
            Open Advanced (code)
          </button>
        </div>
      ) : null}
      <div className={status.ok ? "" : "hidden"}>
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-1 rounded-t-xl border border-b-0 border-slate-200 bg-slate-50 px-2 py-1.5">
          <select
            aria-label="Text style"
            defaultValue=""
            onMouseDown={() => { const sel = document.getSelection(); if (sel?.rangeCount && ref.current?.contains(sel.anchorNode)) saved.current = sel.getRangeAt(0).cloneRange(); }}
            onChange={(e) => { const tag = e.target.value; e.target.value = ""; if (tag) exec("formatBlock", `<${tag}>`); }}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-ink-800 outline-none"
          >
            <option value="" disabled>Text style</option>
            <option value="p">Normal text</option>
            <option value="h1">Title</option>
            <option value="h2">Heading</option>
            <option value="h3">Subheading</option>
          </select>
          <span className="mx-1 h-5 w-px bg-slate-200" />
          <ToolButton label="Bold" onClick={() => exec("bold")}><Bold className="h-4 w-4" /></ToolButton>
          <ToolButton label="Italic" onClick={() => exec("italic")}><Italic className="h-4 w-4" /></ToolButton>
          <ToolButton label="Underline" onClick={() => exec("underline")}><Underline className="h-4 w-4" /></ToolButton>
          <span className="mx-1 h-5 w-px bg-slate-200" />
          <ToolButton label="Align left" onClick={() => exec("justifyLeft")}><AlignLeft className="h-4 w-4" /></ToolButton>
          <ToolButton label="Centre" onClick={() => exec("justifyCenter")}><AlignCenter className="h-4 w-4" /></ToolButton>
          <ToolButton label="Align right" onClick={() => exec("justifyRight")}><AlignRight className="h-4 w-4" /></ToolButton>
          <ToolButton label="Justify" onClick={() => exec("justifyFull")}><AlignJustify className="h-4 w-4" /></ToolButton>
          <span className="mx-1 h-5 w-px bg-slate-200" />
          <ToolButton label="Bulleted list" onClick={() => exec("insertUnorderedList")}><List className="h-4 w-4" /></ToolButton>
          <ToolButton label="Numbered list" onClick={() => exec("insertOrderedList")}><ListOrdered className="h-4 w-4" /></ToolButton>
          <ToolButton label="Line across the page" onClick={() => exec("insertHorizontalRule")}><Minus className="h-4 w-4" /></ToolButton>
          <span className="mx-1 h-5 w-px bg-slate-200" />
          <ToolButton label="Undo" onClick={() => exec("undo")}><Undo2 className="h-4 w-4" /></ToolButton>
          <ToolButton label="Redo" onClick={() => exec("redo")}><Redo2 className="h-4 w-4" /></ToolButton>
          {logo && (
            <>
              <span className="mx-1 h-5 w-px bg-slate-200" />
              <button
                type="button"
                data-feedback="off"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertImage(logo)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                <ImagePlus className="h-4 w-4" /> Add logo
              </button>
            </>
          )}
        </div>

        {/* Insert field: the fields by name, never {{…}} typed by hand */}
        <div className="relative flex flex-wrap items-center gap-1.5 border border-b-0 border-slate-200 bg-white px-3 py-2">
          <span className="mr-1 text-xs font-semibold text-slate-500">Insert field:</span>
          {common.map((v) => (
            <button
              key={v.path}
              type="button"
              data-feedback="off"
              data-testid="insert-field"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertField(v)}
              className="inline-flex h-7 items-center gap-1 rounded-full border border-brand-200 bg-brand-50 px-2.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-100"
            >
              <Plus className="h-3 w-3" /> {v.label}
            </button>
          ))}
          <button
            type="button"
            data-feedback="off"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPicker((p) => !p)}
            className="inline-flex h-7 items-center gap-1 rounded-full border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            More fields
          </button>
          {picker && (
            <div className="absolute left-3 right-3 top-full z-20 mt-1 rounded-xl border border-slate-200 bg-white p-3 shadow-xl sm:left-auto sm:w-80">
              <div className="mb-2 flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    autoFocus
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Find a field"
                    className="h-8 w-full rounded-lg border border-slate-200 pl-8 pr-2 text-xs outline-none focus:border-brand-500"
                  />
                </div>
                <button type="button" onClick={() => setPicker(false)} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
              </div>
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {grouped.length === 0 && <p className="py-3 text-center text-xs text-slate-400">No field by that name.</p>}
                {grouped.map(([g, list]) => (
                  <div key={g}>
                    <p className="px-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{g}</p>
                    {list.map((v) => (
                      <button
                        key={v.path}
                        type="button"
                        data-feedback="off"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => insertField(v)}
                        title={`e.g. ${v.example}`}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-ink-800 transition hover:bg-brand-50"
                      >
                        <span>{v.label}</span>
                        <span className="truncate text-[11px] text-slate-400">{IMAGE_VAR.test(v.path) ? "Picture" : v.example}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* The page itself */}
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Template text"
          data-placeholder={placeholder ?? "Type the document here."}
          onInput={emit}
          className="tpl-editor overflow-auto rounded-b-xl border border-slate-200 bg-white px-6 py-5 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100"
          style={{ minHeight }}
        />
        {status.hasBlocks && (
          <p className="mt-2 text-xs text-slate-500">
            Some parts of this layout show only when a value is there, or repeat for each row (fee items, for example).
            They are kept as they are; change them in Advanced (code).
          </p>
        )}
      </div>
    </div>
  );
}
