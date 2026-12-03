import type { ReactNode } from "react";

/**
 * The OLD Notice Print body was plain text with a few marks its toolbar wrote, so a
 * notice loaded from Communication stays readable as typed and the printed page
 * shows the formatting:
 *
 *   # Heading          • bullet / 1. numbered / > quote     --- rule
 *   **bold**  _italic_  ++underline++  ~~struck~~  `code`
 *   [text](https://…)  ![alt](https://…)
 *
 * Rendered as React elements, never as HTML, so nothing typed can run.
 */

const INLINE = /(!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|\+\+(.+?)\+\+|~~(.+?)~~|`([^`]+)`|_(.+?)_)/;

const safeUrl = (url: string, image = false) =>
  /^https?:\/\//i.test(url) || (!image && /^mailto:/i.test(url)) ? url : null;

function inline(text: string, key = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let n = 0;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) { out.push(rest); break; }
    if (m.index) out.push(rest.slice(0, m.index));
    const k = `${key}-${n++}`;
    const [, , alt, src, label, href, bold, under, strike, code, italic] = m;
    if (src !== undefined) {
      const url = safeUrl(src, true);
      // eslint-disable-next-line @next/next/no-img-element
      out.push(url ? <img key={k} src={url} alt={alt} className="my-2 inline-block max-h-64 max-w-full" /> : m[0]);
    } else if (href !== undefined) {
      const url = safeUrl(href);
      out.push(url ? <a key={k} href={url} target="_blank" rel="noreferrer" className="text-brand-600 underline">{inline(label ?? "", k)}</a> : m[0]);
    } else if (bold !== undefined) out.push(<strong key={k}>{inline(bold, k)}</strong>);
    else if (under !== undefined) out.push(<u key={k}>{inline(under, k)}</u>);
    else if (strike !== undefined) out.push(<s key={k}>{inline(strike, k)}</s>);
    else if (code !== undefined) out.push(<code key={k} className="rounded bg-slate-100 px-1 font-mono text-[0.9em]">{code}</code>);
    else out.push(<em key={k}>{inline(italic ?? "", k)}</em>);
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

/** The body as it reads on paper. */
export function NoticeMarkup({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[] } | null = null;
  const flush = () => {
    if (!list) return;
    const k = `l${blocks.length}`;
    blocks.push(list.ordered
      ? <ol key={k} className="ml-6 list-decimal">{list.items}</ol>
      : <ul key={k} className="ml-6 list-disc">{list.items}</ul>);
    list = null;
  };
  text.split("\n").forEach((line, i) => {
    const k = `b${i}`;
    const bullet = /^\s*[•-]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+\.\s+(.*)$/.exec(line);
    if ((bullet && !/^\s*-{3,}\s*$/.test(line)) || numbered) {
      const ordered = !!numbered && !bullet;
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push(<li key={k}>{inline((numbered ?? bullet)?.[1] ?? "", k)}</li>);
      return;
    }
    flush();
    if (/^\s*(-{3,}|—{3,})\s*$/.test(line)) blocks.push(<hr key={k} className="my-3 border-slate-400" />);
    else if (line.startsWith("# ")) blocks.push(<h4 key={k} className="mt-2 text-lg font-bold">{inline(line.slice(2), k)}</h4>);
    else if (line.startsWith("> ")) blocks.push(<blockquote key={k} className="border-l-4 border-slate-300 pl-3 italic text-slate-700">{inline(line.slice(2), k)}</blockquote>);
    else if (!line.trim()) blocks.push(<div key={k} className="h-4" />);
    else blocks.push(<p key={k}>{inline(line, k)}</p>);
  });
  flush();
  return <>{blocks}</>;
}

const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inlineHtml(text: string): string {
  let out = "";
  let rest = text;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) { out += escHtml(rest); break; }
    out += escHtml(rest.slice(0, m.index));
    const [, , alt, src, label, href, bold, under, strike, code, italic] = m;
    if (src !== undefined) {
      const url = safeUrl(src, true);
      out += url && /^https:/i.test(url) ? `<img src="${escHtml(url)}" alt="${escHtml(alt ?? "")}">` : escHtml(m[0]);
    } else if (href !== undefined) {
      const url = safeUrl(href);
      out += url ? `<a href="${escHtml(url)}">${inlineHtml(label ?? "")}</a>` : escHtml(m[0]);
    } else if (bold !== undefined) out += `<strong>${inlineHtml(bold)}</strong>`;
    else if (under !== undefined) out += `<u>${inlineHtml(under)}</u>`;
    else if (strike !== undefined) out += `<s>${inlineHtml(strike)}</s>`;
    else if (code !== undefined) out += `<code>${escHtml(code)}</code>`;
    else out += `<em>${inlineHtml(italic ?? "")}</em>`;
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

/**
 * A template saved by the old Notice Print textarea, whose toolbar wrote marks
 * (**bold**, ++underline++, # heading, • bullets), as the rich editor's HTML,
 * so opening it shows bold words rather than the marks (Principal BUG-359).
 */
export function noticeMarkupToHtml(text: string): string {
  const blocks: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const tag = list.ordered ? "ol" : "ul";
    blocks.push(`<${tag}>${list.items.map((i) => `<li>${i}</li>`).join("")}</${tag}>`);
    list = null;
  };
  (text ?? "").split("\n").forEach((line) => {
    const bullet = /^\s*[•-]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+\.\s+(.*)$/.exec(line);
    if ((bullet && !/^\s*-{3,}\s*$/.test(line)) || numbered) {
      const ordered = !!numbered && !bullet;
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push(inlineHtml((numbered ?? bullet)?.[1] ?? ""));
      return;
    }
    flush();
    if (/^\s*(-{3,}|—{3,})\s*$/.test(line)) blocks.push("<hr>");
    else if (line.startsWith("# ")) blocks.push(`<h3>${inlineHtml(line.slice(2))}</h3>`);
    else if (line.startsWith("> ")) blocks.push(`<blockquote>${inlineHtml(line.slice(2))}</blockquote>`);
    else if (!line.trim()) blocks.push("<p><br></p>");
    else blocks.push(`<p>${inlineHtml(line)}</p>`);
  });
  flush();
  return blocks.join("");
}
