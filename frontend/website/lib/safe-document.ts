/**
 * Showing, printing and saving a document the SERVER rendered (a certificate, a
 * report card, a hall ticket) without letting it run script in the portal.
 *
 * Why this exists: a certificate's HTML is the school's template with a
 * student's and guardian's names in it, and those names can come from the
 * PUBLIC admission enquiry form. The portals used to put that HTML in an
 * unsandboxed `<iframe srcDoc>` and `document.write` it into a same-origin
 * window, so `<img src=x onerror=…>` as a child's name ran with the viewer's
 * session — and the access token lives in localStorage. The server now escapes
 * every value (erp-service doc_issue.render_parts), and this file makes sure
 * that, even if something unescaped gets through (or was stored before the
 * fix), it is inert on screen, on paper and on disk:
 *
 *  - On screen: `<iframe sandbox="">` — no scripts, an opaque origin, no forms,
 *    no pop-ups, no top navigation. `DOCUMENT_SANDBOX` below.
 *  - On paper: a hidden `<iframe sandbox="allow-same-origin allow-modals">`.
 *    No `allow-scripts`, so nothing inside can run; `allow-same-origin` only so
 *    THIS page can call `print()` on it (that pair is safe; the dangerous pair
 *    is allow-scripts + allow-same-origin). No `document.write`.
 *  - Everywhere: `inertDocumentHtml` strips scripts, frames, forms, event
 *    handlers and `javascript:` URLs, and puts a `script-src 'none'` CSP as the
 *    first element of the head — so a saved .html file opened later is inert too.
 */

/** For `<iframe sandbox={DOCUMENT_SANDBOX}>`: every restriction on, nothing allowed. */
export const DOCUMENT_SANDBOX = "";

/** The CSP a rendered document carries inside itself. Styles and images only. */
const DOCUMENT_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "style-src 'self' 'unsafe-inline' https:",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https:",
].join("; ");

/** Elements that can run, embed, submit, redirect or re-parse differently. */
const DROP = [
  "script", "iframe", "frame", "frameset", "object", "embed", "applet", "portal",
  "form", "base", "meta[http-equiv]", "noscript", "noembed", "noframes", "template",
  "link:not([rel~='stylesheet'])",
].join(",");

const URL_ATTRS = new Set(["href", "src", "action", "formaction", "xlink:href", "background", "poster", "data", "ping"]);
// An SVG data: URL is fine in an <img> (no script runs in an image), so it stays.
const BAD_URL = /^(javascript|vbscript|data:text\/html|data:application\/xhtml)/i;

/**
 * The document with everything active removed, as a complete HTML string.
 * Returns "" where there is no DOM (server render) — callers render nothing then.
 */
export function inertDocumentHtml(html: string): string {
  if (!html || typeof DOMParser === "undefined") return "";
  // A DOMParser document never runs script or loads anything.
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll(DROP).forEach((el) => el.remove());
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.replace(/[\u0000- \u007f-\u009f]/g, "");
      if (name.startsWith("on") || name === "srcdoc" || name === "formaction") {
        el.removeAttribute(attr.name);
      } else if (URL_ATTRS.has(name) && BAD_URL.test(value)) {
        el.removeAttribute(attr.name);
      } else if (name === "style" && /expression\s*\(|javascript:/i.test(value)) {
        el.removeAttribute(attr.name);
      }
    }
  }
  const meta = doc.createElement("meta");
  meta.setAttribute("http-equiv", "Content-Security-Policy");
  meta.setAttribute("content", DOCUMENT_CSP);
  doc.head.prepend(meta);
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

/**
 * Print a rendered document — and only it — from a hidden, script-less frame.
 * Returns false only when there is no page to attach the frame to.
 */
export function printDocument(html: string): boolean {
  const safe = inertDocumentHtml(html);
  if (!safe || typeof document === "undefined" || !document.body) return false;
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.addEventListener("load", () => {
    // A tick for layout: printing at once can capture a blank page.
    setTimeout(() => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } finally {
        setTimeout(() => frame.remove(), 60_000);
      }
    }, 250);
  }, { once: true });
  frame.srcdoc = safe;
  document.body.appendChild(frame);
  return true;
}

/** Save a rendered document as a standalone .html file (inert when opened later). */
export function downloadDocument(html: string, fileName: string): void {
  const safe = inertDocumentHtml(html);
  if (!safe) return;
  const url = URL.createObjectURL(new Blob([safe], { type: "text/html;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Escape text for an HTML template string built in the browser. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
