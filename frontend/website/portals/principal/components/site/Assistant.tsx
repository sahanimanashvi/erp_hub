"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check, CircleDashed, Globe, Loader2, Send, Sparkles, Square, TriangleAlert,
} from "lucide-react";
import { useSiteAgent, type ImportRun } from "@principal/lib/site-agent";
import type { SiteBrief } from "@principal/lib/site-brief";

/**
 * The assistant, docked in the editor's tool rail.
 *
 * Not the floating bubble the other portals use: on this screen the page *is*
 * the answer, and a panel that covers the canvas would hide the thing it is
 * changing. It sits beside the page, and every edit it makes appears to its
 * right as it is made.
 *
 * There is deliberately no "apply these changes?" step. Everything the
 * assistant does is a draft — nothing reaches the public site until Publish —
 * and one Ctrl+Z undoes a whole turn, so watching it happen is both safer and
 * more useful than reading a description of what would happen.
 */

const SUGGESTIONS = [
  "Write an About page for our school",
  "Add a fee structure table",
  "Make the header stickier and the colours warmer",
];

/**
 * The session is opened by the editor, not here.
 *
 * Both halves of the screen need it: this panel shows the conversation, and the
 * preview beside it shows a "still building" cover while a rebuild is running.
 * Owning it one level up is what keeps those two from disagreeing about whether
 * anything is happening.
 */
export type Agent = ReturnType<typeof useSiteAgent>;

export function Assistant({
  agent,
  brief,
  currentPath,
}: {
  agent: Agent;
  /** The form they just filled in, handed over by /website/new. */
  brief?: SiteBrief | null;
  /** Which page the principal is looking at, sent with each message. */
  currentPath?: string;
}) {
  const { messages, send, startBuild, stop, busy, ready, error, reconnecting, importRun } = agent;
  const [input, setInput] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  // Fire the build once the session is live, and exactly once. The guard is a
  // ref rather than state because React's dev-mode double-mount would otherwise
  // build someone's whole website twice.
  const fired = useRef(false);
  useEffect(() => {
    if (!ready || !brief || fired.current) return;
    fired.current = true;
    void startBuild(brief);
  }, [ready, brief, startBuild]);

  const submit = (text: string) => {
    if (!text.trim() || busy) return;
    setInput("");
    // Which page they are looking at is the whole of the context now — the
    // assistant reads the page itself with read_page_html rather than being
    // handed a model of it.
    void send(text, { page: currentPath ?? "" });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-slate-100 px-3.5 py-3">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-brand-600 to-brand-800 text-white">
          <Sparkles className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold leading-tight text-slate-900">Website assistant</p>
          <p className="text-[10.5px] text-slate-400">
            {error
              ? "Not available"
              : reconnecting
                ? "Reconnecting — the build is still running"
                : ready
                  ? "Powered by Claude · edits the page as you ask"
                  : "Starting…"}
          </p>
        </div>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
        {importRun && <ImportProgress run={importRun} />}

        {messages.length === 0 && !error && !importRun && (
          <>
            <p className="rounded-xl rounded-tl-sm bg-slate-50 px-3 py-2.5 text-[12.5px] leading-relaxed text-slate-600">
              Tell me what you want on this page and I&apos;ll build it — you&apos;ll see each change
              land as I make it. Nothing goes live until you press Publish.
            </p>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => submit(s)}
                  disabled={!ready}
                  className="rounded-full border border-brand-200 bg-white px-2.5 py-1 text-[11px] font-medium text-brand-700 transition hover:bg-brand-50 disabled:opacity-40"
                >
                  {s}
                </button>
              ))}
            </div>
          </>
        )}

        {messages.map((m, i) =>
          m.role === "note" ? (
            <p
              key={i}
              className="flex items-center gap-1.5 pt-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400"
            >
              <span className="h-px flex-1 bg-slate-100" />
              {m.text}
              <span className="h-px flex-1 bg-slate-100" />
            </p>
          ) : (
          <div key={i} className={m.role === "user" ? "flex justify-end" : ""}>
            <div
              className={
                m.role === "user"
                  ? "max-w-[88%] rounded-xl rounded-br-sm bg-brand-600 px-3 py-2 text-[12.5px] leading-relaxed text-white"
                  : "rounded-xl rounded-tl-sm bg-slate-50 px-3 py-2 text-[12.5px] leading-relaxed text-slate-700"
              }
            >
              {/* What it did, listed above what it said — by the time the words
                  arrive the changes are already on the page. */}
              {!!m.acting?.length && (
                <div className="mb-1.5 space-y-0.5">
                  {m.acting.map((tool, j) => (
                    <p key={j} className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                      <span className="h-1 w-1 rounded-full bg-brand-400" />
                      {readable(tool)}
                    </p>
                  ))}
                </div>
              )}
              {m.text && <span className="whitespace-pre-wrap">{m.text}</span>}
            </div>
          </div>
          ),
        )}

        {busy && (
          <p className="flex items-center gap-1.5 px-1 text-[11.5px] text-slate-400">
            <Loader2 className="h-3 w-3 animate-spin" />
            {importRun?.current ? `${importRun.current}…` : "Working on the page…"}
          </p>
        )}
        {reconnecting && !error && (
          <p className="flex items-center gap-1.5 rounded-lg bg-slate-50 px-3 py-2 text-[11.5px] leading-relaxed text-slate-600">
            <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
            Lost the connection to the assistant. It is still working on the
            server — reconnecting.
          </p>
        )}
        {error && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-[11.5px] leading-relaxed text-amber-800">{error}</p>
        )}
      </div>

      <form
        onSubmit={(e) => { e.preventDefault(); submit(input); }}
        className="flex items-center gap-1.5 border-t border-slate-100 p-2.5"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={!ready || !!error}
          placeholder={ready ? "Ask for a change…" : "Starting…"}
          className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-[13px] outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-50"
        />
        {busy ? (
          <button
            type="button"
            onClick={() => void stop()}
            title="Stop"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-200 text-slate-700 transition hover:bg-slate-300"
          >
            <Square className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim() || !ready}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-600 text-white transition hover:bg-brand-700 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        )}
      </form>
    </div>
  );
}

/**
 * The build, as a checklist that ticks itself off.
 *
 * A whole site is ten to twenty minutes of watching, which is far too long to
 * sit behind a spinner. What makes that wait bearable is not a percentage but
 * the page names: a principal who can see "Admissions" go by knows the thing is
 * working on their website, and knows what is still coming.
 *
 * It stays on screen after the run so the summary — what was built, what
 * failed, what was left out — is still readable when they come back to it.
 */
export function ImportProgress({ run }: { run: ImportRun }) {
  const finished = run.stage === "finished";
  const pct = run.total ? Math.round((run.done / run.total) * 100) : 0;

  return (
    <div className="rounded-xl border border-brand-100 bg-brand-50/50 p-3">
      <div className="flex items-start gap-2">
        <Globe className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-bold leading-tight text-slate-900">
            {finished
              ? run.stopped
                ? "Stopped"
                : run.url ? "Rebuilt from your old site" : "Your website is built"
              : run.url ? "Rebuilding your website" : "Building your website"}
          </p>
          <p className="truncate text-[11px] text-slate-500">
            {run.siteTitle || run.url || "From the answers you gave"}
          </p>
        </div>
      </div>

      {!finished && (
        <div className="mt-2.5">
          <div className="h-1 overflow-hidden rounded-full bg-brand-100">
            <div
              className="h-full rounded-full bg-brand-600 transition-all duration-500"
              style={{ width: `${Math.max(pct, 4)}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            {run.total
              ? `Page ${Math.min(run.done + 1, run.total)} of ${run.total} · ${run.current}`
              : run.current}
          </p>
        </div>
      )}

      {run.pages.length > 0 && (
        <ul className="mt-2.5 space-y-1">
          {run.pages.map((page, i) => {
            const state = run.failed.includes(page.title)
              ? "failed"
              : i < run.done
                ? "done"
                : i === run.done && !finished
                  ? "doing"
                  : "waiting";
            return (
              <li key={`${page.title}:${i}`} className="flex items-center gap-1.5 text-[11.5px]">
                {state === "done" && <Check className="h-3 w-3 shrink-0 text-emerald-600" />}
                {state === "failed" && (
                  <TriangleAlert className="h-3 w-3 shrink-0 text-amber-600" />
                )}
                {state === "doing" && (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-brand-600" />
                )}
                {state === "waiting" && (
                  <CircleDashed className="h-3 w-3 shrink-0 text-slate-300" />
                )}
                <span
                  className={
                    state === "waiting"
                      ? "truncate text-slate-400"
                      : state === "failed"
                        ? "truncate text-amber-700"
                        : "truncate text-slate-700"
                  }
                >
                  {page.title}
                  {page.is_home && <span className="text-slate-400"> · home</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {run.note && (
        <p className="mt-2.5 rounded-lg bg-amber-50 px-2.5 py-2 text-[11px] leading-relaxed text-amber-800">
          {run.note}
        </p>
      )}

      {/* Said plainly rather than hidden: a page the build chose not to write
          is a page of the principal's own website that is not here, and they
          need to know its name to ask for it. */}
      {finished && run.skipped.length > 0 && (
        <p className="mt-2.5 rounded-lg bg-white/70 px-2.5 py-2 text-[11px] leading-relaxed text-slate-600">
          Not included: {run.skipped.join(", ")}. Ask below and I&apos;ll build any of
          them.
        </p>
      )}

      {finished && (
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          {run.stopped
            ? `Stopped after ${run.built} of ${run.total} pages. Everything built so far is saved as a draft.`
            : "Nothing is live yet — look through it, then press Publish."}
        </p>
      )}
    </div>
  );
}

/** Tool names are an implementation detail; a principal reads plain verbs. */
function readable(tool: string): string {
  return (
    {
      list_pages: "Checking your pages",
      read_page_html: "Reading the page",
      get_site_css: "Checking the design",
      list_media: "Looking through your photographs",
      write_page: "Writing the page",
      set_site_css: "Designing the site",
      set_site_js: "Adding the site's behaviour",
      add_page: "Creating a page",
      open_page: "Opening another page",
      delete_page: "Removing a page",
      map_website: "Surveying your old website",
      read_website: "Reading a page of your old site",
      import_image: "Bringing a photograph across",
      import_images: "Bringing the photographs across",
    }[tool] ?? tool.replace(/_/g, " ")
  );
}
