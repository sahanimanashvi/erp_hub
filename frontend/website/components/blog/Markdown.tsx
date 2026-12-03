import { Fragment, type ReactNode } from "react";
import { headingId } from "@/lib/blog";

/**
 * Markdown → React for blog posts, rendered as elements rather than HTML, so a
 * post can never carry a script. Covers what an article needs: headings,
 * paragraphs, bold, italic, inline code, links, images, bullet and numbered
 * lists, quotes, code blocks and rules. Used by /blog/[slug] and by the
 * editor's preview, so what the writer sees is what readers get.
 */
export function Markdown({ source }: { source: string }) {
  return <div className="blog-prose">{blocks(source)}</div>;
}

function safeUrl(url: string): string {
  const u = url.trim();
  return /^(https?:\/\/|\/|#|mailto:)/i.test(u) ? u : "#";
}

function inline(text: string, keyBase = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  // image | link | code | bold | italic
  const re = /!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_/g;
  let last = 0, m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyBase}-${k++}`;
    if (m[2] !== undefined) {
      // eslint-disable-next-line @next/next/no-img-element
      out.push(<img key={key} src={safeUrl(m[2])} alt={m[1] ?? ""} loading="lazy" decoding="async" />);
    } else if (m[4] !== undefined) {
      const href = safeUrl(m[4]);
      const external = /^https?:\/\//i.test(href);
      out.push(<a key={key} href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{inline(m[3]!, key)}</a>);
    } else if (m[5] !== undefined) out.push(<code key={key}>{m[5]}</code>);
    else if (m[6] !== undefined || m[7] !== undefined) out.push(<strong key={key}>{inline((m[6] ?? m[7])!, key)}</strong>);
    else out.push(<em key={key}>{inline((m[8] ?? m[9])!, key)}</em>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function blocks(source: string): ReactNode[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0, k = 0;
  const isBlockStart = (l: string) =>
    /^(#{1,4})\s/.test(l) || /^\s*([-*+]|\d+[.)])\s+/.test(l) || /^>\s?/.test(l) || l.trim().startsWith("```") || /^(-{3,}|\*{3,})\s*$/.test(l.trim());

  while (i < lines.length) {
    const line = lines[i]!;
    const key = `b${k++}`;
    if (!line.trim()) { i++; continue; }

    if (line.trim().startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) code.push(lines[i++]!);
      i++;
      out.push(<pre key={key}><code>{code.join("\n")}</code></pre>);
      continue;
    }
    const h = /^(#{1,4})\s+(.+?)\s*#*$/.exec(line);
    if (h) {
      const level = Math.max(2, h[1]!.length); // the page's title is the only h1
      const Tag = (`h${level}` as "h2" | "h3" | "h4");
      out.push(<Tag key={key} id={level === 2 ? headingId(h[2]!) : undefined}>{inline(h[2]!, key)}</Tag>);
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line.trim())) { out.push(<hr key={key} />); i++; continue; }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!)) quote.push(lines[i++]!.replace(/^>\s?/, ""));
      out.push(<blockquote key={key}>{blocks(quote.join("\n"))}</blockquote>);
      continue;
    }
    const list = /^\s*([-*+]|\d+[.)])\s+/.exec(line);
    if (list) {
      const ordered = /\d/.test(list[1]!);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*([-*+]|\d+[.)])\s+/, ""));
      const Tag = ordered ? "ol" : "ul";
      out.push(<Tag key={key}>{items.map((t, j) => <li key={j}>{inline(t, `${key}-${j}`)}</li>)}</Tag>);
      continue;
    }
    // A line that is only an image becomes a figure, its alt text the caption.
    const fig = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(line.trim());
    if (fig) {
      out.push(
        <figure key={key}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={safeUrl(fig[2]!)} alt={fig[1] ?? ""} loading="lazy" decoding="async" />
          {fig[1] && <figcaption>{fig[1]}</figcaption>}
        </figure>,
      );
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !isBlockStart(lines[i]!)) para.push(lines[i++]!.trim());
    if (!para.length) { para.push(line.trim()); i++; }
    out.push(<p key={key}>{para.map((t, j) => <Fragment key={j}>{j > 0 && " "}{inline(t, `${key}-${j}`)}</Fragment>)}</p>);
  }
  return out;
}
