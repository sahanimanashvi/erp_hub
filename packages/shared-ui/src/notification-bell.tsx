"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, BookOpen, CalendarClock, Check, GraduationCap, Info, Megaphone, Palmtree, Users } from "lucide-react";
import { cn } from "./lib/cn";

export type NotificationItem = {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  read_at?: string | null;
  created_at?: string | null;
  reference_id?: string | null;
};

type ListResult = { items: NotificationItem[] } | NotificationItem[];

/** The event a page fires when it has changed what the bell counts. */
export const NOTIFICATIONS_CHANGED = "skolar:notifications-changed";

/**
 * Tell every bell on the page to recount now.
 *
 * The bell is not on React Query, so `invalidateQueries(["notifications-unread"])`
 * from Messages reached nothing and the badge kept its old number until the
 * next 45-second poll (Parent TEST 2 BUG-02). A page that marks something read
 * (opening a thread, deleting a chat) calls this instead.
 */
export function refreshNotifications(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
}

/**
 * Notification bell, shared across every portal.
 *
 * Presentational + API-agnostic (same contract as {@link ChatWidget}): the host
 * passes the four data functions, which hit `/api/comm/notifications*`. The bell
 * owns its open/closed state and refetches the list each time it's opened.
 *
 * The count is re-asked of the server, not only adjusted here, whenever it may
 * have moved (Parent TEST 2 BUG-02: it changed only on a click in the panel or
 * the 45s poll): on opening the panel, after marking one or all read, when
 * `refreshKey` changes (the host passes the route, so every page change
 * recounts), when the tab comes back into view, and on
 * {@link refreshNotifications}.
 */
export function NotificationBell({
  fetchList,
  fetchUnread,
  markRead,
  markAll,
  emptyLabel = "You're all caught up.",
  hrefFor,
  onNavigate,
  refreshKey,
}: {
  fetchList: () => Promise<ListResult>;
  fetchUnread: () => Promise<{ unread: number }>;
  markRead: (id: string) => Promise<unknown>;
  markAll: () => Promise<unknown>;
  emptyLabel?: string;
  /**
   * Where a notification should take the reader — the module it is about.
   * Route names differ per portal, so the host owns the mapping; return null
   * for kinds with nowhere useful to go and the row stays a plain mark-read.
   */
  hrefFor?: (n: NotificationItem) => string | null | undefined;
  /** Client-side navigation (e.g. next/navigation's router.push). */
  onNavigate?: (href: string) => void;
  /** Recount whenever this changes; the host passes the current path. */
  refreshKey?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirmMarkAll, setConfirmMarkAll] = useState(false);
  const mounted = useRef(true);
  const rootRef = useRef<HTMLDivElement>(null);

  // Close on any click outside the bell, and on Escape.
  //
  // This used to be a `fixed inset-0` backdrop behind the panel, which looked
  // full-screen but was not: every portal's header is `sticky … backdrop-blur`,
  // and an ancestor with a backdrop-filter becomes the containing block for its
  // fixed-position descendants. The backdrop was therefore clipped to the 64px
  // header strip, so only clicks on the header itself closed the panel —
  // clicking the page body or the sidebar did nothing. A document-level
  // listener has no such dependency on stacking or layout.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    // Capture phase: still fires when a handler inside the page stops propagation.
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const refreshCount = useCallback(async () => {
    try {
      const r = await fetchUnread();
      if (mounted.current) setUnread(r?.unread ?? 0);
    } catch {
      /* transient — keep the last known count */
    }
  }, [fetchUnread]);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetchList();
      const arr = Array.isArray(r) ? r : (r?.items ?? []);
      if (mounted.current) setItems(arr);
    } catch {
      /* leave whatever we had */
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [fetchList]);

  // Poll the unread badge in the background so it stays live without the panel open.
  useEffect(() => {
    mounted.current = true;
    refreshCount();
    const t = setInterval(refreshCount, 45_000);
    return () => {
      mounted.current = false;
      clearInterval(t);
    };
  }, [refreshCount]);

  // A page change: whatever the last page did (read a thread, opened a notice)
  // may have moved the count. The mount effect above covers the first render.
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return; }
    void refreshCount();
  }, [refreshKey, refreshCount]);

  // Back to the tab, and a page saying it changed something. The open panel's
  // list is reloaded too, so it never disagrees with the badge above it.
  const openRef = useRef(open);
  useEffect(() => { openRef.current = open; }, [open]);
  useEffect(() => {
    const recount = () => {
      void refreshCount();
      if (openRef.current) void loadList();
    };
    const onVisible = () => { if (document.visibilityState === "visible") recount(); };
    window.addEventListener(NOTIFICATIONS_CHANGED, recount);
    window.addEventListener("focus", recount);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(NOTIFICATIONS_CHANGED, recount);
      window.removeEventListener("focus", recount);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshCount, loadList]);

  function toggle() {
    const next = !open;
    setOpen(next);
    setConfirmMarkAll(false);
    // Opening reloads the list AND the count: the list alone left the badge
    // saying 3 over a panel showing nothing unread.
    if (next) { void loadList(); void refreshCount(); }
  }

  async function onMarkRead(n: NotificationItem) {
    if (n.read_at) return;
    setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)));
    setUnread((u) => Math.max(0, u - 1));
    try {
      await markRead(n.id);
    } catch {
      /* the recount below puts the true number back */
    }
    // The optimistic -1 is only a guess (a message notification read elsewhere
    // already, say); the server has the real count.
    void refreshCount();
  }

  /** Mark read, then go to the module the notification is about. */
  function onSelect(n: NotificationItem) {
    // Not awaited: the read receipt is optimistic already, and waiting on the
    // round trip would delay the navigation for no visible gain.
    void onMarkRead(n);
    const href = hrefFor?.(n);
    if (!href) return;
    setOpen(false);
    if (onNavigate) onNavigate(href);
    else window.location.assign(href);
  }

  async function onMarkAll() {
    const now = new Date().toISOString();
    setItems((prev) => prev.map((x) => ({ ...x, read_at: x.read_at ?? now })));
    setUnread(0);
    try {
      await markAll();
    } catch {
      /* the recount below puts the true number back */
    }
    void refreshCount();
  }

  return (
    // The ref must sit on the wrapper, not the panel: it spans the bell *and*
    // the dropdown, which is what "inside" means for the outside-click check.
    <div ref={rootRef} className="relative">
      <button
        onClick={toggle}
        aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}
        className="relative grid h-10 w-10 place-items-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-ink-800"
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute right-1.5 top-1.5 grid min-w-[1.05rem] place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-4 text-white ring-2 ring-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="absolute right-0 top-full z-20 mt-2 flex max-h-[28rem] w-[22rem] flex-col overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <p className="text-sm font-semibold text-ink-800">Notifications</p>
              {/* Two-step, because this marks EVERY unread notification read at
                  once and there is no undo. It also makes the control safe to
                  exercise deliberately, which an unguarded bulk mutation is
                  not. It asks in the words of what it does: "Clear all" read as
                  deleting them, and a parent cancelled to keep them (PP-013). */}
              {unread > 0 && (
                confirmMarkAll ? (
                  <span className="flex items-center gap-2 text-xs">
                    <span className="text-slate-500">Mark all {unread} as read?</span>
                    <button
                      onClick={() => { setConfirmMarkAll(false); void onMarkAll(); }}
                      className="font-semibold text-brand-600 transition hover:text-brand-700"
                    >Yes</button>
                    <button
                      onClick={() => setConfirmMarkAll(false)}
                      className="font-medium text-slate-400 transition hover:text-slate-600"
                    >Cancel</button>
                  </span>
                ) : (
                  <button
                    onClick={() => setConfirmMarkAll(true)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 transition hover:text-brand-700"
                  >
                    <Check className="h-3.5 w-3.5" /> Mark all read
                  </button>
                )
              )}
            </div>
            <div className="flex-1 overflow-y-auto">
              {loading && items.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-slate-400">Loading…</p>
              ) : items.length === 0 ? (
                <div className="px-4 py-12 text-center">
                  <Bell className="mx-auto mb-2 h-7 w-7 text-slate-300" />
                  <p className="text-sm text-slate-400">{emptyLabel}</p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-50">
                  {items.map((n) => {
                    const long = (n.body ?? "").length > 140 || (n.title ?? "").length > 70;
                    const full = expanded === n.id;
                    return (
                    <li key={n.id}>
                      <button
                        onClick={() => onSelect(n)}
                        title={hrefFor?.(n) ? "Open" : undefined}
                        className={cn(
                          "flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-slate-50",
                          !n.read_at && "bg-brand-50/50",
                        )}
                      >
                        <KindIcon kind={n.kind} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            {/* Wrapped, not cut off: a long notice could not be read (Student BUG-005). */}
                            <span className={cn("break-words text-sm", !full && "line-clamp-2", n.read_at ? "font-medium text-slate-700" : "font-semibold text-ink-900")}>
                              {n.title}
                            </span>
                            {!n.read_at && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" />}
                          </span>
                          {n.body && <span className={cn("mt-0.5 block whitespace-pre-line break-words text-xs text-slate-500", !full && "line-clamp-3")}>{n.body}</span>}
                          {n.created_at && <span className="mt-0.5 block text-[11px] text-slate-400">{timeAgo(n.created_at)}</span>}
                        </span>
                      </button>
                      {long && (
                        <button type="button" onClick={() => setExpanded(full ? null : n.id)} className="mb-2 ml-14 text-[11px] font-semibold text-brand-600 hover:text-brand-700">
                          {full ? "Show less" : "Read all"}
                        </button>
                      )}
                    </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function KindIcon({ kind }: { kind: string }) {
  const map: Record<string, { Icon: typeof Bell; cls: string }> = {
    announcement: { Icon: Megaphone, cls: "bg-amber-100 text-amber-600" },
    assignment: { Icon: BookOpen, cls: "bg-sky-100 text-sky-600" },
    grade: { Icon: GraduationCap, cls: "bg-emerald-100 text-emerald-600" },
    exam: { Icon: CalendarClock, cls: "bg-brand-100 text-brand-600" },
    meeting: { Icon: Users, cls: "bg-violet-100 text-violet-600" },
    holiday: { Icon: Palmtree, cls: "bg-brand-100 text-brand-600" },
    holiday_reminder: { Icon: Palmtree, cls: "bg-brand-100 text-brand-600" },
  };
  const { Icon, cls } = map[kind] ?? { Icon: Info, cls: "bg-slate-100 text-slate-500" };
  return (
    <span className={cn("mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full", cls)}>
      <Icon className="h-4 w-4" />
    </span>
  );
}

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const s = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}
