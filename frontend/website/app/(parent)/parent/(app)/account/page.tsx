"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  Bell,
  BookOpen,
  CalendarCheck2,
  Check,
  ChevronDown,
  ClipboardList,
  GraduationCap,
  IndianRupee,
  Info,
  Loader2,
  Lock,
  Mail,
  Megaphone,
  Phone,
  ShieldCheck,
  Smartphone,
  UserRound,
  Users,
} from "lucide-react";
import { LoadFailed } from "@parent/components/ui";
import { Chip, IconRow, KeyValue, Panel, PanelHead, ProfileTabs, ProfileTile, StatTile, StatusPill, type ProfileTab } from "@/components/ProfileBlocks";
import { AskOfficeLink } from "@parent/components/AskOfficeLink";
import { ChangePasswordModal } from "@skolar/ui";
import { api } from "@skolar/api";
import { useAuth } from "@parent/lib/auth";
import { useChildren } from "@parent/lib/children";
import { PREF_DOC_KEY, usePreferences } from "@parent/lib/preferences";

/**
 * Account: the parent's profile and settings, on one page.
 *
 * Profile and Settings used to be two pages that repeated each other: the
 * sign-in email, Change Password and the linked children were on both (Parent
 * TEST 2 BUG-07, Parent BUG-124). They are one page now, in tabs, and each item
 * is in exactly one of them:
 *
 *   Profile         the school's record of you, your children, the default child
 *   Security        sign-in email, password, this device, the 2FA note
 *   Notifications   the alert matrix, with an all-on/off and per-channel switch
 *   App preferences language, time zone, date format
 *   Payments        the preferred payment method
 *   Privacy & data  who may write first, and a copy of your data
 *
 * /profile and /settings still work: each redirects here, to its tab.
 *
 * Everything below is read from the server or saved to it. Controls with
 * nothing behind them were removed rather than left inert (a fake 2FA switch,
 * a "Theme" row, profile-visibility pickers): a switch that does nothing tells
 * the reader something untrue about their own account.
 */

const TABS = [
  { key: "profile", label: "Profile" },
  { key: "security", label: "Security" },
  { key: "notifications", label: "Notifications" },
  { key: "preferences", label: "App preferences" },
  { key: "payments", label: "Payments" },
  { key: "privacy", label: "Privacy & data" },
] as const;
type TabKey = (typeof TABS)[number]["key"];
const isTab = (v: string | null | undefined): v is TabKey => TABS.some((t) => t.key === v);

/** One notification row: a label and the three channel keys it owns. */
const NOTIF_ROWS = [
  { key: "attendance", label: "Attendance alerts", icon: <CalendarCheck2 className="h-4 w-4" />, tile: "bg-emerald-50 text-emerald-600" },
  { key: "assignment", label: "Assignment reminders", icon: <ClipboardList className="h-4 w-4" />, tile: "bg-amber-50 text-amber-600" },
  { key: "exam", label: "Exam result updates", icon: <BookOpen className="h-4 w-4" />, tile: "bg-blue-50 text-blue-600" },
  { key: "fee", label: "Fee due reminders", icon: <IndianRupee className="h-4 w-4" />, tile: "bg-rose-50 text-rose-600" },
  { key: "ptm", label: "PTM / meeting updates", icon: <Users className="h-4 w-4" />, tile: "bg-brand-50 text-brand-600" },
  { key: "announcement", label: "School announcements", icon: <Megaphone className="h-4 w-4" />, tile: "bg-sky-50 text-sky-600" },
] as const;

const CHANNELS = ["email", "sms", "app"] as const;
const CHANNEL_LABEL: Record<(typeof CHANNELS)[number], string> = { email: "Email", sms: "SMS", app: "In-App" };

/** Every switch key in the matrix, `notify.<row>.<channel>`: the keys
 *  skolar_common/notify.py reads before it sends anything. */
const notifKey = (row: string, ch: string) => `notify.${row}.${ch}`;
const ALL_NOTIF_KEYS = NOTIF_ROWS.flatMap((r) => CHANNELS.map((ch) => notifKey(r.key, ch)));

const LANGUAGES = ["English", "हिन्दी", "मराठी", "தமிழ்"];
const DATE_FORMATS = ["DD Mon YYYY", "DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"];
const TIME_ZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "UTC"];
const PAY_METHODS = ["UPI", "Card", "Net Banking"] as const;

/** The child-switcher's storage key, read here so the picker opens on whatever
 *  the switcher currently has. Writes go through setActiveChildId, which owns
 *  the key — the two controls cannot disagree. */
const ACTIVE_CHILD_KEY = "skolar.parent.activeChildId";

function Toggle({
  on,
  onChange,
  label,
}: {
  on: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? "bg-brand-600" : "bg-slate-200"}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${on ? "left-[1.375rem]" : "left-0.5"}`} />
    </button>
  );
}

/** A real picker. The old "selects" were buttons that opened nothing. */
function Select({
  value,
  options,
  onChange,
  label,
  className = "w-40",
}: {
  value: string;
  options: readonly string[];
  onChange: (next: string) => void;
  label: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full appearance-none rounded-xl border border-slate-200 bg-white pl-3 pr-8 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:border-brand-400 focus:outline-none"
      >
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

function Field({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-3">
      <span className="text-sm text-slate-500">{label}</span>
      <span className="text-right">
        <span className="block text-sm font-semibold text-ink-800">{value}</span>
        {hint && <span className="block text-xs text-slate-400">{hint}</span>}
      </span>
    </div>
  );
}

export default function AccountPage() {
  const { user, logout } = useAuth();
  const { children, setActiveChildId, isError: childrenError } = useChildren();
  const prefs = usePreferences();
  const [pwOpen, setPwOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  /*  The tab is in the address (?tab=security), so /settings can redirect to
   *  the right one and a tab can be bookmarked. Read off the URL after mount
   *  rather than with useSearchParams(), which would put the page behind a
   *  Suspense boundary at prerender. A #hash is honoured too.  */
  const [tab, setTabState] = useState<TabKey>("profile");
  useEffect(() => {
    const fromQuery = new URLSearchParams(window.location.search).get("tab");
    const fromHash = window.location.hash.replace(/^#/, "");
    if (isTab(fromQuery)) setTabState(fromQuery);
    else if (isTab(fromHash)) setTabState(fromHash);
  }, []);
  const setTab = useCallback((next: TabKey) => {
    setTabState(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    url.hash = "";
    window.history.replaceState(window.history.state, "", url.toString());
  }, []);

  // The guardian record the school holds: name, email, phone, relationship and
  // the children, with their admission numbers.
  const meQ = useQuery({ queryKey: ["guardian-me"], queryFn: () => api.myGuardianProfile() });
  const g = meQ.data;

  const name = useMemo(() => {
    if (g) return `${g.first_name} ${g.last_name ?? ""}`.trim();
    return user?.full_name ?? "Parent";
  }, [g, user]);

  // Addresses are not case-sensitive; shown as the sign-in shows them (BUG-114).
  const email = (g?.email ?? user?.email ?? null)?.toLowerCase() ?? null;
  const signInEmail = user?.email?.toLowerCase() ?? null;

  const rows = [
    { label: "Full Name", value: name, icon: <UserRound className="h-4 w-4" /> },
    { label: "Email Address", value: email, icon: <Mail className="h-4 w-4" /> },
    { label: "Phone Number", value: g?.phone ?? null, icon: <Phone className="h-4 w-4" /> },
    { label: "Relationship", value: g?.relation ? g.relation[0]!.toUpperCase() + g.relation.slice(1) : null, icon: <Users className="h-4 w-4" /> },
  ];

  const [defaultChild, setDefaultChild] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    try {
      return window.localStorage.getItem(ACTIVE_CHILD_KEY) ?? "";
    } catch {
      return "";
    }
  });

  const childOptions = useMemo(
    () => children.map((c) => `${c.first_name} ${c.last_name ?? ""}`.trim()),
    [children],
  );
  const defaultChildName = useMemo(() => {
    const match = children.find((c) => c.id === defaultChild) ?? children[0];
    return match ? `${match.first_name} ${match.last_name ?? ""}`.trim() : "";
  }, [children, defaultChild]);

  /** Pick the child every page opens on. Writes the switcher's own key, so the
   *  choice survives a reload — which is what TC-SHELL-017 was really about. */
  const chooseDefaultChild = useCallback(
    (picked: string) => {
      const match = children.find((c) => `${c.first_name} ${c.last_name ?? ""}`.trim() === picked);
      if (!match) return;
      setDefaultChild(match.id);
      // setActiveChildId persists to ACTIVE_CHILD_KEY itself, so the switcher
      // in the top bar moves with this control instead of waiting for a reload.
      setActiveChildId(match.id);
    },
    [children, setActiveChildId],
  );

  /*  The master and per-channel switches (Parent TEST 2 BUG-06).
   *
   *  Eighteen switches with no way to turn them all off at once. These write
   *  the same `notify.<row>.<channel>` keys the row switches do, through the
   *  same preference PUT, in one request — so the server's notify_users honours
   *  them exactly as it honours a row switch. A master/channel switch reads ON
   *  only when every switch under it is on.  */
  const notifOnCount = ALL_NOTIF_KEYS.filter((k) => prefs.bool(k)).length;
  const allNotifOn = notifOnCount === ALL_NOTIF_KEYS.length;
  const setAllNotifications = (on: boolean) =>
    prefs.setMany(Object.fromEntries(ALL_NOTIF_KEYS.map((k) => [k, on])));
  const channelOn = (ch: string) => NOTIF_ROWS.every((r) => prefs.bool(notifKey(r.key, ch)));
  const setChannel = (ch: string, on: boolean) =>
    prefs.setMany(Object.fromEntries(NOTIF_ROWS.map((r) => [notifKey(r.key, ch), on])));

  /** Everything the portal holds about this account, as a spreadsheet (CSV)
   *  or a printable page to save as PDF (BUG-127). */
  const downloadMyData = useCallback(async (as: "csv" | "pdf") => {
    setExporting(true);
    try {
      const [me, guardianRecord, savedPrefs] = await Promise.all([
        api.me().catch(() => null),
        api.myGuardianProfile().catch(() => null),
        api.getPreference(PREF_DOC_KEY).catch(() => ({ value: {} })),
      ]);
      const out: Array<[string, string, string]> = [];
      const add = (section: string, field: string, value: unknown) =>
        out.push([section, field, value == null || value === "" ? "" : String(value)]);
      add("Account", "Name", me?.full_name);
      add("Account", "Sign-in email", me?.email?.toLowerCase());
      add("School record", "Name", guardianRecord ? `${guardianRecord.first_name} ${guardianRecord.last_name ?? ""}`.trim() : "");
      add("School record", "Email", guardianRecord?.email?.toLowerCase());
      add("School record", "Mobile", guardianRecord?.phone);
      add("School record", "Relationship", guardianRecord?.relation);
      for (const c of children) {
        add("Child", `${c.first_name} ${c.last_name ?? ""}`.trim(), [c.admission_no && `Adm ${c.admission_no}`, c.roll_no && `Roll ${c.roll_no}`, c.class_label].filter(Boolean).join(" · "));
      }
      for (const [k, v] of Object.entries((savedPrefs.value ?? {}) as Record<string, unknown>)) add("Setting", k, v);
      const day = new Date().toISOString().slice(0, 10);
      if (as === "csv") {
        const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
        const csv = "﻿" + [["Section", "Field", "Value"], ...out].map((r) => r.map(esc).join(",")).join("\r\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `skolar-my-data-${day}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } else {
        const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const html = `<!doctype html><html><head><meta charset="utf-8"><title>My data ${day}</title>
<style>body{font-family:Inter,Arial,sans-serif;margin:32px;color:#0f172a}h1{font-size:20px}td,th{border-bottom:1px solid #e2e8f0;padding:6px 8px;text-align:left;font-size:13px}table{border-collapse:collapse;width:100%}</style>
</head><body><h1>My data, ${esc(day)}</h1><table><tr><th>Section</th><th>Field</th><th>Value</th></tr>${out.map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join("")}</table></body></html>`;
        const w = window.open("", "_blank", "width=840,height=1000");
        if (w) {
          w.document.write(html);
          w.document.close();
          w.focus();
          setTimeout(() => w.print(), 300);
        }
      }
    } finally {
      setExporting(false);
    }
  }, [children]);

  /** The tabs that save preferences need the preference document. */
  const prefsTab = tab === "notifications" || tab === "preferences" || tab === "payments" || tab === "privacy";

  const relation = g?.relation ? g.relation[0]!.toUpperCase() + g.relation.slice(1) : null;
  const linkedCount = g?.children.length ?? children.length;
  const profileTabs: ProfileTab<TabKey>[] = TABS.map((t) => ({ key: t.key, label: t.label, count: t.key === "profile" ? linkedCount : undefined }));

  return (
    <div className="space-y-5">
      {/* Page header: what this page is, and whether a change has been saved */}
      <Panel className="flex flex-wrap items-center gap-4 px-5 py-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-brand-600"><UserRound className="h-6 w-6" /></span>
        <div className="min-w-[12rem] flex-1">
          <h1 className="font-sans text-xl font-semibold text-ink-900">My Account</h1>
          <p className="text-sm text-slate-500">Your details with the school, your sign-in and your preferences.</p>
        </div>
        {prefsTab && !prefs.isError && (
          <p className="text-xs font-medium text-slate-400" aria-live="polite">
            {prefs.saveFailed ? (
              <span className="inline-flex items-center gap-1.5 text-rose-600">
                <AlertCircle className="h-3.5 w-3.5" /> Couldn&apos;t save that change
              </span>
            ) : prefs.isSaving ? (
              <span className="inline-flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving…</span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-emerald-600"><Check className="h-3.5 w-3.5" /> Changes save automatically</span>
            )}
          </p>
        )}
      </Panel>

      {/* Identity */}
      <Panel className="flex flex-wrap items-center gap-5 px-5 py-5">
        <ProfileTile name={name} photoUrl={null} />
        <div className="min-w-[14rem] flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-sans text-lg font-bold text-ink-900">{name}</h2>
            {!meQ.isLoading && <StatusPill label={g ? "Linked to the school record" : "Not linked yet"} on={!!g} />}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500">
            {g?.phone && <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" /> {g.phone}</span>}
            {email && <span className="inline-flex items-center gap-1.5 break-all"><Mail className="h-3.5 w-3.5" /> {email}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Chip>Parent</Chip>
          {relation && <Chip>{relation}</Chip>}
          {linkedCount > 0 && <Chip>{linkedCount} {linkedCount === 1 ? "child" : "children"}</Chip>}
        </div>
      </Panel>

      <ProfileTabs tabs={profileTabs} value={tab} onChange={setTab} />

      <div role="tabpanel" id={`account-panel-${tab}`} className="space-y-5">
        {tab === "profile" && (
          meQ.isLoading ? (
            <Panel><p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Panel>
          ) : (
            <>
              {meQ.isError && (
                <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
                  Your login isn&apos;t linked to a guardian record yet, so only your account name and email are shown.
                  Ask the school office to link it.
                </p>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatTile label="Children Linked" value={linkedCount} hint={linkedCount ? undefined : "Ask the office to link them"} icon={<Users className="h-5 w-5" />} tint="bg-gradient-to-br from-brand-500 to-brand-700" />
                <StatTile label="Default Child" value={defaultChildName || "—"} hint="The child every page opens on" icon={<GraduationCap className="h-5 w-5" />} tint="bg-gradient-to-br from-emerald-500 to-emerald-600" />
                <StatTile
                  label="Alerts On"
                  value={prefs.isError ? "—" : `${notifOnCount} / ${ALL_NOTIF_KEYS.length}`}
                  hint={prefs.isError ? undefined : allNotifOn ? "Every alert is on" : notifOnCount === 0 ? "Every alert is off" : "Change on Notifications"}
                  icon={<Bell className="h-5 w-5" />}
                  tint="bg-gradient-to-br from-accent-400 to-accent-500"
                />
                <StatTile label="Relationship" value={relation ?? "—"} icon={<UserRound className="h-5 w-5" />} tint="bg-gradient-to-br from-violet-500 to-violet-600" />
              </div>

              <div className="grid gap-5 lg:grid-cols-2">
                <Panel>
                  <PanelHead title="Personal Information" />
                  <div className="px-5 py-3">
                    {rows.map((r) => (
                      <IconRow key={r.label} icon={r.icon} label={r.label} value={r.value ?? "Not on record"} wrap />
                    ))}
                  </div>
                  {/* A way to ask, not only a sentence saying who to ask (BUG-117). */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-3">
                    <p className="text-xs text-slate-500">The school office keeps these details. Something wrong?</p>
                    <AskOfficeLink />
                  </div>
                </Panel>

                {/* The one list of children: it was on Profile and again on
                    Settings as "Linked Children" (BUG-124). */}
                <Panel>
                  <PanelHead icon={<GraduationCap className="h-5 w-5" />} title="My Children" />
                  {(g?.children.length ?? 0) === 0 ? (
                    <p className="p-5 text-sm text-slate-500">No child is linked to your account yet.</p>
                  ) : (
                    <dl className="px-5 py-3">
                      {g!.children.map((c) => {
                        const linked = children.find((x) => x.id === c.id);
                        return (
                          <KeyValue
                            key={c.id}
                            label={c.name}
                            value={
                              <span>
                                {linked?.class_label ?? "No class assigned yet"}
                                <span className="block text-xs font-normal text-slate-500">
                                  {c.admission_no ? `Adm ${c.admission_no}` : "No admission number on file"}
                                  {linked?.roll_no ? ` · Roll ${linked.roll_no}` : ""}
                                </span>
                              </span>
                            }
                          />
                        );
                      })}
                    </dl>
                  )}
                  {children.length > 1 && !childrenError && (
                    <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-4">
                      <span className="text-sm text-ink-700">Default child<span className="block text-xs text-slate-400">The child every page opens on</span></span>
                      <Select label="Default child" value={defaultChildName} options={childOptions} onChange={chooseDefaultChild} />
                    </div>
                  )}
                  <p className="border-t border-slate-200 px-5 py-3 text-xs text-slate-400">
                    Only the school office can link or unlink a child. Contact them if someone is missing.
                  </p>
                </Panel>
              </div>
            </>
          )
        )}

        {tab === "security" && (
          <div className="max-w-3xl">
            <Panel>
              <PanelHead icon={<ShieldCheck className="h-5 w-5" />} title="Sign-in & Security" />
              <div className="px-5 py-2">
                <div className="divide-y divide-slate-100">
                  <Field
                    label="Sign-in email"
                    value={signInEmail ?? "—"}
                    hint={g?.email && g.email.toLowerCase() !== signInEmail ? `The school's record has ${g.email.toLowerCase()}: see the Profile tab` : undefined}
                  />
                  <div className="flex items-center justify-between py-3">
                    <span className="text-sm text-slate-500">Password</span>
                    <button onClick={() => setPwOpen(true)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50">Change Password</button>
                  </div>
                  <div className="flex items-center justify-between py-3">
                    <span className="text-sm text-slate-500">This device</span>
                    <button onClick={() => logout()} className="rounded-lg border border-rose-100 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-100">Sign out</button>
                  </div>
                </div>
                {/* Two-factor authentication used to sit here as a toggle shown ON.
                    Nothing in the platform implements it — no enrolment, no
                    verification, no column — so the switch told every parent their
                    account was protected in a way it was not. Stating the truth is
                    the only honest option until auth-service supports it. */}
                <p className="mb-3 mt-2 flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  Two-factor authentication isn&apos;t available on this portal yet. Your account is
                  protected by your password alone — the school will let you know when 2FA is offered.
                </p>
              </div>
            </Panel>
          </div>
        )}

        {prefsTab && prefs.isError && (
          <LoadFailed what="your settings" onRetry={() => window.location.reload()} />
        )}

        {tab === "notifications" && !prefs.isError && (
          <div className="max-w-3xl">
            <Panel>
              <PanelHead icon={<Bell className="h-5 w-5" />} title="Notification Preferences" />
              <div className="px-5 py-4">
                {/* Master switch (BUG-06): every row on every channel. */}
                <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-brand-100 bg-brand-50/50 px-3.5 py-3">
                  <span className="text-sm font-semibold text-ink-800">
                    All notifications
                    <span className="block text-xs font-normal text-slate-500">
                      {allNotifOn ? "Every alert is on" : notifOnCount === 0 ? "Every alert is off" : `${notifOnCount} of ${ALL_NOTIF_KEYS.length} on`}
                    </span>
                  </span>
                  <Toggle label="All notifications" on={allNotifOn} onChange={setAllNotifications} />
                </div>

                <div className="-mx-1 overflow-x-auto px-1">
                  <div className="min-w-[17rem]">
                    <div className="mb-2 grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-3 pl-11 text-xs font-semibold text-slate-400">
                      <span />
                      {CHANNELS.map((ch) => <span key={ch} className="w-11 text-center">{CHANNEL_LABEL[ch]}</span>)}
                    </div>
                    {/* One switch per channel column: all Email, all SMS, all In-App. */}
                    <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-3 border-b border-slate-100 pb-3">
                      <span className="pl-11 text-xs font-semibold uppercase tracking-wide text-slate-400">Whole channel</span>
                      {CHANNELS.map((ch) => (
                        <span key={ch} className="flex w-11 justify-center">
                          <Toggle label={`All ${CHANNEL_LABEL[ch]} notifications`} on={channelOn(ch)} onChange={(v) => setChannel(ch, v)} />
                        </span>
                      ))}
                    </div>
                    <div className="space-y-2.5">
                      {NOTIF_ROWS.map((r) => (
                        <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-3">
                          <span className="flex items-center gap-2.5 text-sm font-medium text-slate-700">
                            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${r.tile}`}>{r.icon}</span>
                            <span className="min-w-0 truncate">{r.label}</span>
                          </span>
                          {CHANNELS.map((ch) => {
                            const key = notifKey(r.key, ch);
                            return (
                              <span key={ch} className="flex w-11 justify-center">
                                <Toggle label={`${r.label} — ${ch}`} on={prefs.bool(key)} onChange={(v) => prefs.set(key, v)} />
                              </span>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </Panel>
          </div>
        )}

        {tab === "preferences" && !prefs.isError && (
          <div className="max-w-3xl">
            <Panel>
              <PanelHead icon={<Smartphone className="h-5 w-5" />} title="App Preferences" />
              <div className="space-y-3.5 px-5 py-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-ink-700">Language</span>
                  <Select label="Language" value={prefs.text("app.language")} options={LANGUAGES} onChange={(v) => prefs.set("app.language", v)} />
                </div>
                {/* Said, not left to be discovered: the choice is kept for when the
                    portal is translated, and nothing is translated yet (PP-059). */}
                {prefs.text("app.language") !== "English" && (
                  <p className="-mt-2 text-xs text-slate-500">Saved. Pages are shown in English for now.</p>
                )}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-ink-700">Time zone</span>
                  <Select label="Time zone" value={prefs.text("app.timeZone")} options={TIME_ZONES} onChange={(v) => prefs.set("app.timeZone", v)} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-ink-700">Date format</span>
                  <Select label="Date format" value={prefs.text("app.dateFormat")} options={DATE_FORMATS} onChange={(v) => prefs.set("app.dateFormat", v)} />
                </div>
              </div>
              {/* A "Theme" row used to sit here reading "Light". It opened no
                  picker, offered no dark option and touched nothing — the portal
                  has no dark theme behind it. Removed rather than left inert.
                  The default child is with the children, on the Profile tab. */}
            </Panel>
          </div>
        )}

        {tab === "payments" && !prefs.isError && (
          <div className="max-w-3xl">
            <Panel>
              <PanelHead icon={<IndianRupee className="h-5 w-5" />} title="Payment & Billing" />
              <div className="px-5 py-4">
                <p className="text-sm text-ink-700">Preferred payment method</p>
                <p className="mb-2 text-xs text-slate-400">Opens first when you pay a fee online. Card and UPI details are typed into the payment window each time and are never kept here.</p>
                <div className="flex gap-2">
                  {PAY_METHODS.map((m) => {
                    const active = prefs.text("billing.preferredMethod") === m;
                    return (
                      <button
                        key={m}
                        aria-pressed={active}
                        onClick={() => prefs.set("billing.preferredMethod", m)}
                        className={`flex-1 rounded-lg border px-2 py-2 text-xs font-semibold transition ${active ? "border-brand-400 bg-brand-50 text-brand-600" : "border-slate-200 text-ink-700 hover:bg-slate-50"}`}
                      >{m}</button>
                    );
                  })}
                </div>
              </div>
            </Panel>
          </div>
        )}

        {tab === "privacy" && !prefs.isError && (
          <div className="max-w-3xl">
            <Panel>
              <PanelHead icon={<Lock className="h-5 w-5" />} title="Privacy & Your Data" />
              <div className="space-y-4 px-5 py-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-ink-700">
                    Allow teachers to start a conversation with me
                    <span className="block text-xs text-slate-400">You can always write to them; this is about them writing first.</span>
                  </span>
                  <Toggle label="Allow teachers to contact me" on={prefs.bool("privacy.teachersMayContact")} onChange={(v) => prefs.set("privacy.teachersMayContact", v)} />
                </div>
                {/* Profile visibility, emergency-contact sharing and a consent switch
                    sat here and nothing read them; "Nobody" could sit beside "allow
                    teachers to contact me" (BUG-122). Removed rather than left inert. */}
                <div className="border-t border-slate-100 pt-4">
                  <p className="text-sm text-ink-700">A copy of what the portal holds about you</p>
                  <p className="text-xs text-slate-400">Your account, your record with the school, your children and these settings.</p>
                  {/* A spreadsheet or a printable page, not a raw .json file (BUG-127). */}
                  <div className="mt-2 flex gap-2">
                    <button onClick={() => downloadMyData("csv")} disabled={exporting} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-brand-600 transition hover:bg-brand-50 disabled:opacity-60">
                      {exporting ? "Preparing…" : "Spreadsheet (CSV)"}
                    </button>
                    <button onClick={() => downloadMyData("pdf")} disabled={exporting} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-brand-600 transition hover:bg-brand-50 disabled:opacity-60">
                      Print / PDF
                    </button>
                  </div>
                </div>
              </div>
            </Panel>
          </div>
        )}
      </div>

      {pwOpen && (
        <ChangePasswordModal
          onClose={() => setPwOpen(false)}
          onSubmit={(current, next) => api.changePassword({ current_password: current, new_password: next })}
          onChanged={() => logout()}
        />
      )}
    </div>
  );
}
