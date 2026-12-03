/**
 * Print only the element marked `print-root`, through the shell's print
 * isolation (globals.css: body.print-isolate). A plain window.print() prints the
 * app shell, whose scrolling frame cuts the page off, and came out blank or as
 * a screenshot of the screen.
 *
 * `title` names the file when the browser saves the print as a PDF: it offers
 * the page's title, which was blank or the portal's own name, so every PDF had
 * to be named by hand (Principal BUG-211).
 */
export function printIsolated(title?: string): void {
  const before = document.title;
  // Without one, the screen's own heading and today's date: "Fee Demand
  // Receipt 2026-11-16", not the portal's name, on every PDF.
  title ??= [document.querySelector("header h1")?.textContent?.trim(), new Date().toLocaleDateString("en-CA")].filter(Boolean).join(" ");
  if (title) document.title = title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  document.body.classList.add("print-isolate");
  const done = () => {
    document.body.classList.remove("print-isolate");
    if (title) document.title = before;
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
}
