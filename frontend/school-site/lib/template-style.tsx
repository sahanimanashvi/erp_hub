import fs from "node:fs";
import path from "node:path";

/**
 * A template's stylesheet, inlined.
 *
 * Split out of lib/content.tsx because that module is imported by the section
 * renderers, and the section renderers now also run on the client (the build
 * canvas re-renders them as blocks are dragged in). `node:fs` in that import
 * graph would break the client bundle, so the filesystem read lives here — used
 * only by templates, which are always server components.
 *
 * The files under templates/ are copied verbatim from the designer's source HTML
 * (web-templates/theme-*.html), so restyling a template is a file copy rather
 * than a React change and the two can never drift apart visually. Only one
 * template renders per request, so inlining one stylesheet costs nothing and
 * avoids a second round trip before first paint.
 */
const cache = new Map<string, string>();

export function templateCss(key: string): string {
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let css = "";
  try {
    css = fs.readFileSync(path.join(process.cwd(), "templates", `${key}.css`), "utf8");
  } catch {
    // A template with no stylesheet still renders its markup unstyled, which is
    // ugly but readable — better than a 500 on a school's public homepage.
    css = "";
  }
  cache.set(key, css);
  return css;
}

export function TemplateStyle({ template, fonts }: { template: string; fonts?: string }) {
  return (
    <>
      {fonts && (
        <>
          <link rel="preconnect" href="https://fonts.googleapis.com" />
          <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
          <link rel="stylesheet" href={fonts} />
        </>
      )}
      <style dangerouslySetInnerHTML={{ __html: templateCss(template) }} />
    </>
  );
}
