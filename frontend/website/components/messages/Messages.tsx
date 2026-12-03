"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive, ArchiveRestore, ArrowLeft, Ban, Bell, BellOff, Check, CheckCheck, EllipsisVertical, FileText, Flag,
  Image as ImageIcon, Loader2, Mail, MessageSquarePlus, Paperclip, Pencil, Search, Send, Trash2, Users, X,
} from "lucide-react";
import {
  api, MESSAGE_REPORT_REASONS, type CommConversation, type CommMessage, type MessageReportReason,
} from "@skolar/api";
import { refreshNotifications } from "@skolar/ui";
import { MSG_UNREAD_KEY } from "./unread";

type Contact = { user_id: string; name: string; role: string; kind: string; last_seen?: string | null };
type Draft = { file_name: string; content_type: string; data_b64: string; size: number };
type Kind = "staff" | "parent" | "student";

/** How the host portal writes a day and a time. The parent portal passes its
 *  saved date format; the others take the readable default below. */
export type MessagesDates = {
  day: (iso: string, opts?: { year?: boolean; weekday?: boolean }) => string;
  time: (iso: string) => string;
};

/** A filter chip for one kind of person ("Teachers", "Parents"). */
export type PeopleFilter = { key: string; label: string; kind: Kind };

/** What the server takes for one message (`max_length` in comm-service). */
const MAX_MESSAGE = 4000;
/** The server's limits for files (comm-service schemas): photos and PDFs, 3 of 5 MB. */
const FILE_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const FILE_MAX = 5 * 1024 * 1024;
const FILES_MAX = 3;
/** A sender may change or delete a message this long after sending it (enforced by the server). */
const EDIT_MS = 15 * 60 * 1000;
/** Seen this recently reads as "Online" (comm-service presence.ONLINE_WINDOW). */
const ONLINE_MS = 2 * 60 * 1000;

const SORTS = [
  { key: "latest", label: "Latest first" },
  { key: "unread", label: "Unread first" },
  { key: "name", label: "Name A-Z" },
] as const;
type SortKey = (typeof SORTS)[number]["key"];

const DEFAULT_DATES: MessagesDates = {
  day: (iso, opts) => {
    try {
      return new Date(iso).toLocaleDateString("en-IN", {
        day: "2-digit", month: "short", ...(opts?.year === false ? {} : { year: "numeric" }),
        ...(opts?.weekday ? { weekday: "short" } : {}),
      });
    } catch { return ""; }
  },
  time: (iso) => {
    try { return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }); } catch { return ""; }
  },
};

function initials(name: string): string {
  return name.split(" ").filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";
}
const dayKey = (iso: string | Date) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};
function relativeDay(iso: string): "today" | "yesterday" | null {
  const today = new Date();
  if (dayKey(iso) === dayKey(today)) return "today";
  if (dayKey(iso) === dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) return "yesterday";
  return null;
}
function dayLabel(iso: string, dates: MessagesDates): string {
  const rel = relativeDay(iso);
  return rel === "today" ? "Today" : rel === "yesterday" ? "Yesterday" : dates.day(iso, { weekday: true });
}
/** The list's date: the time today, "Yesterday", then the day (Teacher BUG-022). */
function listDate(iso: string | null, dates: MessagesDates): string {
  if (!iso || Number.isNaN(new Date(iso).getTime())) return "";
  const rel = relativeDay(iso);
  if (rel === "today") return dates.time(iso);
  if (rel === "yesterday") return "Yesterday";
  return dates.day(iso, { year: new Date(iso).getFullYear() !== new Date().getFullYear() });
}
function isOnline(seen: string | null | undefined): boolean {
  if (!seen) return false;
  const t = new Date(seen).getTime();
  return !Number.isNaN(t) && Date.now() - t < ONLINE_MS;
}
/** "Online", "Last seen today at 10:58 am", or nothing when we do not know. */
function presenceText(seen: string | null | undefined, dates: MessagesDates): string {
  if (!seen || Number.isNaN(new Date(seen).getTime())) return "";
  if (isOnline(seen)) return "Online";
  const rel = relativeDay(seen);
  if (rel) return `Last seen ${rel} at ${dates.time(seen)}`;
  return `Last seen ${dates.day(seen, { year: false })}`;
}
/** One thread from its pages: by id (a later copy wins, so a fresh read_at or
 *  edit replaces the old one), in reading order. */
function mergeThread(a: CommMessage[], b: CommMessage[]): CommMessage[] {
  const byId = new Map<string, CommMessage>();
  for (const m of a) byId.set(m.id, m);
  for (const m of b) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) =>
    x.created_at === y.created_at ? (x.id < y.id ? -1 : 1) : x.created_at < y.created_at ? -1 : 1);
}
function readFile(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",", 2)[1] ?? "");
    r.onerror = () => reject(new Error("Couldn't read that file."));
    r.readAsDataURL(f);
  });
}

/**
 * Direct 1:1 conversations, the same screen on the parent, staff and student
 * portals.
 *
 * It began as the parent's page (Parent BUG-057 to BUG-068). The staff page was
 * a copy from before any of that and lacked all of it: no ticks, no archive, no
 * search over the list, no unread badge, no dates (Teacher TEST 2 BUG-021,
 * BUG-022). One component, so a portal cannot fall behind again.
 *
 * The list can be searched (names, role, last message), filtered and sorted;
 * each row has the last message, its date, an unread count and whether the
 * other person is online. A thread can be marked unread, muted, archived or
 * deleted for yourself (Parent BUG-063). The thread groups messages by day,
 * marks where the unread ones begin (Teacher BUG-001), shows sent and read
 * ticks that follow the other side's reading within seconds (Parent TEST 2
 * BUG-03), and your own message can be edited or deleted for 15 minutes from a
 * menu that is always there, touch screens included (Parent BUG-064).
 */
export function Messages({
  subtitle,
  dates = DEFAULT_DATES,
  peopleFilters = [],
  noContacts = "No contacts found.",
  askInstead,
}: {
  subtitle: string;
  dates?: MessagesDates;
  /** Chips beside All / Unread / Archived, one per kind of person. */
  peopleFilters?: PeopleFilter[];
  /** The contact picker's empty state. */
  noContacts?: string;
  /**
   * Someone to write to when the person searched for is not in the list (a
   * teacher with no Skolar login cannot be messaged): the parent portal passes
   * the school office, so "No contacts found" is not a dead end (Parent BUG-058).
   */
  askInstead?: (contacts: Contact[]) => Contact | null;
}) {
  const qc = useQueryClient();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState("");
  const [listSearch, setListSearch] = useState("");
  const [filter, setFilter] = useState<string>("all");
  const [sort, setSort] = useState<SortKey>("latest");
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<Draft[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [editing, setEditing] = useState<CommMessage | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [confirmDeleteChat, setConfirmDeleteChat] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // Report and block (App Store guideline 1.2): the report form, for one
  // message of theirs or (message null) the whole chat; and the block confirm.
  const [reporting, setReporting] = useState<{ message: CommMessage | null } | null>(null);
  const [reportReason, setReportReason] = useState<MessageReportReason | null>(null);
  const [reportNote, setReportNote] = useState("");
  const [reportBlock, setReportBlock] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const meQ = useQuery({ queryKey: ["me"], queryFn: () => api.me() });
  const myId = meQ.data?.id ?? null;

  const contactsQ = useQuery({ queryKey: ["msg-contacts"], queryFn: () => api.messageContacts() });
  const contactMap = useMemo(() => {
    const m = new Map<string, Contact>();
    for (const c of contactsQ.data ?? []) m.set(c.user_id, c);
    return m;
  }, [contactsQ.data]);

  // staleTime 0 and a refetch on focus: the portals' default is a minute stale
  // and no refetch on focus, which is how a thread kept its old ticks until a
  // reload (Parent TEST 2 BUG-03).
  const convQ = useQuery({
    queryKey: ["msg-conversations"],
    queryFn: () => api.conversations(),
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });
  const conversations: CommConversation[] = useMemo(() => convQ.data?.items ?? [], [convQ.data]);

  const otherOf = (c: CommConversation) => (c.participant_a === myId ? c.participant_b : c.participant_a);
  // The server names the other end of each thread; the contact list is only a
  // fallback for it (COM-091).
  const resolved = useMemo(() => {
    const m = new Map<string, { name: string; role: string; seen: string | null }>();
    for (const c of conversations) {
      const other = c.participant_a === myId ? c.participant_b : c.participant_a;
      if (c.other_name) m.set(other, { name: c.other_name, role: c.other_role ?? "", seen: c.other_last_seen ?? null });
    }
    return m;
  }, [conversations, myId]);
  const nameOf = (uid: string) => resolved.get(uid)?.name ?? contactMap.get(uid)?.name ?? "School member";
  const roleOf = (uid: string) => resolved.get(uid)?.role || contactMap.get(uid)?.role || "";
  const seenOf = (uid: string) => resolved.get(uid)?.seen ?? contactMap.get(uid)?.last_seen ?? null;
  const kindOf = (uid: string): Kind | null => {
    const kind = contactMap.get(uid)?.kind;
    if (kind === "staff" || kind === "parent" || kind === "student") return kind;
    const role = roleOf(uid).toLowerCase();
    if (!role) return null;
    return role === "parent" ? "parent" : role === "student" ? "student" : "staff";
  };
  const unreadOf = (c: CommConversation) => (c.unread ?? 0) + (c.marked_unread && !(c.unread ?? 0) ? 1 : 0);

  const filters = useMemo(
    () => [{ key: "all", label: "All" }, { key: "unread", label: "Unread" },
      ...peopleFilters.map((p) => ({ key: p.key, label: p.label })), { key: "archived", label: "Archived" }],
    [peopleFilters],
  );

  // Searched, filtered and sorted here; the server sends them latest first.
  const shown = useMemo(() => {
    const term = listSearch.trim().toLowerCase();
    const people = peopleFilters.find((p) => p.key === filter);
    const rows = conversations.filter((c) => {
      const other = c.participant_a === myId ? c.participant_b : c.participant_a;
      if (filter === "archived" ? !c.archived : c.archived) return false;
      if (filter === "unread" && !((c.unread ?? 0) > 0 || c.marked_unread)) return false;
      if (people && kindOf(other) !== people.kind) return false;
      if (term && ![nameOf(other), roleOf(other), c.last_message ?? ""].some((v) => v.toLowerCase().includes(term))) return false;
      return true;
    });
    if (sort === "unread") return [...rows].sort((a, b) => Number(unreadOf(b) > 0) - Number(unreadOf(a) > 0));
    if (sort === "name") return [...rows].sort((a, b) => nameOf(otherOf(a)).localeCompare(nameOf(otherOf(b))));
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations, filter, sort, listSearch, myId, resolved, contactMap, peopleFilters]);

  const active = conversations.find((c) => c.id === activeId) ?? null;

  const msgsQ = useQuery({
    queryKey: ["msg-thread", activeId],
    queryFn: () => api.conversationMessages(activeId!),
    enabled: !!activeId,
    staleTime: 0,
    refetchOnWindowFocus: true,
    // While your newest message is still unread, ask every 3 s, so its second
    // tick turns up within seconds of them opening the thread (Parent TEST 2
    // BUG-03). Otherwise every 8 s, which is enough for a new message.
    refetchInterval: (q) => {
      if (!activeId) return false;
      const items = q.state.data?.items ?? [];
      const last = [...items].reverse().find((m) => m.sender_id === myId && !m.deleted_at);
      return last && !last.read_at ? 3_000 : 8_000;
    },
  });
  // The query is the NEWEST page, polled for new messages; "Load earlier
  // messages" adds the pages before it here. The thread used to load only its
  // oldest 100, so in a longer one the newest replies never showed at all.
  const [older, setOlder] = useState<CommMessage[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const messages = useMemo(() => mergeThread(older, msgsQ.data?.items ?? []), [older, msgsQ.data]);
  const hasEarlier = (msgsQ.data?.meta?.total ?? 0) > messages.length;
  const lastId = messages[messages.length - 1]?.id;

  // Once earlier pages are held, a message that slides out of the newest page
  // (because new ones arrived) is kept, or a gap would open between the two.
  const prevLatest = useRef<CommMessage[]>([]);
  useEffect(() => {
    const now = msgsQ.data?.items ?? [];
    if (older.length > 0) {
      const ids = new Set(now.map((m) => m.id));
      const dropped = prevLatest.current.filter((m) => !ids.has(m.id));
      if (dropped.length) setOlder((cur) => mergeThread(cur, dropped));
    }
    prevLatest.current = now;
  }, [msgsQ.data, older.length]);

  // Prepending a page keeps the reader where they were rather than jumping.
  const keepFromBottom = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || keepFromBottom.current === null) return;
    el.scrollTop = el.scrollHeight - keepFromBottom.current;
    keepFromBottom.current = null;
  }, [older]);

  async function loadEarlier() {
    const first = messages[0];
    if (!activeId || !first || loadingOlder) return;
    setLoadingOlder(true); setOlderError(null);
    try {
      const page = await api.conversationMessages(activeId, first.id);
      const el = scrollRef.current;
      keepFromBottom.current = el ? el.scrollHeight - el.scrollTop : null;
      setOlder((cur) => mergeThread(page.items, cur));
    } catch (e) {
      setOlderError(e instanceof Error && e.message ? e.message : "Couldn't load earlier messages.");
    } finally {
      setLoadingOlder(false);
    }
  }

  // Where "New messages" goes (Teacher BUG-001): the first of theirs that was
  // unread when the thread opened. Taken before the read receipt below clears it.
  const [firstUnread, setFirstUnread] = useState<{ thread: string; id: string | null } | null>(null);
  useEffect(() => {
    if (!activeId || !msgsQ.data || firstUnread?.thread === activeId) return;
    const first = msgsQ.data.items.find((m) => m.sender_id !== myId && !m.read_at && !m.deleted_at);
    setFirstUnread({ thread: activeId, id: first?.id ?? null });
  }, [activeId, msgsQ.data, myId, firstUnread]);
  const newMarker = firstUnread?.thread === activeId ? firstUnread.id : null;

  const markedFor = useRef<string | null>(null);
  // Mark read when a thread opens, and again when one of theirs arrives in it,
  // then tell the bell and the sidebar badge, which count the same messages.
  useEffect(() => {
    if (!activeId || !msgsQ.data) return;
    const theirsUnread = msgsQ.data.items.some((m) => m.sender_id !== myId && !m.read_at);
    if (markedFor.current === activeId && !theirsUnread) return;
    markedFor.current = activeId;
    api.markConversationRead(activeId).then(() => {
      refreshNotifications();
      qc.invalidateQueries({ queryKey: MSG_UNREAD_KEY });
      qc.invalidateQueries({ queryKey: ["msg-conversations"] });
      qc.invalidateQueries({ queryKey: ["msg-thread", activeId] });
    }).catch(() => {});
  }, [activeId, msgsQ.data, myId, qc]);

  // Jump to the newest message, a frame later so the bubbles are laid out
  // first. Switching threads jumps; a message arriving in the open one animates.
  const prevThread = useRef<string | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const switched = prevThread.current !== activeId;
    prevThread.current = activeId;
    const id = requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: switched ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(id);
    // The newest message, not the count: loading earlier ones must not scroll.
  }, [lastId, activeId]);

  // A message's menu closes on a tap anywhere else, and on Escape.
  useEffect(() => {
    if (!menuFor) return;
    const onDown = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuFor(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuFor(null); };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuFor]);

  const refreshThread = () => {
    qc.invalidateQueries({ queryKey: ["msg-thread", activeId] });
    qc.invalidateQueries({ queryKey: ["msg-conversations"] });
  };

  function openThread(id: string | null) {
    // Opening a thread again is a fresh open: it is marked read again (after a
    // "mark as unread") and its "New messages" line is placed again.
    markedFor.current = null;
    setFirstUnread(null);
    setOlder([]); setOlderError(null); prevLatest.current = [];
    setActiveId(id);
    setMenuFor(null); setConfirmDelete(null); setConfirmDeleteChat(false); setActionError(null);
    setEditing(null);
    setReporting(null); setConfirmBlock(false); setNotice(null);
  }

  const send = useMutation({
    mutationFn: (text: string) =>
      editing
        ? api.editMessage(editing.id, text)
        : api.sendMessage(activeId!, text, files.map(({ file_name, content_type, data_b64 }) => ({ file_name, content_type, data_b64 }))),
    onSuccess: () => {
      setDraft(""); setFiles([]); setEditing(null);
      refreshThread();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteMessage(id),
    onSuccess: () => { setConfirmDelete(null); refreshThread(); },
    onError: (e) => setActionError(e instanceof Error ? e.message : "Couldn't delete that message."),
  });
  const prefs = useMutation({
    mutationFn: ({ id, p }: { id: string; p: { archived?: boolean; muted?: boolean; unread?: boolean; blocked?: boolean } }) =>
      api.setConversationPrefs(id, p),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["msg-conversations"] });
      qc.invalidateQueries({ queryKey: MSG_UNREAD_KEY });
    },
    onError: (e) => setActionError(e instanceof Error ? e.message : "Couldn't change this conversation."),
  });
  // Delete chat, for you only (Parent BUG-063).
  const deleteChat = useMutation({
    mutationFn: (id: string) => api.deleteConversation(id),
    onSuccess: () => {
      openThread(null);
      qc.invalidateQueries({ queryKey: ["msg-conversations"] });
      qc.invalidateQueries({ queryKey: MSG_UNREAD_KEY });
      refreshNotifications();
    },
    onError: (e) => setActionError(e instanceof Error ? e.message : "Couldn't delete this chat."),
  });

  function startReport(message: CommMessage | null) {
    setReporting({ message }); setReportReason(null); setReportNote(""); setReportBlock(false);
    setConfirmBlock(false); setConfirmDeleteChat(false); setMenuFor(null); setNotice(null);
  }
  const report = useMutation({
    mutationFn: () =>
      api.reportConversation(activeId!, {
        reason: reportReason!,
        note: reportNote.trim() || undefined,
        message_id: reporting?.message?.id,
        block: reportBlock,
      }),
    onSuccess: () => {
      setReporting(null);
      setNotice(reportBlock
        ? "Reported to the principal, and blocked. Neither of you can send messages in this chat now."
        : "Reported to the principal. Thank you for telling the school.");
      if (reportBlock) qc.invalidateQueries({ queryKey: ["msg-conversations"] });
    },
  });
  const block = useMutation({
    mutationFn: ({ id, blocked }: { id: string; blocked: boolean }) => api.setConversationPrefs(id, { blocked }),
    onSuccess: (_r, v) => {
      setConfirmBlock(false);
      setNotice(v.blocked ? "Blocked. Neither of you can send messages in this chat until you unblock." : "Unblocked.");
      qc.invalidateQueries({ queryKey: ["msg-conversations"] });
    },
    onError: (e) => setActionError(e instanceof Error ? e.message : "Couldn't change this conversation."),
  });

  const startConv = useMutation({
    mutationFn: (uid: string) => api.startConversation(uid),
    onSuccess: (conv) => {
      setPicking(false); setSearch("");
      qc.invalidateQueries({ queryKey: ["msg-conversations"] });
      openThread(conv.id);
    },
  });

  // Opened with ?to=<user id> (Teachers, My Teachers): go straight to that
  // person's conversation, starting one if there is none. Read once, then
  // dropped from the address so a reload doesn't open it again. ?text= starts
  // the message for you ("Please pass this to ...", "Please correct ..."), to
  // edit before sending (Parent BUG-058, BUG-117).
  const startedFromLink = useRef(false);
  useEffect(() => {
    if (startedFromLink.current) return;
    const params = new URLSearchParams(window.location.search);
    const to = params.get("to");
    if (!to) return;
    startedFromLink.current = true;
    window.history.replaceState(window.history.state, "", window.location.pathname);
    const text = params.get("text");
    if (text) setDraft(text.slice(0, MAX_MESSAGE));
    startConv.mutate(to);
  }, [startConv]);

  // Over the limit the server answers 422 (PP-131): say so before sending.
  const tooLong = draft.length > MAX_MESSAGE;
  // A message may be only files; an edit must keep some text.
  const nothingToSend = !draft.trim() && (files.length === 0 || !!editing);

  function submit() {
    if (tooLong) return;
    const t = draft.trim();
    if ((!t && files.length === 0) || !activeId || send.isPending) return;
    if (editing && !t) return;
    send.mutate(t);
  }

  async function addFiles(list: FileList | null) {
    setFileError(null);
    const picked = Array.from(list ?? []);
    if (files.length + picked.length > FILES_MAX) return setFileError(`At most ${FILES_MAX} files in one message.`);
    const next: Draft[] = [];
    for (const f of picked) {
      if (!FILE_TYPES.includes(f.type)) return setFileError(`${f.name}: only photos (JPG, PNG, WebP) and PDFs can be sent.`);
      if (f.size > FILE_MAX) return setFileError(`${f.name} is larger than 5 MB.`);
      next.push({ file_name: f.name, content_type: f.type, data_b64: await readFile(f), size: f.size });
    }
    setFiles((cur) => [...cur, ...next]);
  }

  async function openAttachment(m: CommMessage, index: number) {
    setActionError(null);
    try {
      const f = await api.messageAttachment(m.id, index);
      const bytes = Uint8Array.from(atob(f.data_b64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: f.content_type }));
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Couldn't open that file.");
    }
  }

  const contactList = (contactsQ.data ?? []).filter((c) =>
    c.name.toLowerCase().includes(search.trim().toLowerCase()));
  const fallback = askInstead ? askInstead(contactsQ.data ?? []) : null;

  /** Minutes left to change this message, or 0 when the window has closed. */
  const minutesLeft = (m: CommMessage) =>
    Math.max(0, Math.ceil((EDIT_MS - (Date.now() - new Date(m.created_at).getTime())) / 60_000));
  const canChange = (m: CommMessage) => m.sender_id === myId && !m.deleted_at && minutesLeft(m) > 0;

  const activeOther = active ? otherOf(active) : null;
  const activePresence = activeOther ? presenceText(seenOf(activeOther), dates) : "";

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Messages</h1>
        <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
      </div>

      <div className="flex h-[calc(100vh-13rem)] min-h-[26rem] overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
        {/* Left: list / contact picker */}
        <aside className={`${active ? "hidden md:flex" : "flex"} w-full flex-col border-r border-slate-100 md:w-80`}>
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <p className="font-semibold text-ink-800">{picking ? "New message" : "Conversations"}</p>
            <button
              onClick={() => { setPicking((p) => !p); setSearch(""); }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:brightness-95"
            >
              {picking ? <><X className="h-3.5 w-3.5" /> Close</> : <><MessageSquarePlus className="h-3.5 w-3.5" /> New</>}
            </button>
          </div>

          {picking ? (
            <>
              <div className="border-b border-slate-100 p-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people…" className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 text-sm outline-none focus:border-brand-400 focus:bg-white" />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto">
                {contactsQ.isLoading ? (
                  <p className="px-4 py-8 text-center text-sm text-slate-400">Loading…</p>
                ) : contactList.length === 0 ? (
                  <div className="px-4 py-8 text-center">
                    <p className="text-sm text-slate-400">{noContacts}</p>
                    {fallback && (
                      <button type="button" onClick={() => startConv.mutate(fallback.user_id)} disabled={startConv.isPending} className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-50">
                        <Mail className="h-3.5 w-3.5" /> Message {fallback.name} ({fallback.role})
                      </button>
                    )}
                  </div>
                ) : contactList.map((c) => (
                  <button key={c.user_id} onClick={() => startConv.mutate(c.user_id)} disabled={startConv.isPending} className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-slate-50 disabled:opacity-50">
                    <Avatar name={c.name} online={isOnline(c.last_seen)} small />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink-800">{c.name}</span>
                      <span className="block truncate text-xs text-slate-400">{[c.role, presenceText(c.last_seen, dates)].filter(Boolean).join(" · ")}</span>
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              {/* Search over names and last messages, filters and sort (Teacher BUG-021, BUG-022) */}
              <div className="space-y-2 border-b border-slate-100 p-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input value={listSearch} onChange={(e) => setListSearch(e.target.value)} placeholder="Search conversations…" aria-label="Search conversations" className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 text-sm outline-none focus:border-brand-400 focus:bg-white" />
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {filters.map((f) => (
                    <button key={f.key} type="button" onClick={() => setFilter(f.key)} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${filter === f.key ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{f.label}</button>
                  ))}
                  <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort conversations" className="ml-auto rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] text-slate-600 outline-none focus:border-brand-400">
                    {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto">
                {convQ.isLoading ? (
                  <p className="px-4 py-8 text-center text-sm text-slate-400">Loading…</p>
                ) : conversations.length === 0 ? (
                  <div className="px-4 py-12 text-center">
                    <Users className="mx-auto mb-2 h-7 w-7 text-slate-300" />
                    <p className="text-sm text-slate-400">No conversations yet.</p>
                    <button onClick={() => setPicking(true)} className="mt-2 text-sm font-medium text-brand-600 hover:text-brand-700">Start one →</button>
                  </div>
                ) : shown.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-slate-400">{filter === "archived" ? "No archived conversations." : "No conversation matches."}</p>
                ) : shown.map((c) => {
                  const other = otherOf(c);
                  const on = c.id === activeId;
                  const unread = unreadOf(c);
                  return (
                    <button key={c.id} onClick={() => openThread(c.id)} className={`flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50 ${on ? "bg-brand-50/60" : ""}`}>
                      <Avatar name={nameOf(other)} online={isOnline(seenOf(other))} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className={`truncate text-sm ${unread ? "font-bold text-ink-900" : "font-semibold text-ink-800"}`}>{nameOf(other)}</span>
                          <span className={`shrink-0 text-[11px] ${unread ? "font-semibold text-accent-600" : "text-slate-400"}`} title={c.last_message_at ? `${dates.day(c.last_message_at)}, ${dates.time(c.last_message_at)}` : undefined}>{listDate(c.last_message_at, dates)}</span>
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span className={`min-w-0 flex-1 truncate text-xs ${unread ? "font-semibold text-ink-700" : "text-slate-400"}`}>
                            {c.last_message ? `${c.last_sender_id === myId ? "You: " : ""}${c.last_message}` : roleOf(other) || "No messages yet"}
                          </span>
                          {c.muted && <BellOff className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-label="Muted" />}
                          {unread > 0 && <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-accent-500 px-1.5 text-[10px] font-bold text-white" aria-label={`${unread} unread`}>{unread}</span>}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </aside>

        {/* Right: thread */}
        <section className={`${active ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col`}>
          {!active ? (
            <div className="grid flex-1 place-items-center p-8 text-center">
              <div>
                <MessageSquarePlus className="mx-auto mb-3 h-10 w-10 text-slate-200" />
                <p className="text-sm text-slate-400">Select a conversation, or start a new one.</p>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
                <button onClick={() => openThread(null)} aria-label="Back to conversations" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 md:hidden"><ArrowLeft className="h-4 w-4" /></button>
                <Avatar name={nameOf(otherOf(active))} online={isOnline(seenOf(otherOf(active)))} small />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink-800">{nameOf(otherOf(active))}</p>
                  {/* Online / last seen (Teacher BUG-022), with the role beside it. */}
                  <p className="truncate text-xs text-slate-400">
                    {activePresence === "Online" ? <span className="font-medium text-emerald-600">Online</span> : activePresence}
                    {activePresence && roleOf(otherOf(active)) ? " · " : ""}
                    {roleOf(otherOf(active))}
                  </p>
                </div>
                {/* Your own view of this thread (Parent BUG-063, BUG-068) */}
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => { prefs.mutate({ id: active.id, p: { unread: true } }); openThread(null); }} title="Mark as unread" aria-label="Mark as unread" className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"><Mail className="h-4 w-4" /></button>
                  <button type="button" onClick={() => prefs.mutate({ id: active.id, p: { muted: !active.muted } })} title={active.muted ? "Unmute" : "Mute: no bell for this conversation"} aria-label={active.muted ? "Unmute" : "Mute"} className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">{active.muted ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}</button>
                  <button type="button" onClick={() => { prefs.mutate({ id: active.id, p: { archived: !active.archived } }); if (!active.archived) openThread(null); }} title={active.archived ? "Move back to conversations" : "Archive: hide until they write again"} aria-label={active.archived ? "Unarchive" : "Archive"} className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">{active.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}</button>
                  <button type="button" onClick={() => startReport(null)} title="Report this chat to the principal" aria-label="Report" className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-amber-50 hover:text-amber-700"><Flag className="h-4 w-4" /></button>
                  <button
                    type="button"
                    onClick={() => (active.blocked ? block.mutate({ id: active.id, blocked: false }) : (setConfirmBlock(true), setReporting(null), setConfirmDeleteChat(false)))}
                    disabled={block.isPending}
                    title={active.blocked ? "Unblock" : "Block: stop messages in this chat"}
                    aria-label={active.blocked ? "Unblock" : "Block"}
                    className={`grid h-8 w-8 place-items-center rounded-lg hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 ${active.blocked ? "text-rose-600" : "text-slate-500"}`}
                  ><Ban className="h-4 w-4" /></button>
                  <button type="button" onClick={() => setConfirmDeleteChat(true)} title="Delete chat (for you only)" aria-label="Delete chat" className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
              {confirmDeleteChat && (
                <div role="alertdialog" aria-label="Delete this chat?" className="flex flex-wrap items-center gap-2 border-b border-rose-100 bg-rose-50 px-4 py-2 text-xs text-rose-800">
                  <span className="min-w-0 flex-1">
                    Delete this chat for you? Its messages leave your list; {nameOf(otherOf(active))} keeps theirs. It comes back if a new message arrives.
                  </span>
                  <button type="button" onClick={() => deleteChat.mutate(active.id)} disabled={deleteChat.isPending} className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50">
                    {deleteChat.isPending ? "Deleting…" : "Delete chat"}
                  </button>
                  <button type="button" onClick={() => setConfirmDeleteChat(false)} className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 font-semibold text-rose-700">Cancel</button>
                </div>
              )}
              {confirmBlock && (
                <div role="alertdialog" aria-label="Block this person?" className="flex flex-wrap items-center gap-2 border-b border-rose-100 bg-rose-50 px-4 py-2 text-xs text-rose-800">
                  <span className="min-w-0 flex-1">
                    Block {nameOf(otherOf(active))}? Neither of you will be able to send messages in this chat until you unblock. They are not told. To tell the school why, use Report.
                  </span>
                  <button type="button" onClick={() => block.mutate({ id: active.id, blocked: true })} disabled={block.isPending} className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50">
                    {block.isPending ? "Blocking…" : "Block"}
                  </button>
                  <button type="button" onClick={() => setConfirmBlock(false)} className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 font-semibold text-rose-700">Cancel</button>
                </div>
              )}
              {reporting && (
                <form
                  aria-label="Report to the principal"
                  onSubmit={(e) => { e.preventDefault(); if (reportReason && !report.isPending) report.mutate(); }}
                  className="space-y-2 border-b border-amber-100 bg-amber-50/70 px-4 py-3 text-xs text-ink-800"
                >
                  <p className="font-semibold">
                    {reporting.message ? `Report this message from ${nameOf(otherOf(active))}` : `Report ${nameOf(otherOf(active))} to the principal`}
                  </p>
                  {reporting.message && (
                    <p className="line-clamp-3 whitespace-pre-wrap rounded-lg border border-amber-100 bg-white px-2.5 py-1.5 text-slate-600">
                      {reporting.message.body || "(a photo or file)"}
                    </p>
                  )}
                  <p className="text-slate-600">
                    The principal sees {reporting.message ? "this message" : "the recent messages in this chat"} and your note. {nameOf(otherOf(active))} is not told who reported them.
                  </p>
                  <div role="radiogroup" aria-label="Reason" className="flex flex-wrap gap-1.5">
                    {MESSAGE_REPORT_REASONS.map((r) => (
                      <button
                        key={r.value} type="button" role="radio" aria-checked={reportReason === r.value}
                        onClick={() => setReportReason(r.value)}
                        className={`rounded-full border px-2.5 py-1 font-medium transition ${reportReason === r.value ? "border-amber-500 bg-amber-500 text-white" : "border-amber-200 bg-white text-ink-700 hover:bg-amber-100"}`}
                      >{r.label}</button>
                    ))}
                  </div>
                  <textarea
                    value={reportNote} onChange={(e) => setReportNote(e.target.value.slice(0, 1000))} rows={2}
                    placeholder="Anything the principal should know (optional)"
                    className="w-full resize-none rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-amber-400"
                  />
                  {!active.blocked && (
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={reportBlock} onChange={(e) => setReportBlock(e.target.checked)} className="h-3.5 w-3.5 accent-rose-600" />
                      Also block {nameOf(otherOf(active))}
                    </label>
                  )}
                  {report.isError && (
                    <p role="alert" className="font-medium text-rose-600">
                      {report.error instanceof Error && report.error.message ? report.error.message : "Couldn't send the report. Try again."}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button type="submit" disabled={!reportReason || report.isPending} className="rounded-lg bg-amber-600 px-2.5 py-1 font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50">
                      {report.isPending ? "Sending…" : "Send report"}
                    </button>
                    <button type="button" onClick={() => setReporting(null)} className="rounded-lg border border-amber-200 bg-white px-2.5 py-1 font-semibold text-amber-800">Cancel</button>
                  </div>
                </form>
              )}
              {notice && (
                <p role="status" className="flex items-center justify-between gap-2 border-b border-emerald-100 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800">
                  {notice}
                  <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="text-emerald-600 hover:text-emerald-900"><X className="h-3.5 w-3.5" /></button>
                </p>
              )}

              <div ref={scrollRef} data-testid="message-thread-scroll" className="flex-1 space-y-2 overflow-y-auto bg-slate-50/50 p-4">
                {msgsQ.isLoading ? (
                  <p className="py-8 text-center text-sm text-slate-400">Loading…</p>
                ) : msgsQ.isError ? (
                  /* A failed fetch is not an empty thread: say so. */
                  <div className="py-8 text-center">
                    <p className="text-sm font-medium text-rose-700">Couldn&apos;t load this conversation.</p>
                    <p className="mt-1 text-xs text-slate-500">The messages are still there: this is a connection problem.</p>
                    <button onClick={() => msgsQ.refetch()} className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-brand-600 transition hover:bg-brand-50">Try again</button>
                  </div>
                ) : messages.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-400">No messages yet. Say hello.</p>
                ) : (<>
                {hasEarlier && (
                  <div className="flex flex-col items-center gap-1 pb-1">
                    <button type="button" onClick={() => void loadEarlier()} disabled={loadingOlder} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-brand-600 transition hover:bg-brand-50 disabled:opacity-50">
                      {loadingOlder && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Load earlier messages
                    </button>
                    {olderError && <p role="alert" className="text-[11px] text-rose-600">{olderError}</p>}
                  </div>
                )}
                {messages.map((m, i) => {
                  const mine = m.sender_id === myId;
                  const newDay = i === 0 || dayKey(messages[i - 1]!.created_at) !== dayKey(m.created_at);
                  const deleted = !!m.deleted_at;
                  const left = mine && !deleted ? minutesLeft(m) : 0;
                  return (
                    <Fragment key={m.id}>
                      {/* The day, once per day */}
                      {newDay && <p className="py-1 text-center text-[11px] font-semibold text-slate-400">{dayLabel(m.created_at, dates)}</p>}
                      {/* Where the unread ones began when you opened it (Teacher BUG-001) */}
                      {m.id === newMarker && (
                        <p role="separator" className="flex items-center gap-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-accent-600">
                          <span className="h-px flex-1 bg-accent-200" /> New messages <span className="h-px flex-1 bg-accent-200" />
                        </p>
                      )}
                      <div className={`flex items-end gap-1 ${mine ? "justify-end" : "justify-start"}`}>
                        {/* Your message's menu, always shown so a touch screen can reach it (Parent BUG-064). */}
                        {mine && !deleted && (
                          <div className="relative shrink-0" ref={menuFor === m.id ? menuRef : undefined}>
                            <button
                              type="button"
                              onClick={() => setMenuFor((cur) => (cur === m.id ? null : m.id))}
                              aria-label="Message options"
                              aria-expanded={menuFor === m.id}
                              title={left > 0 ? `Edit or delete: ${left} min left` : "Messages can be edited or deleted for 15 minutes after sending"}
                              className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-ink-700"
                            >
                              <EllipsisVertical className="h-4 w-4" />
                            </button>
                            {menuFor === m.id && (
                              <div role="menu" className={`absolute ${i < 2 ? "top-8" : "bottom-8"} right-0 z-10 w-56 overflow-hidden rounded-xl border border-slate-100 bg-white py-1 text-left text-xs shadow-lg`}>
                                {/* Opens upward, away from the composer, except near the top
                                    of the thread, where the scroll box would cut it off. */}
                                <button
                                  type="button" role="menuitem" disabled={!canChange(m) || !m.body}
                                  onClick={() => { setEditing(m); setDraft(m.body); setFiles([]); setMenuFor(null); }}
                                  className="flex w-full items-center gap-2 px-3 py-2 font-medium text-ink-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-white"
                                ><Pencil className="h-3.5 w-3.5" /> Edit</button>
                                <button
                                  type="button" role="menuitem" disabled={!canChange(m)}
                                  onClick={() => { setConfirmDelete(m.id); setMenuFor(null); }}
                                  className="flex w-full items-center gap-2 px-3 py-2 font-medium text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-white"
                                ><Trash2 className="h-3.5 w-3.5" /> Delete for everyone</button>
                                <p className="border-t border-slate-100 px-3 py-1.5 text-[11px] leading-snug text-slate-400">
                                  {left > 0
                                    ? `You can change this message for ${left} more minute${left === 1 ? "" : "s"}.`
                                    : "Messages can be edited or deleted only within 15 minutes of sending."}
                                </p>
                              </div>
                            )}
                          </div>
                        )}
                        {/* Their message: report it to the principal (App Store guideline 1.2). */}
                        {!mine && !deleted && (
                          <div className="relative order-last shrink-0" ref={menuFor === m.id ? menuRef : undefined}>
                            <button
                              type="button"
                              onClick={() => setMenuFor((cur) => (cur === m.id ? null : m.id))}
                              aria-label="Message options"
                              aria-expanded={menuFor === m.id}
                              className="grid h-7 w-7 place-items-center rounded-lg text-slate-300 hover:bg-slate-100 hover:text-ink-700"
                            >
                              <EllipsisVertical className="h-4 w-4" />
                            </button>
                            {menuFor === m.id && (
                              <div role="menu" className={`absolute ${i < 2 ? "top-8" : "bottom-8"} left-0 z-10 w-48 overflow-hidden rounded-xl border border-slate-100 bg-white py-1 text-left text-xs shadow-lg`}>
                                <button
                                  type="button" role="menuitem"
                                  onClick={() => startReport(m)}
                                  className="flex w-full items-center gap-2 px-3 py-2 font-medium text-amber-700 hover:bg-amber-50"
                                ><Flag className="h-3.5 w-3.5" /> Report this message</button>
                              </div>
                            )}
                          </div>
                        )}
                        <div className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-sm ${deleted ? "border border-dashed border-slate-200 bg-white italic text-slate-400" : mine ? "rounded-br-sm bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "rounded-bl-sm bg-white text-ink-800 shadow-sm"}`}>
                          {deleted ? (
                            <p>Message deleted</p>
                          ) : (
                            <>
                              {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                              {(m.attachments ?? []).map((a) => (
                                <button key={a.index} type="button" onClick={() => openAttachment(m, a.index)} className={`mt-1 flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium underline-offset-2 hover:underline ${mine ? "bg-white/20 text-white" : "bg-slate-100 text-ink-700"}`}>
                                  {a.type.startsWith("image/") ? <ImageIcon className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
                                  <span className="max-w-[12rem] truncate">{a.name}</span>
                                </button>
                              ))}
                            </>
                          )}
                          <p className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] ${deleted ? "text-slate-400" : mine ? "text-white/80" : "text-slate-400"}`}>
                            {m.edited_at && !deleted && <span>edited ·</span>}
                            {dates.time(m.created_at)}
                            {/* Sent and read ticks on your own messages */}
                            {mine && !deleted && (m.read_at
                              ? <CheckCheck className="h-3.5 w-3.5 text-white" aria-label="Read" />
                              : <Check className="h-3 w-3 text-white/70" aria-label="Sent" />)}
                          </p>
                          {confirmDelete === m.id && (
                            <span className="mt-1 flex items-center justify-end gap-2 text-xs not-italic">
                              <span>Delete for everyone?</span>
                              <button type="button" onClick={() => remove.mutate(m.id)} disabled={remove.isPending} className="rounded bg-white px-2 py-0.5 font-semibold text-rose-600">Delete</button>
                              <button type="button" onClick={() => setConfirmDelete(null)} className="rounded bg-white/30 px-2 py-0.5 font-semibold">Keep</button>
                            </span>
                          )}
                        </div>
                      </div>
                    </Fragment>
                  );
                })}
                </>)}
              </div>

              {actionError && (
                <p role="alert" className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 pt-2 text-xs font-medium text-rose-600">
                  {actionError}
                  <button type="button" onClick={() => setActionError(null)} aria-label="Dismiss" className="text-slate-400 hover:text-ink-700"><X className="h-3.5 w-3.5" /></button>
                </p>
              )}
              {tooLong ? (
                <p role="alert" className="border-t border-slate-100 px-3 pt-2 text-xs font-medium text-rose-600">
                  This message is too long: {draft.length.toLocaleString("en-IN")} characters, and the limit is {MAX_MESSAGE.toLocaleString("en-IN")}. Shorten it to send.
                </p>
              ) : fileError ? (
                <p role="alert" className="border-t border-slate-100 px-3 pt-2 text-xs font-medium text-rose-600">{fileError}</p>
              ) : send.isError ? (
                <p role="alert" className="border-t border-slate-100 px-3 pt-2 text-xs font-medium text-rose-600">
                  {send.error instanceof Error && send.error.message ? send.error.message : "Couldn't send this message."} It is still in the box: try again.
                </p>
              ) : null}
              {editing && (
                <div className="flex items-center justify-between border-t border-slate-100 bg-brand-50/60 px-3 py-1.5 text-xs text-brand-800">
                  <span className="flex items-center gap-1.5"><Pencil className="h-3.5 w-3.5" /> Editing your message</span>
                  <button type="button" onClick={() => { setEditing(null); setDraft(""); }} className="font-semibold hover:underline">Cancel</button>
                </div>
              )}
              {files.length > 0 && (
                <div className="flex flex-wrap gap-1.5 border-t border-slate-100 px-3 pt-2">
                  {files.map((f, i) => (
                    <span key={`${f.file_name}-${i}`} className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-xs text-ink-700">
                      {f.content_type.startsWith("image/") ? <ImageIcon className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
                      <span className="max-w-[10rem] truncate">{f.file_name}</span>
                      <button type="button" onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))} aria-label={`Remove ${f.file_name}`} className="text-slate-400 hover:text-rose-600"><X className="h-3 w-3" /></button>
                    </span>
                  ))}
                </div>
              )}
              {/* A blocked chat takes no messages either way (comm 0013): say so
                  instead of a composer whose Send would only be refused. */}
              {active.can_send === false ? (
                <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50 p-3 pr-20 text-sm text-slate-600">
                  <span className="flex items-center gap-2"><Ban className="h-4 w-4 shrink-0 text-slate-400" />
                    {active.blocked ? `You blocked ${nameOf(otherOf(active))}.` : "You can't reply to this conversation."}
                  </span>
                  {active.blocked && (
                    <button type="button" onClick={() => block.mutate({ id: active.id, blocked: false })} disabled={block.isPending} className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-brand-600 transition hover:bg-brand-50 disabled:opacity-50">
                      {block.isPending ? "Unblocking…" : "Unblock"}
                    </button>
                  )}
                </div>
              ) : (
              /* pr-20 keeps Send clear of the assistant button fixed at the page's corner (TCH-100). */
              <div className="flex items-end gap-2 border-t border-slate-100 p-3 pr-20">
                {!editing && (
                  <>
                    <input ref={fileInput} type="file" accept={FILE_TYPES.join(",")} multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
                    <button type="button" onClick={() => fileInput.current?.click()} disabled={files.length >= FILES_MAX} title="Attach a photo or PDF (up to 5 MB)" aria-label="Attach a photo or PDF" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40"><Paperclip className="h-4 w-4" /></button>
                  </>
                )}
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
                  rows={1}
                  placeholder={editing ? "Edit your message…" : "Type a message…  (Enter to send)"}
                  className="max-h-32 flex-1 resize-none rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
                />
                <button onClick={submit} disabled={nothingToSend || tooLong || send.isPending} aria-label={editing ? "Save" : "Send"} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-white transition hover:brightness-95 disabled:opacity-50">
                  {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : editing ? <Check className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                </button>
              </div>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}

/** Initials, with a green dot while the person is online. */
function Avatar({ name, online, small = false }: { name: string; online: boolean; small?: boolean }) {
  return (
    <span className="relative shrink-0">
      <span className={`grid place-items-center rounded-full bg-brand-100 font-bold text-brand-700 ${small ? "h-9 w-9 text-xs" : "h-10 w-10 text-sm"}`}>{initials(name)}</span>
      {online && <span aria-label="Online" className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />}
    </span>
  );
}
