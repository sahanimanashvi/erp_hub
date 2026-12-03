"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Eye, EyeOff, FilePlus2, Pencil, Printer, Trash2, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiFetch, fetchAllPages, type Announcement, type Page } from "@skolar/api";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, NoticeBody, Pager,
  SelectCheckbox, isNoticeHtml, noticeHasContent, noticePlainText, noticeToEditorHtml, sanitizeNoticeHtml, useBulkSelection,
} from "@skolar/ui";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { FilterDate, inRange, useClampedOffset } from "@principal/lib/ops-filters";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { OldNoticesToPublish } from "@principal/components/OldNoticesToPublish";
import { NoticeEditor } from "@principal/components/NoticeEditor";
import { NoticeSheet, NoticeSheetPreview, useNoticeFit, type NoticePaper } from "@principal/components/NoticeSheet";
import { usePrintHeaderFooter } from "@principal/components/shell/PrintLetterhead";
import { noticeMarkupToHtml } from "@principal/lib/notice-markup";
import { printIsolated } from "@principal/lib/print";
import { useSchoolLogo } from "@principal/lib/school-branding";
import { useSchools } from "@principal/lib/schools";

/**
 * Notices: write, publish, print and keep templates of the school's notices, on
 * one page (Principal BUG-356 to BUG-359).
 *
 * There were three: Notices (/notices, already a redirect here), Notice Board
 * (this route: published notices to the boards) and Notice Print (a composer
 * with templates and a print). Notice Print could do the others' work, so they
 * are one page now:
 *
 *   - Write: a title, a rich-text body (Bold makes the words bold - it no
 *     longer wraps them in ** or ++ marks, BUG-359), who it is for, the dates
 *     it shows and Enabled.
 *   - Publish posts it as an announcement: the dashboard's Recent Notices
 *     tile, the student, parent and staff boards and the apps all read that
 *     feed. A notice opened with Edit is updated in place, and the dashboard
 *     tile refreshes with it (BUG-358).
 *   - Save as Template keeps it to reuse; the template list can Use, Edit,
 *     Disable / Enable and Delete each one (BUG-358).
 *   - Print lays it out on an A4 sheet - header, reference and date, title,
 *     body, signature and footer - fitted to one page, 1, 2 or 4 to a sheet
 *     (BUG-357). The preview beside the editor is that sheet.
 *
 * /communication/notice-print and /notices redirect here; their data is kept
 * (templates are the same "comm-notice-print" records, and notices saved on the
 * old /notices page are offered to publish by OldNoticesToPublish).
 */

const PER = 25;
type NoticeStatus = "Active" | "Scheduled" | "Expired" | "Disabled";
const STATUS_STYLE: Record<NoticeStatus, string> = {
  Active: "bg-emerald-50 text-emerald-700",
  Scheduled: "bg-sky-50 text-sky-700",
  Expired: "bg-slate-100 text-slate-500",
  Disabled: "bg-amber-50 text-amber-700",
};

/** The end date a notice is filed with when Enabled is unticked (see the post below). */
const DISABLED_END = "2000-01-01";
/** Where today falls in the notice's display window (YYYY-MM-DD ends; null = open). */
function statusOf(a: Announcement, today: string): NoticeStatus {
  // Filed with Enabled unticked: not one that ran and ended, so not "Expired" (COM-020).
  if (!a.starts_on && a.ends_on === DISABLED_END) return "Disabled";
  if (a.starts_on && a.starts_on > today) return "Scheduled";
  if (a.ends_on && a.ends_on < today) return "Expired";
  return "Active";
}

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const btnGhost =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50";
const iconBtn = "grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50";

const DISPLAY_TO = ["All", "Students", "Employees", "Parents"];
/** The groups Display To ticks. A notice is for one or more of them; all three
 *  is the school-wide notice ("Everyone"), as the old "All" choice was. */
const GROUPS = ["Students", "Employees", "Parents"] as const;
type Group = (typeof GROUPS)[number];
/** "Employees" is the staff role — the same target the teacher portal posts to. */
const ROLE_OF: Record<Group, string> = { Students: "student", Employees: "staff", Parents: "parent" };
const GROUP_OF: Record<string, Group> = { student: "Students", staff: "Employees", teacher: "Employees", parent: "Parents" };
/** The groups a notice is for. One notice for several roles keeps them
 *  comma-separated in audience_value ("student,parent"); an older notice holds
 *  one role, a list of one (sheet round 11, BUG-157). */
function groupsOf(a: Pick<Announcement, "audience_type" | "audience_value">): Group[] {
  if (a.audience_type === "school") return [...GROUPS];
  const roles = String(a.audience_value ?? "").split(",").map((r) => r.trim()).filter(Boolean);
  return GROUPS.filter((g) => roles.some((r) => GROUP_OF[r] === g));
}
/** How the ticked groups map to the announcements API: one notice, never one per group. */
function audienceFor(groups: Group[]): { audience_type: string; audience_value?: string } {
  if (GROUPS.every((g) => groups.includes(g))) return { audience_type: "school" };
  return { audience_type: "role", audience_value: GROUPS.filter((g) => groups.includes(g)).map((g) => ROLE_OF[g]).join(",") };
}
/** "All", one group, or "Students, Parents". */
function groupsLabel(groups: Group[]): string {
  if (GROUPS.every((g) => groups.includes(g))) return "All";
  return GROUPS.filter((g) => groups.includes(g)).join(", ");
}
/** A saved template's Display To (a label, as groupsLabel writes it) back to groups. */
function parseGroups(label: string | undefined): Group[] {
  const v = String(label ?? "").trim();
  if (v === "All") return [...GROUPS];
  return GROUPS.filter((g) => v.split(",").map((x) => x.trim()).includes(g));
}
const AUDIENCE_LABEL = (a: Announcement) => {
  if (a.audience_type === "school") return "All";
  const groups = groupsOf(a);
  return groups.length ? groups.join(", ") : a.audience_value ?? "—";
};
const BOARD_OF: Record<Group, string> = { Students: "students'", Employees: "staff's", Parents: "parents'" };
/** What the toast says after saving: who sees the notice, and when. It used to
 *  say "on the students' and parents' boards now" for every notice, including
 *  a staff-only, a future-dated and a disabled one (XP-049). */
function publishedMessage(a: Announcement, today: string, updated = false): string {
  const groups = groupsOf(a);
  const names = groups.map((g) => BOARD_OF[g]);
  const who = a.audience_type === "school" ? "everyone's boards"
    : names.length === 0 ? "its readers' boards"
    : `the ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`} boards`;
  const status = statusOf(a, today);
  if (status === "Scheduled") return `Notice ${updated ? "updated" : "scheduled"} — it goes on ${who} on ${fmtDate(a.starts_on!)} ✓`;
  if (status === "Disabled" || status === "Expired") return "Notice saved, but it is not enabled — nobody sees it";
  return updated ? `Notice updated — ${who} and the dashboard show the change ✓` : `Notice published — it is on ${who} now ✓`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d.getTime())) return iso;
  const day = String(d.getDate()).padStart(2, "0");
  return `${day} ${MONTHS[d.getMonth()] ?? ""}, ${d.getFullYear()}`;
}
function fmtStamp(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${day} ${MONTHS[d.getMonth()] ?? ""}, ${d.getFullYear()} ${hh}:${mm}`;
}
/** A date as a printed notice carries it: "23 Nov 2026". */
const paperDate = (iso: string) => fmtDate(iso).replace(",", "");

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"}`}>
        {checked && <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

/**
 * Notice Display To: a drop-down of the groups with a tick each and Select all.
 * Ticking several makes one notice for all of them, not a copy per group
 * (sheet round 11, BUG-157).
 */
function AudiencePicker({ value, onChange }: { value: Group[]; onChange: (v: Group[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const all = GROUPS.every((g) => value.includes(g));
  const toggle = (g: Group) => onChange(value.includes(g) ? value.filter((x) => x !== g) : GROUPS.filter((x) => x === g || value.includes(x)));
  const summary = value.length === 0 ? "Select…" : all ? "Everyone (Students, Employees, Parents)" : GROUPS.filter((g) => value.includes(g)).join(", ");
  return (
    <div ref={box} className="relative" data-testid="notice-display-to">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={`${inp} flex items-center justify-between gap-2 text-left ${value.length ? "" : "text-slate-400"}`}>
        <span className="truncate">{summary}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>
      {open && (
        <div role="listbox" aria-multiselectable="true" className="absolute left-0 right-0 z-20 mt-1 space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
          <Check label="Select all" checked={all} onChange={() => onChange(all ? [] : [...GROUPS])} />
          <div className="space-y-2 border-t border-slate-100 pt-2">
            {GROUPS.map((g) => <div key={g}><Check label={g} checked={value.includes(g)} onChange={() => toggle(g)} /></div>)}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * A notice's headline, cut from its body.
 *
 * The board had one box, the notice body, and sent it as the title as well -
 * which the server caps at 200 characters, so any notice longer than that was
 * refused with "title: String should have at most 200 characters" (COM-022).
 * The headline is the first line, kept whole when it fits and otherwise cut at
 * a word with an ellipsis; the body still carries every word. With a Notice
 * Title typed, that is sent instead.
 */
function headline(body: string, max = 200): string {
  const first = body.trim().split("\n")[0]!.trim();
  if (first.length <= max) return first;
  const cut = first.slice(0, max - 1);
  const atWord = cut.lastIndexOf(" ");
  return `${(atWord > max / 2 ? cut.slice(0, atWord) : cut).trimEnd()}…`;
}

/** A saved notice template ("comm-notice-print" records, as Notice Print kept them). */
type TemplateData = { name: string; date: string; enabled: boolean; body?: string; title?: string; displayTo?: string };
/** A template's body for the editor: the old textarea's marks become formatting. */
const templateHtml = (body: string | undefined) => (isNoticeHtml(body) ? sanitizeNoticeHtml(body ?? "") : noticeMarkupToHtml(body ?? ""));

type Editing = { kind: "notice"; id: string } | { kind: "template"; id: string } | null;

export default function NoticesPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  // The dashboard's Recent Notices tile caches its notices: every change here refreshes it.
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["announcements"] }); qc.invalidateQueries({ queryKey: ["dashboard", "announcements"] });
  };
  // Real announcements — the same feed students, parents and staff read, and the
  // one the dashboard's Recent Notices shows. Every page of them, so older
  // notices can be found, filtered, edited and deleted.
  const store = useQuery({
    queryKey: ["announcements", "all"],
    queryFn: () => fetchAllPages<Announcement>((l, o) => apiFetch<Page<Announcement>>(`/api/comm/announcements?limit=${l}&offset=${o}`)),
  });
  const today = new Date().toLocaleDateString("en-CA");
  const byId = useMemo(() => new Map((store.data?.items ?? []).map((a) => [a.id, a])), [store.data]);
  const rows = useMemo(
    () => (store.data?.items ?? []).map((a) => ({
      id: a.id,
      createDate: fmtStamp(a.created_at),
      created: a.created_at.slice(0, 10),
      startDate: a.starts_on ? fmtDate(a.starts_on) : "—",
      endDate: a.ends_on && a.ends_on !== DISABLED_END ? fmtDate(a.ends_on) : "—",
      status: statusOf(a, today),
      title: a.title,
      body: a.body,
      // The notice as written, in words (search): the title is only its headline.
      text: noticePlainText(a.body) || a.title,
      displayTo: AUDIENCE_LABEL(a),
      groups: groupsOf(a),
    })),
    [store.data, today],
  );

  // ---- the composer
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  // Who the notice is for: one or more groups, in ONE notice (sheet round 11, BUG-157).
  const [groups, setGroups] = useState<Group[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [perPage, setPerPage] = useState<1 | 2 | 4>(1);
  const [editing, setEditing] = useState<Editing>(null);
  const [tried, setTried] = useState(false);
  const composer = useRef<HTMLElement>(null);
  const bodyText = noticePlainText(body);
  const hasBody = noticeHasContent(body);

  function clear() {
    setTitle(""); setBody(""); setStartDate(""); setEndDate(""); setGroups([]); setEnabled(true); setEditing(null); setTried(false);
  }
  function load(next: { title: string; html: string; displayTo?: string; start?: string; end?: string; enabled?: boolean }, edit: Editing) {
    setTitle(next.title); setBody(next.html); setGroups(parseGroups(next.displayTo)); setStartDate(next.start ?? "");
    setEndDate(next.end ?? ""); setEnabled(next.enabled ?? true); setEditing(edit); setTried(false);
    composer.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ---- templates (the old Notice Print's "Saved Notice Template List")
  const templates = useModuleRecords<TemplateData>("comm-notice-print");
  const tplRows = useMemo(
    () => templates.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data, enabled: r.data.enabled !== false })),
    [templates.rows],
  );
  const [tplQuery, setTplQuery] = useState("");
  const tplFiltered = useMemo(() => {
    const q = tplQuery.trim().toLowerCase();
    return tplRows.filter((r) => !q || [r.name, r.date, noticePlainText(templateHtml(r.body))].some((x) => String(x ?? "").toLowerCase().includes(q)));
  }, [tplRows, tplQuery]);
  const TPL_PER = 10;
  const [tplOffset, setTplOffset] = useClampedOffset(tplFiltered.length, TPL_PER, tplQuery);
  const tplPage = tplFiltered.slice(tplOffset, tplOffset + TPL_PER);
  const [delTpl, setDelTpl] = useState<{ id: string; name: string } | null>(null);

  function openTemplate(id: string, edit: boolean) {
    const t = tplRows.find((r) => r.id === id);
    if (!t) return;
    load({ title: t.title ?? t.name ?? "", html: templateHtml(t.body), displayTo: t.displayTo }, edit ? { kind: "template", id } : null);
    notify(edit ? `Editing the template "${t.name}"` : `"${t.name}" is in the editor: set who it is for and the dates, then Publish`);
  }

  async function saveTemplate() {
    setTried(true);
    if (!title.trim()) return notify("Give the template a name in Notice Title");
    if (!hasBody) return notify("Write the notice before saving it as a template");
    const own = editing?.kind === "template" ? editing.id : "";
    const clash = tplRows.find((r) => r.id !== own && (r.name ?? "").trim().toLowerCase() === title.trim().toLowerCase());
    if (clash) return notify(`A template called "${clash.name}" already exists`);
    const data: TemplateData = { name: title.trim(), title: title.trim(), body: sanitizeNoticeHtml(body), displayTo: groups.length ? groupsLabel(groups) : "", date: fmtStamp(new Date().toISOString()), enabled: true };
    try {
      if (own) {
        const was = tplRows.find((r) => r.id === own);
        await templates.update({ id: own, data: { ...data, date: was?.date ?? data.date, enabled: was?.enabled ?? true } });
        notify("Template updated ✓");
      } else {
        await templates.create(data);
        notify("Saved as a template ✓");
      }
      setEditing(null);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save the template");
    }
  }

  async function toggleTemplate(id: string) {
    const t = tplRows.find((r) => r.id === id);
    if (!t) return;
    const { id: _id, created: _created, ...data } = t;
    try {
      await templates.update({ id, data: { ...data, enabled: !t.enabled } });
      notify(t.enabled ? `"${t.name}" disabled — it is no longer offered to start a notice from` : `"${t.name}" enabled ✓`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't change the template");
    }
  }

  async function removeTemplate() {
    if (!delTpl) return;
    try {
      await templates.remove(delTpl.id);
      if (editing?.kind === "template" && editing.id === delTpl.id) setEditing(null);
      notify("Template deleted ✓");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't delete the template");
    } finally { setDelTpl(null); }
  }

  // ---- publish / update
  const noticeTitle = (title.trim() || headline(bodyText)).slice(0, 200);
  const payload = () => ({
    title: noticeTitle,
    body: sanitizeNoticeHtml(body),
    ...audienceFor(groups),
    // "Enabled" off means the notice is filed but should not show: an end date
    // in the past is how the window expresses that.
    starts_on: enabled ? startDate || null : null,
    ends_on: enabled ? endDate || null : DISABLED_END,
  });
  const post = useMutation({
    mutationFn: () => (editing?.kind === "notice"
      // A school-wide notice carries no role (the API clears it too).
      ? api.updateAnnouncement(editing.id, { audience_value: null, ...payload() })
      : api.postAnnouncement(payload())),
    onSuccess: (saved) => {
      refresh();
      notify(publishedMessage(saved, new Date().toLocaleDateString("en-CA"), editing?.kind === "notice"));
      clear();
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't publish the notice"),
  });

  function publish() {
    setTried(true);
    if (!hasBody) return notify("Notice body is required");
    if (noticeTitle.length < 2) return notify("Give the notice a title of at least 2 characters");
    if (!startDate) return notify("Please select a start date");
    if (!endDate) return notify("Please select an end date");
    // A window that ends before it starts matches no day at all — the notice
    // would be filed and invisible, with nothing on screen to say why.
    if (endDate < startDate) return notify("End date must be on or after the start date");
    if (groups.length === 0) return notify("Please select who to display the notice to");
    post.mutate();
  }

  // ---- printing: the composer, or a published notice picked from the list
  const letterhead = usePrintHeaderFooter();
  const logo = useSchoolLogo();
  const { active: school } = useSchools();
  const composerPaper: NoticePaper = {
    title: title.trim() || headline(bodyText, 80),
    html: body,
    refNo: `NOTICE/${new Date().getFullYear()}${editing?.kind === "notice" ? `/${editing.id.slice(0, 6).toUpperCase()}` : ""}`,
    dateText: paperDate(startDate || today),
    schoolName: school.name || "",
    logoUrl: logo?.url ?? "",
    letterhead,
    perPage,
  };
  const [printing, setPrinting] = useState<NoticePaper | null>(null);
  const paper = printing ?? composerPaper;
  const fit = useNoticeFit(paper);
  const fitNow = useRef(fit);
  fitNow.current = fit;
  const notifyNow = useRef(notify);
  notifyNow.current = notify;

  function printPaper(p: NoticePaper) {
    if (!noticeHasContent(p.html)) return notify("There is nothing to print yet — write a notice or pick one");
    setPrinting(p);
  }
  // Printed once the sheet holds the notice and its text size is fitted.
  useEffect(() => {
    if (!printing) return;
    const id = requestAnimationFrame(() => {
      if (fitNow.current.overflow && printing.perPage !== 1) {
        notifyNow.current("This notice does not fit that many to a page. Choose 1 notice per page");
      } else {
        printIsolated(`${printing.title || "Notice"} ${today}`);
      }
      setPrinting(null);
    });
    return () => cancelAnimationFrame(id);
  }, [printing, today]);
  // Ctrl+P on this page prints the notice sheet, not the screen around it.
  useEffect(() => {
    let added = false;
    const before = () => { if (!document.body.classList.contains("print-isolate")) { document.body.classList.add("print-isolate"); added = true; } };
    const after = () => { if (added) document.body.classList.remove("print-isolate"); added = false; };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => { window.removeEventListener("beforeprint", before); window.removeEventListener("afterprint", after); };
  }, []);

  function printRow(id: string) {
    const a = byId.get(id);
    if (!a) return;
    printPaper({
      ...composerPaper,
      title: a.title,
      html: noticeToEditorHtml(a.body),
      refNo: `NOTICE/${new Date(a.created_at).getFullYear()}/${a.id.slice(0, 6).toUpperCase()}`,
      dateText: paperDate(a.starts_on || a.created_at.slice(0, 10)),
    });
  }

  // ---- the published list
  const [query, setQuery] = useState("");
  const [fAudience, setFAudience] = useState("");
  const [fStatus, setFStatus] = useState("");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      // A notice for Students and Parents is one the Students filter finds too.
      if (fAudience && r.displayTo !== fAudience && !(fAudience !== "All" && r.groups.includes(fAudience as Group))) return false;
      if (fStatus && r.status !== fStatus) return false;
      if (!inRange(r.created, fFrom, fTo)) return false;
      return !q || [r.title, r.text, r.startDate, r.endDate, r.createDate].some((x) => x.toLowerCase().includes(q));
    });
  }, [rows, query, fAudience, fStatus, fFrom, fTo]);
  const audienceOptions = useMemo(
    () => [...new Set([...DISPLAY_TO, ...rows.map((r) => r.displayTo)])].map((v) => ({ value: v, label: v === "All" ? "Everyone" : v })),
    [rows],
  );
  const activeFilters = [query, fAudience, fStatus, fFrom, fTo].filter(Boolean).length;
  const clearFilters = () => { setQuery(""); setFAudience(""); setFStatus(""); setFFrom(""); setFTo(""); };
  const filterKey = [query, fAudience, fStatus, fFrom, fTo].join("|");
  const [offset, setOffset] = useClampedOffset(filtered.length, PER, filterKey);
  const pageRows = filtered.slice(offset, offset + PER);
  const selection = useBulkSelection(pageRows.map((r) => r.id), filterKey);

  function editNotice(id: string) {
    const a = byId.get(id);
    if (!a) return;
    load({
      title: a.title,
      html: noticeToEditorHtml(a.body),
      displayTo: groupsLabel(groupsOf(a)),
      start: a.starts_on ?? "",
      end: a.ends_on && a.ends_on !== DISABLED_END ? a.ends_on : "",
      enabled: statusOf(a, today) !== "Disabled",
    }, { kind: "notice", id });
  }

  // Disable takes a notice off every board and the dashboard; Enable puts it
  // back from today, with no end date (Edit sets one).
  const toggle = useMutation({
    mutationFn: ({ id, enable }: { id: string; enable: boolean }) =>
      api.updateAnnouncement(id, enable ? { starts_on: today, ends_on: null } : { starts_on: null, ends_on: DISABLED_END }),
    onSuccess: (_a, v) => {
      refresh();
      notify(v.enable ? "Notice enabled — it shows from today with no end date. Edit it to set one ✓" : "Notice disabled — it is off the boards and the dashboard ✓");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't change the notice"),
  });

  // Deleting takes a notice off every board it was on, for good.
  const DELETE_CONSEQUENCE = "Each notice is removed permanently from the students', parents' and staff boards and the apps.";
  const [delRow, setDelRow] = useState<{ id: string; text: string } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const delOne = useMutation({
    mutationFn: (id: string) => api.deleteAnnouncement(id),
    onSuccess: (_d, id) => {
      qc.invalidateQueries({ queryKey: ["announcements"] }); qc.invalidateQueries({ queryKey: ["dashboard", "announcements"] });
      setDelRow(null); notify("Notice deleted");
      if (editing?.kind === "notice" && editing.id === id) clear();
    },
    onError: (e) => { setDelRow(null); notify(e instanceof Error ? e.message : "Couldn't delete the notice"); },
  });
  const delMany = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? filtered.map((r) => r.id) : selection.ids, api.deleteAnnouncement),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["announcements"] }); qc.invalidateQueries({ queryKey: ["dashboard", "announcements"] });
      setBulkOpen(false); selection.clear();
      notify(bulkMessage(r.done === 1 ? "notice" : "notices", r));
    },
    onError: (e) => { setBulkOpen(false); notify(e instanceof Error ? e.message : "Couldn't delete the notices"); },
  });

  const enabledTemplates = tplRows.filter((t) => t.enabled);
  const editingLabel = editing?.kind === "notice" ? "Edit Published Notice" : editing?.kind === "template" ? "Edit Notice Template" : null;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Notices"}</PageTitle>

      <div className="rounded-xl bg-amber-400 px-5 py-3.5 text-sm font-semibold text-amber-950 shadow-sm">A published notice shows on the dashboard, the portals and the mobile app from its start date to its end date.</div>

      {/* Notices saved on the old /notices page, which nothing read (BUG-002, second round). */}
      <OldNoticesToPublish onPublished={(t) => notify(`Published "${headline(t, 60)}" for its audience`)} />

      {/* Write */}
      <section ref={composer} className="scroll-mt-4 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">{editingLabel ?? "Write a Notice"}</h2>
          {editingLabel ? (
            <button type="button" onClick={clear} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-700"><X className="h-3.5 w-3.5" /> Cancel edit</button>
          ) : enabledTemplates.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-slate-500">
              Start from a template
              <select value="" onChange={(e) => { if (e.target.value) openTemplate(e.target.value, false); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-ink-800">
                <option value="">Choose…</option>
                {enabledTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          )}
        </div>

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
          <div className="min-w-0 space-y-4">
            <div>
              <Lbl>Notice Title</Lbl>
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Winter vacation" className={inp} />
              <p className="mt-1 text-xs text-slate-400">The heading on the boards and the printed notice; left blank, the body&apos;s first line is used. A template is saved under this name.</p>
            </div>
            <div>
              <Lbl req>Notice Body</Lbl>
              <NoticeEditor value={body} onChange={setBody} invalid={tried && !hasBody} onError={notify} />
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <div><Lbl req>Start Date</Lbl><input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={`${inp} ${startDate ? "" : "text-slate-400"}`} /></div>
              <div><Lbl req>End Date</Lbl><input type="date" min={startDate || undefined} value={endDate} onChange={(e) => setEndDate(e.target.value)} className={`${inp} ${endDate ? "" : "text-slate-400"}`} /></div>
              <div><Lbl req>Notice Display To</Lbl><AudiencePicker value={groups} onChange={setGroups} /></div>
            </div>
            <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />
          </div>

          {/* The printed page, as it prints (BUG-357). */}
          <div className="min-w-0" data-testid="notice-preview">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Print preview — A4</p>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                Notices per page
                <select value={perPage} onChange={(e) => setPerPage(Number(e.target.value) as 1 | 2 | 4)} className="rounded-lg border border-slate-200 px-2 py-1 text-sm text-ink-800">
                  {[1, 2, 4].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
            <NoticeSheetPreview paper={composerPaper} fontPt={fit.fontPt} />
            {fit.overflow && !printing && (
              <p role="status" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                {perPage === 1
                  ? "This notice is longer than one page even in small print, so it continues on a second sheet. Shorten it to keep it to one page."
                  : "This notice does not fit that many to a page. Choose 1 notice per page."}
              </p>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
          {(editing || title || hasBody) && <button type="button" onClick={clear} className={btnGhost}>Clear</button>}
          <button type="button" onClick={() => printPaper(composerPaper)} className={btnGhost}><Printer className="h-4 w-4" /> Print</button>
          <button type="button" onClick={saveTemplate} disabled={templates.saving} className={btnGhost}>
            <FilePlus2 className="h-4 w-4" /> {editing?.kind === "template" ? "Update Template" : "Save as Template"}
          </button>
          <button type="button" onClick={publish} disabled={post.isPending} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">
            {post.isPending ? "Saving…" : editing?.kind === "notice" ? "Update Notice" : "Publish Notice"}
          </button>
        </div>
      </section>

      {/* Published */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Published Notices</h2>
        <div className="mb-3 space-y-3">
          <FilterBar active={activeFilters} onClear={clearFilters}>
            <FilterSearch value={query} onChange={setQuery} placeholder="Search notices" />
            <FilterSelect label="Display to" value={fAudience} onChange={setFAudience} options={audienceOptions} allLabel="Any audience" />
            <FilterSelect label="Status" value={fStatus} onChange={setFStatus} options={(["Active", "Scheduled", "Expired", "Disabled"] as const).map((s) => ({ value: s, label: s }))} allLabel="Any status" />
            <FilterDate label="Created from" value={fFrom} onChange={setFFrom} max={fTo} />
            <FilterDate label="Created to" value={fTo} onChange={setFTo} min={fFrom} />
          </FilterBar>
          <BulkActionBar selection={selection} total={filtered.length} noun="notices">
            <BulkDeleteButton onClick={() => setBulkOpen(true)} />
          </BulkActionBar>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[1080px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="w-10 px-4 py-3"><SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every notice on this page" /></th>
                <th className="px-4 py-3">Display To</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Start Date</th><th className="px-4 py-3">End Date</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Notice</th><th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : rows.length ? "No notices match your filters" : "No notices published yet"}</td></tr>
              ) : pageRows.map((r) => {
                const off = r.status === "Disabled" || r.status === "Expired";
                return (
                  <tr key={r.id} className={`border-b border-slate-50 last:border-0 hover:bg-slate-50/60 ${editing?.kind === "notice" && editing.id === r.id ? "bg-brand-50/40" : ""}`}>
                    <td className="px-4 py-3"><SelectCheckbox checked={selection.isSelected(r.id)} onChange={() => selection.toggle(r.id)} label={`Select ${r.title}`} /></td>
                    <td className="px-4 py-3 text-ink-700">{r.displayTo}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-700">{r.createDate}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-700">{r.startDate}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-700">{r.endDate}</td>
                    <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLE[r.status]}`}>{r.status}</span></td>
                    <td className="max-w-md px-4 py-3 text-ink-700">
                      <p className="font-medium text-ink-800">{r.title}</p>
                      {r.text !== r.title && <NoticeBody body={r.body} inline className="line-clamp-2 text-xs text-slate-500" />}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <button onClick={() => editNotice(r.id)} title="Edit" aria-label={`Edit ${r.title}`} className={iconBtn}><Pencil className="h-3.5 w-3.5" /></button>
                        <button
                          onClick={() => toggle.mutate({ id: r.id, enable: off })}
                          disabled={toggle.isPending}
                          title={off ? "Enable" : "Disable"}
                          aria-label={`${off ? "Enable" : "Disable"} ${r.title}`}
                          className={`${iconBtn} disabled:opacity-50`}
                        >
                          {off ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                        </button>
                        <button onClick={() => printRow(r.id)} title="Print" aria-label={`Print ${r.title}`} className={iconBtn}><Printer className="h-3.5 w-3.5" /></button>
                        <button onClick={() => setDelRow({ id: r.id, text: r.title })} aria-label={`Delete ${r.title}`} title="Delete" className="grid h-8 w-8 place-items-center rounded-lg border border-rose-200 text-rose-600 transition hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-3 text-sm text-slate-500">{filtered.length} of {rows.length} notices</div>
        <Pager offset={offset} limit={PER} total={filtered.length} onOffset={setOffset} />
      </section>

      {/* Templates (BUG-358: Edit and Disable, beside Use and Delete) */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">Saved Notice Templates</h2>
          <div className="w-full sm:w-72"><FilterSearch value={tplQuery} onChange={setTplQuery} placeholder="Search templates" /></div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Notice</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {tplPage.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">{templates.isLoading ? "Loading…" : templates.isError ? "Couldn\'t load." : tplRows.length ? "No templates match your search" : "No templates yet. Write a notice and press Save as Template."}</td></tr>
              ) : tplPage.map((r) => (
                <tr key={r.id} className={`border-b border-slate-50 last:border-0 hover:bg-slate-50/60 ${editing?.kind === "template" && editing.id === r.id ? "bg-brand-50/40" : ""}`}>
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="max-w-sm px-4 py-3"><NoticeBody body={templateHtml(r.body)} inline className="line-clamp-2 text-xs text-slate-500" /></td>
                  <td className="whitespace-nowrap px-4 py-3 text-ink-700">{r.date}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Enabled" : "Disabled"}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button onClick={() => openTemplate(r.id, false)} disabled={!r.enabled} title={r.enabled ? "Use for a new notice" : "Enable the template to use it"} className="h-8 rounded-lg border border-brand-200 bg-brand-50 px-3 text-xs font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-50">Use</button>
                      <button onClick={() => openTemplate(r.id, true)} title="Edit" aria-label={`Edit ${r.name}`} className={iconBtn}><Pencil className="h-3.5 w-3.5" /></button>
                      <button onClick={() => toggleTemplate(r.id)} disabled={templates.saving} title={r.enabled ? "Disable" : "Enable"} aria-label={`${r.enabled ? "Disable" : "Enable"} ${r.name}`} className={`${iconBtn} disabled:opacity-50`}>
                        {r.enabled ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                      <button onClick={() => setDelTpl({ id: r.id, name: r.name })} title="Delete" aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-rose-200 text-rose-600 transition hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 text-sm text-slate-500">{tplFiltered.length} of {tplRows.length} templates</div>
        <Pager offset={tplOffset} limit={TPL_PER} total={tplFiltered.length} onOffset={setTplOffset} />
      </section>

      {/* The sheet the text size is fitted on (useNoticeFit): off screen, always
          the page's size, never printed. */}
      <div aria-hidden className="pointer-events-none fixed left-[-10000px] top-0 print:hidden">
        <NoticeSheet paper={paper} fontPt={fit.fontPt} bodyRef={fit.bodyRef} />
      </div>
      {/* What goes to the printer: only this sheet (printIsolated), on A4 with
          no browser margins. A notice too long for one page even in small
          print continues on a second sheet rather than being cut off. */}
      <div aria-hidden className="print-root hidden print:block" data-print-own-look data-testid="notice-letterhead">
        <style media="print">{"@page { size: A4 portrait; margin: 0; }"}</style>
        <NoticeSheet paper={paper} fontPt={fit.fontPt} allowOverflow={fit.overflow && paper.perPage === 1} />
      </div>

      {delRow && (
        <ConfirmModal
          title="Delete notice"
          message={`Delete "${delRow.text}"? ${DELETE_CONSEQUENCE.replace("Each notice is", "It is")}`}
          confirmLabel={delOne.isPending ? "Deleting…" : "Delete"}
          tone="danger"
          busy={delOne.isPending}
          onClose={() => setDelRow(null)}
          onConfirm={() => delOne.mutate(delRow.id)}
        />
      )}
      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(filtered.length)}
          noun={selection.count(filtered.length) === 1 ? "notice" : "notices"}
          consequence={DELETE_CONSEQUENCE}
          allMatching={selection.allMatching}
          busy={delMany.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => delMany.mutate()}
        />
      )}
      {delTpl && (
        <ConfirmModal
          title="Delete notice template"
          message={`Delete the template "${delTpl.name}"? Notices already published from it stay.`}
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setDelTpl(null)}
          onConfirm={removeTemplate}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
