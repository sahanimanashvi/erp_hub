import { createElement, type CSSProperties, type ReactNode } from "react";

/**
 * A notice's body, written with the Notices page's formatting toolbar.
 *
 * The Notices editor is a real rich-text box (Bold makes the words bold, it
 * does not wrap them in ** marks - Principal BUG-359), so a notice's body is a
 * small piece of HTML. Every portal that shows a notice - the principal's
 * dashboard tile, the student, parent and staff boards, the printed notice -
 * reads it through this module, which only ever lets an allowlisted set of
 * tags through:
 *
 *   p div h3 h4 blockquote ul ol li pre br hr
 *   strong em u s code sub sup mark a[href http(s)/mailto] img[src https]
 *   (and text-align on a block)
 *
 * Anything else is dropped (script, style, iframe and the like WITH their
 * content; unknown wrappers such as span or font keep their text). The result
 * is rendered as React elements, never through innerHTML, so a notice cannot run
 * code wherever it is shown. comm-service applies the same allowlist when a
 * notice is saved (app/notice_html.py); this is the second line.
 *
 * Notices written before - plain text, from the teacher portal or the app -
 * stay plain text and show with their line breaks.
 */

type El = { t: "el"; tag: string; attrs: Record<string, string>; kids: Node[] };
type Txt = { t: "text"; v: string };
type Node = El | Txt;

const BLOCKS = new Set(["p", "div", "h3", "h4", "blockquote", "ul", "ol", "li", "pre"]);
const INLINES = new Set(["strong", "em", "u", "s", "code", "sub", "sup", "mark", "a"]);
const VOIDS = new Set(["br", "hr", "img"]);
/** Dropped together with everything inside them. */
const DROP = new Set([
  "script", "style", "iframe", "object", "embed", "noscript", "template", "svg", "math",
  "head", "title", "textarea", "select", "button", "frame", "frameset", "applet", "audio", "video", "canvas", "form",
]);
/** Tag names as stored: <b> is <strong>, <h1> a heading, <strike> struck. */
const RENAME: Record<string, string> = {
  b: "strong", i: "em", strike: "s", del: "s", h1: "h3", h2: "h3", h5: "h4", h6: "h4",
};
/** Blocks that may hold other blocks; any other block is closed first. */
const HOLDS_BLOCKS = new Set(["div", "blockquote", "li"]);
const ALIGN = /text-align\s*:\s*(left|center|right|justify)/i;
const SAFE_HREF = /^(https?:\/\/|mailto:)[^\s"'<>`]*$/i;
const SAFE_SRC = /^https:\/\/[^\s"'<>`]+$/i;

/** Whether a body is the editor's HTML (otherwise it is plain text). */
export function isNoticeHtml(body: string | null | undefined): boolean {
  return /<\/?(p|div|br|b|strong|i|em|u|s|strike|del|ul|ol|li|h[1-6]|blockquote|a|hr|img|span|code|pre|font|sub|sup|mark)\b[^>]*>/i.test(body ?? "");
}

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—",
  ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•",
  copy: "©", reg: "®", trade: "™", middot: "·", times: "×", deg: "°", rupee: "₹",
};

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, ent: string) => {
    if (ent[0] === "#") {
      const code = ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return NAMED[ent.toLowerCase()] ?? m;
  });
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function attr(raw: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(raw);
  return m ? decode(m[1] ?? m[2] ?? m[3] ?? "").trim() : null;
}

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\/?([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|<|[^<]+/g;

/** The allowlisted tree of a body (plain text becomes one text node). */
function parse(html: string): Node[] {
  const root: El = { t: "el", tag: "#root", attrs: {}, kids: [] };
  const stack: El[] = [root];
  let skip: string | null = null;
  let skipDepth = 0;
  const top = () => stack[stack.length - 1]!;
  const has = (tag: string) => stack.some((e) => e.tag === tag);
  const closeTo = (pred: (e: El) => boolean) => {
    while (stack.length > 1 && !pred(top())) stack.pop();
  };

  for (const m of html.matchAll(TOKEN)) {
    const tok = m[0];
    const rawName = m[1];
    if (rawName === undefined) {
      if (tok.startsWith("<!")) continue; // comment, doctype, CDATA
      if (skip) continue;
      const v = decode(tok);
      const parent = top();
      // Whitespace between list items is layout, not text.
      if ((parent.tag === "ul" || parent.tag === "ol") && !v.trim()) continue;
      const last = parent.kids[parent.kids.length - 1];
      if (last && last.t === "text") last.v += v;
      else parent.kids.push({ t: "text", v });
      continue;
    }
    const closing = tok.startsWith("</");
    const lower = rawName.toLowerCase();
    if (skip) {
      if (lower === skip) skipDepth += closing ? -1 : tok.endsWith("/>") ? 0 : 1;
      if (skipDepth <= 0) skip = null;
      continue;
    }
    if (DROP.has(lower)) {
      if (!closing && !tok.endsWith("/>")) { skip = lower; skipDepth = 1; }
      continue;
    }
    const tag = RENAME[lower] ?? lower;
    if (VOIDS.has(tag)) {
      if (closing) continue;
      if (tag === "img") {
        const src = attr(m[2] ?? "", "src");
        if (!src || !SAFE_SRC.test(src)) continue;
        top().kids.push({ t: "el", tag, attrs: { src, alt: (attr(m[2] ?? "", "alt") ?? "").slice(0, 200) }, kids: [] });
        continue;
      }
      if (tag === "hr") closeTo((e) => e.tag === "#root" || HOLDS_BLOCKS.has(e.tag));
      top().kids.push({ t: "el", tag, attrs: {}, kids: [] });
      continue;
    }
    if (!BLOCKS.has(tag) && !INLINES.has(tag)) continue; // span, font, unknown: keep the text only
    if (closing) {
      const at = stack.map((e) => e.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const attrs: Record<string, string> = {};
    if (tag === "a") {
      const href = attr(m[2] ?? "", "href");
      if (href && SAFE_HREF.test(href)) attrs.href = href;
      // A link never sits inside a link.
      while (stack.length > 1 && has("a")) stack.pop();
    }
    if (BLOCKS.has(tag)) {
      const align = ALIGN.exec(attr(m[2] ?? "", "style") ?? "") ?? /^(left|center|right|justify)$/i.exec(attr(m[2] ?? "", "align") ?? "");
      if (align && tag !== "ul" && tag !== "ol" && tag !== "li") attrs.align = align[1]!.toLowerCase();
      if (tag === "li") {
        if (has("ul") || has("ol")) closeTo((e) => e.tag === "ul" || e.tag === "ol");
        else closeTo((e) => e.tag === "#root" || HOLDS_BLOCKS.has(e.tag));
      } else {
        // A block never opens inside a paragraph, heading or inline mark: the
        // browser would move it out and the page would not match what was saved.
        closeTo((e) => e.tag === "#root" || HOLDS_BLOCKS.has(e.tag));
      }
      const el: El = { t: "el", tag: tag === "li" && !has("ul") && !has("ol") ? "p" : tag, attrs, kids: [] };
      top().kids.push(el);
      stack.push(el);
      continue;
    }
    const el: El = { t: "el", tag, attrs, kids: [] };
    top().kids.push(el);
    stack.push(el);
  }
  return root.kids;
}

function bodyNodes(body: string): Node[] {
  return isNoticeHtml(body) ? parse(body) : [{ t: "text", v: body }];
}

function serialize(nodes: Node[]): string {
  return nodes.map((n) => {
    if (n.t === "text") return esc(n.v);
    if (n.tag === "br" || n.tag === "hr") return `<${n.tag}>`;
    if (n.tag === "img") return `<img src="${esc(n.attrs.src ?? "")}" alt="${esc(n.attrs.alt ?? "")}">`;
    const a = n.tag === "a" && n.attrs.href ? ` href="${esc(n.attrs.href)}" target="_blank" rel="noopener noreferrer"`
      : n.attrs.align ? ` style="text-align: ${n.attrs.align}"` : "";
    return `<${n.tag}${a}>${serialize(n.kids)}</${n.tag}>`;
  }).join("");
}

/** The body with only the allowed tags left; what the editor is loaded with. */
export function sanitizeNoticeHtml(html: string): string {
  return serialize(parse(html ?? ""));
}

/** Plain text (already sanitised or not) as editor HTML: escaped, one paragraph per line. */
export function plainToNoticeHtml(text: string): string {
  return (text ?? "").split("\n").map((l) => `<p>${l.trim() ? esc(l) : "<br>"}</p>`).join("");
}

/** Any body, ready to load into the editor. */
export function noticeToEditorHtml(body: string): string {
  return isNoticeHtml(body) ? sanitizeNoticeHtml(body) : plainToNoticeHtml(body ?? "");
}

function textOf(nodes: Node[], out: string[]): void {
  for (const n of nodes) {
    if (n.t === "text") { out.push(n.v.replace(/ /g, " ")); continue; }
    if (n.tag === "br") { out.push("\n"); continue; }
    if (n.tag === "hr") { out.push("\n"); continue; }
    if (n.tag === "img") continue;
    if (n.tag === "li") out.push("• ");
    textOf(n.kids, out);
    if (BLOCKS.has(n.tag)) out.push("\n");
  }
}

/** The words of a notice, for a one-line preview, a search or a text message. */
export function noticePlainText(body: string | null | undefined): string {
  const b = body ?? "";
  if (!isNoticeHtml(b)) return b.trim();
  const out: string[] = [];
  textOf(parse(b), out);
  return out.join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Whether the notice says anything: words, an image or a rule. */
export function noticeHasContent(body: string | null | undefined): boolean {
  if (noticePlainText(body)) return true;
  const walk = (ns: Node[]): boolean => ns.some((n) => n.t === "el" && (n.tag === "img" || n.tag === "hr" || walk(n.kids)));
  return isNoticeHtml(body) && walk(parse(body ?? ""));
}

/**
 * How a notice's HTML looks: Tailwind resets lists and headings, so the editor
 * and every board style the few tags a notice may hold from one class string.
 */
export const NOTICE_PROSE =
  "break-words [&_p]:my-1 [&_div]:my-1 [&_h3]:mb-1 [&_h3]:mt-2 [&_h3]:text-[1.2em] [&_h3]:font-bold [&_h4]:mb-1 [&_h4]:mt-2 [&_h4]:font-bold " +
  "[&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_blockquote]:my-2 [&_blockquote]:border-l-4 " +
  "[&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:italic [&_a]:text-brand-600 [&_a]:underline [&_hr]:my-3 " +
  "[&_hr]:border-slate-300 [&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] " +
  "[&_pre]:whitespace-pre-wrap [&_pre]:font-mono [&_mark]:bg-amber-100 [&_img]:my-2 [&_img]:inline-block [&_img]:max-h-64 [&_img]:max-w-full";

function render(nodes: Node[], inline: boolean, key: string): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}.${i}`;
    if (n.t === "text") return n.v;
    if (n.tag === "br") return inline ? " " : createElement("br", { key: k });
    if (n.tag === "hr") return inline ? " " : createElement("hr", { key: k });
    if (n.tag === "img") return inline ? null : createElement("img", { key: k, src: n.attrs.src, alt: n.attrs.alt ?? "" });
    const kids = render(n.kids, inline, k);
    if (inline) {
      // One line: blocks run on with a space between, marks keep their look.
      if (BLOCKS.has(n.tag)) return createElement("span", { key: k }, ...kids, " ");
      if (n.tag === "a") return createElement("span", { key: k, className: "underline" }, ...kids);
      return createElement(n.tag, { key: k }, ...kids);
    }
    if (n.tag === "a") {
      return n.attrs.href
        ? createElement("a", { key: k, href: n.attrs.href, target: "_blank", rel: "noopener noreferrer" }, ...kids)
        : createElement("span", { key: k }, ...kids);
    }
    const style: CSSProperties | undefined = n.attrs.align ? { textAlign: n.attrs.align as CSSProperties["textAlign"] } : undefined;
    return createElement(n.tag, { key: k, style }, ...kids);
  });
}

/**
 * A notice's body as its readers see it. `inline` gives one run of text that
 * keeps bold, italic and underline (for a clamped preview line); otherwise the
 * notice's paragraphs, headings and lists. Plain-text notices keep their line
 * breaks.
 */
export function NoticeBody({ body, inline = false, className = "", style }: {
  body: string | null | undefined;
  inline?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const b = body ?? "";
  if (inline) {
    return createElement("span", { className, style }, ...(isNoticeHtml(b) ? render(parse(b), true, "n") : [b.replace(/\s*\n\s*/g, " ")]));
  }
  if (!isNoticeHtml(b)) return createElement("div", { className: `whitespace-pre-line break-words ${className}`, style }, b);
  return createElement("div", { className: `${NOTICE_PROSE} ${className}`, style }, ...render(parse(b), false, "n"));
}

/**
 * Whether a notice is on the boards today: inside its display window (either
 * end open). The API returns an author their own notices outside the window
 * too, so a principal's own tile filters with this.
 */
export function noticeShowsToday(startsOn?: string | null, endsOn?: string | null, today = new Date().toLocaleDateString("en-CA")): boolean {
  return (!startsOn || startsOn <= today) && (!endsOn || endsOn >= today);
}
