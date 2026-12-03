"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Heading,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Underline,
  Undo2,
} from "lucide-react";
import { NOTICE_PROSE, noticePlainText, sanitizeNoticeHtml } from "@skolar/ui";

/**
 * The notice body, edited as it will read (Principal BUG-359).
 *
 * The Notice Print body was a plain textarea whose Bold and Underline buttons
 * wrapped the selection in marks - **text**, ++text++ - so the principal saw
 * symbols at both ends of the words instead of bold or underlined words. This is
 * a rich-text box: each button formats the selection in place, the way its icon
 * says (Bold makes it bold, Underline underlines it), Ctrl+B / Ctrl+I / Ctrl+U
 * do the same, and a button shows when the text under the cursor already has its
 * format. Undo and Redo are the browser's own, so they undo the formatting too.
 *
 * The value is HTML. Pasted text is cleaned to the notice allowlist before it
 * lands (@skolar/ui notice-html), comm-service cleans it again when a notice is
 * saved, and every board renders it through NoticeBody, never as raw HTML.
 */

type Cmd = {
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  run: () => void;
  /** document.queryCommandState name, or a block tag for formatBlock. */
  state?: string;
  block?: string;
};

function exec(command: string, value?: string) {
  document.execCommand(command, false, value);
}

export function NoticeEditor({
  value,
  onChange,
  placeholder = "Type the notice",
  invalid = false,
  onError,
  minHeight = 280,
}: {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  invalid?: boolean;
  /** Says why a link could not be added (the page's toast). */
  onError?: (message: string) => void;
  minHeight?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // What the editor last told the page; a different `value` is a notice loaded
  // from outside (a template, a published notice to edit, Clear).
  const emitted = useRef<string | null>(null);
  const [active, setActive] = useState<Record<string, boolean>>({});
  const [empty, setEmpty] = useState(!noticePlainText(value));

  useEffect(() => {
    const el = ref.current;
    if (!el || value === emitted.current) return;
    // Loaded content is cleaned first; the editor never holds a script.
    el.innerHTML = sanitizeNoticeHtml(value);
    emitted.current = value;
    setEmpty(!noticePlainText(el.innerHTML) && !el.querySelector("img,hr"));
  }, [value]);

  const emit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const html = el.innerHTML;
    emitted.current = html;
    setEmpty(!noticePlainText(html) && !el.querySelector("img,hr"));
    onChange(html);
  }, [onChange]);

  // Which buttons the text under the cursor is already formatted with.
  useEffect(() => {
    const read = () => {
      const el = ref.current;
      const sel = document.getSelection();
      if (!el || !sel || !sel.anchorNode || !el.contains(sel.anchorNode)) return;
      const block = String(document.queryCommandValue("formatBlock") || "").toLowerCase();
      setActive({
        bold: document.queryCommandState("bold"),
        italic: document.queryCommandState("italic"),
        underline: document.queryCommandState("underline"),
        strikeThrough: document.queryCommandState("strikeThrough"),
        insertUnorderedList: document.queryCommandState("insertUnorderedList"),
        insertOrderedList: document.queryCommandState("insertOrderedList"),
        justifyCenter: document.queryCommandState("justifyCenter"),
        justifyRight: document.queryCommandState("justifyRight"),
        h3: block === "h3",
        blockquote: block === "blockquote",
      });
    };
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, []);

  function run(fn: () => void) {
    ref.current?.focus();
    // Tags (<b>, <u>), not inline styles: the allowlist keeps tags.
    try { exec("styleWithCSS", "false"); } catch { /* older engines */ }
    fn();
    emit();
  }

  function toggleBlock(tag: string) {
    const now = String(document.queryCommandValue("formatBlock") || "").toLowerCase();
    exec("formatBlock", now === tag ? "<p>" : `<${tag}>`);
  }

  function link() {
    const sel = document.getSelection();
    const range = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    const url = window.prompt("Link address (https://…)", "https://")?.trim();
    if (!url || url === "https://") return;
    if (!/^(https?:\/\/|mailto:)[^\s"'<>`]+$/i.test(url)) {
      onError?.("Use an address that starts with http://, https:// or mailto:");
      return;
    }
    run(() => {
      if (range) { sel?.removeAllRanges(); sel?.addRange(range); }
      if (!range || range.collapsed) exec("insertHTML", `<a href="${url.replace(/"/g, "%22")}">${url.replace(/[<>&]/g, "")}</a>`);
      else exec("createLink", url);
    });
  }

  const tools: (Cmd | "|")[] = [
    { label: "Undo", Icon: Undo2, run: () => run(() => exec("undo")) },
    { label: "Redo", Icon: Redo2, run: () => run(() => exec("redo")) },
    "|",
    { label: "Heading", Icon: Heading, block: "h3", run: () => run(() => toggleBlock("h3")) },
    { label: "Bold", Icon: Bold, state: "bold", run: () => run(() => exec("bold")) },
    { label: "Italic", Icon: Italic, state: "italic", run: () => run(() => exec("italic")) },
    { label: "Underline", Icon: Underline, state: "underline", run: () => run(() => exec("underline")) },
    { label: "Strikethrough", Icon: Strikethrough, state: "strikeThrough", run: () => run(() => exec("strikeThrough")) },
    "|",
    { label: "Bulleted list", Icon: List, state: "insertUnorderedList", run: () => run(() => exec("insertUnorderedList")) },
    { label: "Numbered list", Icon: ListOrdered, state: "insertOrderedList", run: () => run(() => exec("insertOrderedList")) },
    { label: "Quote", Icon: Quote, block: "blockquote", run: () => run(() => toggleBlock("blockquote")) },
    "|",
    { label: "Align left", Icon: AlignLeft, run: () => run(() => exec("justifyLeft")) },
    { label: "Align centre", Icon: AlignCenter, state: "justifyCenter", run: () => run(() => exec("justifyCenter")) },
    { label: "Align right", Icon: AlignRight, state: "justifyRight", run: () => run(() => exec("justifyRight")) },
    "|",
    { label: "Insert link", Icon: Link2, run: link },
    { label: "Horizontal rule", Icon: Minus, run: () => run(() => exec("insertHorizontalRule")) },
    { label: "Clear formatting", Icon: RemoveFormatting, run: () => run(() => { exec("removeFormat"); exec("formatBlock", "<p>"); }) },
  ];

  return (
    <div>
      <div role="toolbar" aria-label="Format the notice" className="flex flex-wrap items-center gap-1 rounded-t-xl border border-slate-200 bg-slate-50 px-2 py-2">
        {tools.map((t, i) => t === "|" ? (
          <span key={`sep${i}`} aria-hidden className="mx-1 h-5 w-px bg-slate-200" />
        ) : (
          <button
            key={t.label}
            type="button"
            title={t.label}
            aria-label={t.label}
            aria-pressed={t.state || t.block ? !!active[t.state ?? t.block!] : undefined}
            // Keep the selection in the body: a click would otherwise take focus first.
            onMouseDown={(e) => e.preventDefault()}
            onClick={t.run}
            className={`grid h-8 w-8 place-items-center rounded-lg transition ${active[t.state ?? t.block ?? ""] ? "bg-white text-brand-700 shadow-sm ring-1 ring-brand-200" : "text-slate-500 hover:bg-white hover:text-ink-800"}`}
          >
            <t.Icon className="h-4 w-4" />
          </button>
        ))}
      </div>
      <div className="relative">
        {empty && (
          <span aria-hidden className="pointer-events-none absolute left-3.5 top-3 text-sm text-slate-400">{placeholder}</span>
        )}
        <div
          ref={ref}
          role="textbox"
          aria-multiline="true"
          aria-label="Notice body"
          aria-invalid={invalid || undefined}
          contentEditable
          suppressContentEditableWarning
          onInput={emit}
          onBlur={emit}
          onPaste={(e) => {
            // Paste as the notice allows it: no fonts, colours, scripts or
            // tracking images from wherever it was copied.
            e.preventDefault();
            const html = e.clipboardData.getData("text/html");
            const text = e.clipboardData.getData("text/plain");
            const clean = html
              ? sanitizeNoticeHtml(html)
              : text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>");
            exec("insertHTML", clean);
            emit();
          }}
          style={{ minHeight }}
          className={`w-full overflow-auto rounded-b-xl border border-t-0 px-3.5 py-3 text-sm leading-6 text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 ${NOTICE_PROSE} ${invalid ? "border-rose-300" : "border-slate-200"}`}
        />
      </div>
    </div>
  );
}
