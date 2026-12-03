"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getAccessToken } from "@skolar/api";
import type { SiteBrief } from "./site-brief";

/**
 * The website assistant, as the editor talks to it.
 *
 * The agent loop runs on the server and writes pages through the CMS API
 * directly, so this hook does not apply edits any more — it listens. Words
 * stream in as they are typed, progress arrives while a site is being built,
 * and a `refresh` says "that page changed, reload what you are showing".
 *
 * It used to be the assistant's hands: a page was a list of blocks the editor
 * held in state, so every edit had to be applied here and acknowledged back. A
 * page is a written HTML document now, with no client-side model to conflict
 * with, so that round trip bought nothing and made every write wait on a
 * browser tab.
 *
 * `fetch` rather than `EventSource`: EventSource cannot carry an Authorization
 * header, and this stream can rewrite a school's whole website.
 */

export type ChatMsg = {
  // "note" is the assistant's own progress marker during an import — "Building
  // Admissions". It is a role rather than a flag because it also breaks the
  // bubble: without it, fifteen pages of replies concatenate into one.
  role: "user" | "assistant" | "note";
  text: string;
  acting?: string[];
};

/** Told when a page the editor may be showing has been rewritten. */
export type OnRefresh = (path: string) => void;

/** One page of the build. `url` is the old site's page, empty when there is none. */
export type ImportPage = { title: string; url: string; is_home: boolean };

/**
 * A "build my website" run, as the panel draws it.
 *
 * Held separately from the chat transcript because it answers a different
 * question. The transcript says what the assistant is saying; this says how far
 * through someone's website it is — which, for the fifteen minutes it takes, is
 * the only thing the principal actually wants to know.
 */
export type ImportRun = {
  /** The old site being rebuilt, or "" when the build is from the form alone. */
  url: string;
  siteTitle: string;
  pages: ImportPage[];
  skipped: string[];
  stage: "surveying" | "identity" | "page" | "review" | "finished";
  done: number;
  total: number;
  current: string;
  built: number;
  failed: string[];
  stopped: boolean;
  ok: boolean;
  /** Something the run wants to say before it finishes — an unreadable old site. */
  note: string;
};

// Same-origin in every deployment: the portal's /api rewrite forwards to the
// gateway server-side. Written as the literal process.env expression because
// that is the only form Next inlines at build time.
const BASE =
  (typeof process !== "undefined" ? process.env.NEXT_PUBLIC_API_URL : undefined) ??
  "http://localhost:8000";

const auth = () => ({
  "content-type": "application/json",
  authorization: `Bearer ${getAccessToken() ?? ""}`,
});

export function useSiteAgent(onRefresh: OnRefresh) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [importRun, setImportRun] = useState<ImportRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The stream dropped and is being re-established. Distinct from `error`: the
  // build is still running on the server, so this is a notice, not a failure.
  const [reconnecting, setReconnecting] = useState(false);

  const sessionRef = useRef<string | null>(null);
  // True when this editor attached to a build that was already running. The
  // build form must not be submitted again on top of it.
  const rejoinedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  // The callback closes over editor state; the stream is opened once. A ref is
  // what keeps the long-lived reader calling the current one rather than the
  // one that existed at session start.
  const refreshRef = useRef(onRefresh);
  useEffect(() => { refreshRef.current = onRefresh; }, [onRefresh]);

  const say = useCallback((text: string) => {
    setMessages((m) => {
      const last = m[m.length - 1];
      if (last?.role === "assistant") {
        // Two turns' words run into one bubble, and the second starts flush
        // against the first's full stop: "already.I can't" (Principal BUG-147).
        const gap = /[.!?:]$/.test(last.text) && /^[A-Z]/.test(text) ? " " : "";
        return [...m.slice(0, -1), { ...last, text: last.text + gap + text }];
      }
      return [...m, { role: "assistant", text }];
    });
  }, []);

  const note = useCallback((tool: string) => {
    setMessages((m) => {
      const last = m[m.length - 1];
      if (last?.role === "assistant") {
        // Each kind of step once per reply: "Checking your pages" twice read
        // like a stutter (BUG-147).
        if (last.acting?.includes(tool)) return m;
        return [...m.slice(0, -1), { ...last, acting: [...(last.acting ?? []), tool] }];
      }
      return [...m, { role: "assistant", text: "", acting: [tool] }];
    });
  }, []);

  /** A progress marker in the transcript, which also starts a fresh bubble. */
  const mark = useCallback((text: string) => {
    setMessages((m) => [...m, { role: "note", text }]);
  }, []);

  /** Open a session and read its stream until the editor closes. */
  useEffect(() => {
    let closed = false;
    const controller = new AbortController();
    abortRef.current = controller;

    (async () => {
      try {
        const res = await fetch(`${BASE}/api/ai/site/session`, {
          method: "POST", headers: auth(), body: "{}", signal: controller.signal,
        });
        const open = await res.json();
        if (!open.session_id) {
          setError(open.error ?? "The assistant could not be started.");
          return;
        }
        // React's dev-mode double-mount runs this effect twice, and the first
        // run's POST has already created a session by the time its cleanup
        // fires — with the id still unresolved, so the cleanup below cannot see
        // it. Closing it here is what stops a mounted editor from leaving a
        // spare subprocess behind for the reaper to find half an hour later.
        if (closed) {
          void fetch(`${BASE}/api/ai/site/session/${open.session_id}`, {
            method: "DELETE", headers: auth(), keepalive: true,
          }).catch(() => {});
          return;
        }
        sessionRef.current = open.session_id;
        // The server handed back a session that is already building — this
        // editor was reopened while a run was going. The panel is filled in
        // from the `import_resumed` event the stream opens with, so there is
        // nothing to do here but not start a second build.
        if (open.resumed) {
          rejoinedRef.current = true;
          setBusy(true);
        }

        // Reconnect rather than give up.
        //
        // Building a site takes ten to twenty minutes, and an SSE connection
        // held open that long will not always survive: a laptop sleeps, a proxy
        // reaps an idle-looking stream, a phone changes network. The build
        // itself runs on the server and carries on regardless — but this loop
        // used to end at the first disconnection, leaving the principal
        // watching a progress bar that had silently stopped being told
        // anything. On reconnect the server re-sends the run's state
        // (`import_resumed`), so the panel catches up rather than restarting.
        let attempt = 0;
        while (!closed) {
          try {
            const stream = await fetch(
              `${BASE}/api/ai/site/session/${open.session_id}/stream`,
              { headers: auth(), signal: controller.signal },
            );
            if (stream.status === 404) {
              // The session is gone — reaped, or the server restarted. There is
              // nothing to reconnect to, and retrying would spin forever.
              setError("The assistant's session has closed. Reload the editor.");
              return;
            }
            if (!stream.body) throw new Error("The assistant's stream did not open.");
            attempt = 0;
            setReconnecting(false);

            const reader = stream.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            let event = "";

            while (!closed) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              // SSE frames are separated by a blank line; a chunk can split one
              // anywhere, so only whole frames are consumed and the rest is kept.
              let cut: number;
              while ((cut = buffer.indexOf("\n\n")) !== -1) {
                const frame = buffer.slice(0, cut);
                buffer = buffer.slice(cut + 2);
                for (const line of frame.split("\n")) {
                  if (line.startsWith("event: ")) event = line.slice(7).trim();
                  else if (line.startsWith("data: ")) {
                    const data = JSON.parse(line.slice(6)) as Record<string, never>;
                    handle(event, data);
                  }
                }
              }
            }
          } catch (e) {
            if ((e as Error).name === "AbortError" || closed) return;
            // Fall through to the backoff below: a failed connect and a dropped
            // one are the same problem and get the same answer.
          }
          if (closed) return;
          setReconnecting(true);
          // 1s, 2s, 4s … capped at 15s. Long enough not to hammer a server that
          // is restarting, short enough that a blink is invisible.
          const wait = Math.min(1000 * 2 ** attempt, 15_000);
          attempt += 1;
          await new Promise((r) => setTimeout(r, wait));
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message);
      }
    })();

    function handle(event: string, data: Record<string, never>) {
      if (event === "ready") { setReady(true); return; }
      if (event === "delta") { say(String(data.text ?? "")); return; }
      if (event === "acting") { note(String(data.tool ?? "")); return; }
      if (event === "error") { setError(String(data.message ?? "")); setBusy(false); return; }
      if (event === "done") { setBusy(false); return; }

      if (event === "import_started") {
        const url = String(data.url ?? "");
        const opening = url ? "Reading your current website" : "Reading your answers";
        setImportRun({
          url, siteTitle: String(data.site_title ?? ""), pages: [], skipped: [],
          stage: "surveying", done: 0, total: 0, current: opening,
          built: 0, failed: [], stopped: false, ok: false, note: "",
        });
        mark(opening);
        return;
      }
      // The build gave up before writing anything — a website that could not be
      // read, nothing to build. Surfaced as an error rather than swallowed: it
      // used to be emitted and never handled, so a failed import looked to the
      // principal like an assistant that simply stopped.
      if (event === "import_error") {
        setError(String(data.message ?? "The build could not be started."));
        return;
      }
      // The run has something to say that is not a failure — most often that
      // the old site turned out to be unreadable and it is carrying on from the
      // form instead. Said in the panel, because it changes what they get.
      if (event === "import_note") {
        const message = String(data.message ?? "");
        setImportRun((r) => r && { ...r, url: "", note: message });
        mark(message);
        return;
      }
      // Reconnected mid-build: the server has sent the whole run's state.
      // Replaces whatever the panel had rather than merging, because what
      // arrives is authoritative and what is held may be a quarter of an hour
      // out of date.
      if (event === "import_resumed") {
        const pages = (data.pages ?? []) as unknown as ImportPage[];
        setImportRun({
          url: String(data.url ?? ""),
          siteTitle: String(data.site_title ?? ""),
          pages,
          skipped: (data.skipped ?? []) as unknown as string[],
          stage: String(data.stage ?? "page") as ImportRun["stage"],
          done: Number(data.done ?? 0),
          total: Number(data.total ?? pages.length),
          current: String(data.current ?? ""),
          built: Number(data.done ?? 0),
          failed: (data.failed ?? []) as unknown as string[],
          stopped: false,
          ok: false,
          note: "",
        });
        setBusy(true);
        return;
      }
      if (event === "import_plan") {
        setImportRun((r) => r && {
          ...r,
          siteTitle: String(data.site_title ?? ""),
          pages: (data.pages ?? []) as unknown as ImportPage[],
          skipped: (data.skipped ?? []) as unknown as string[],
          total: ((data.pages ?? []) as unknown as ImportPage[]).length,
        });
        return;
      }
      if (event === "import_step") {
        const stage = String(data.stage ?? "page") as ImportRun["stage"];
        const title = String(data.title ?? "");
        setImportRun((r) => r && {
          ...r, stage,
          done: Number(data.done ?? r.done),
          total: Number(data.total ?? r.total),
          current: title,
        });
        // Each step is its own bubble in the transcript, so the reply about
        // page nine is not glued to the reply about page eight.
        mark(stage === "page" ? `Building ${title}` : title);
        return;
      }
      if (event === "import_done") {
        setImportRun((r) => r && {
          ...r, stage: "finished",
          ok: Boolean(data.ok),
          stopped: Boolean(data.stopped),
          built: Number(data.built ?? r.done),
          failed: (data.failed ?? []) as unknown as string[],
          current: "",
        });
        return;
      }
      // The assistant has written something. Reload the preview so the
      // principal sees the page as a visitor would, not as a diff.
      if (event === "refresh") refreshRef.current(String(data.path ?? ""));
    }

    return () => {
      closed = true;
      controller.abort();
      const sid = sessionRef.current;
      // Best-effort: this frees a subprocess on the server. keepalive lets it
      // outlive the page when the editor is closed rather than unmounted.
      if (sid) {
        void fetch(`${BASE}/api/ai/site/session/${sid}`, {
          method: "DELETE", headers: auth(), keepalive: true,
        }).catch(() => {});
      }
    };
  }, [say, note, mark]);

  /**
   * Hand the server a current token every few minutes.
   *
   * Every page the assistant writes goes through the CMS carrying the
   * principal's own access token, and those last fifteen minutes — less than a
   * site takes to build. Without this the writes start failing 401 partway
   * through, which surfaces as the assistant reporting that it could not save
   * the page rather than as anything that looks like an expired login.
   *
   * Only while something is actually running: an idle editor does not need to
   * hold a session open, and the reaper is entitled to collect it.
   */
  useEffect(() => {
    const running = busy || (importRun !== null && importRun.stage !== "finished");
    if (!running) return;
    const id = setInterval(() => {
      const sid = sessionRef.current;
      if (!sid) return;
      void fetch(`${BASE}/api/ai/site/session/${sid}/keepalive`, {
        method: "POST", headers: auth(),
      }).catch(() => {
        /* a missed ping is harmless; the next one is five minutes away */
      });
    }, 5 * 60 * 1000);
    return () => clearInterval(id);
  }, [busy, importRun]);

  const send = useCallback(
    async (text: string, context: unknown) => {
      const sid = sessionRef.current;
      if (!sid || busy || !text.trim()) return;
      setMessages((m) => [...m, { role: "user", text: text.trim() }]);
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`${BASE}/api/ai/site/session/${sid}/message`, {
          method: "POST", headers: auth(),
          body: JSON.stringify({ message: text.trim(), context }),
        });
        if (!res.ok) throw new Error("The assistant did not accept that.");
      } catch (e) {
        setError((e as Error).message);
        setBusy(false);
      }
    },
    [busy],
  );

  /**
   * Build the school's website from the form they filled in.
   *
   * One POST; everything after it arrives on the stream that is already open.
   * The server drives the whole run — read the old site if they gave one,
   * design, a turn per page, a review — so this side has nothing to sequence
   * and nothing to retry.
   */
  const startBuild = useCallback(async (brief: SiteBrief) => {
    const sid = sessionRef.current;
    if (!sid || busy || rejoinedRef.current) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${BASE}/api/ai/site/session/${sid}/build`, {
        method: "POST", headers: auth(), body: JSON.stringify(brief),
      });
      const out = await res.json();
      if (!res.ok || out.accepted === false) {
        throw new Error(out.reason ?? "The build could not be started.");
      }
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }, [busy]);

  const stop = useCallback(async () => {
    const sid = sessionRef.current;
    if (!sid) return;
    await fetch(`${BASE}/api/ai/site/session/${sid}/stop`, { method: "POST", headers: auth() });
    setBusy(false);
  }, []);

  return {
    messages, send, startBuild, stop, busy, ready, error, reconnecting, importRun,
  };
}
