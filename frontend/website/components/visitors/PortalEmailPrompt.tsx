"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import { ArrowRight, AtSign, Check, Loader2, Mail, UserRound } from "lucide-react";
import { isDemoSession } from "@skolar/ui";
import { visitorId } from "@/lib/track";

/**
 * The "who's visiting?" pop-up on the portals (/app, /staff, /student,
 * /parent) — never on the public site, and only in the LIVE DEMO: a tab the
 * website's demo opened (isDemoSession). A school's own teacher, parent or
 * principal who signs in for real is a user, not a visitor, and never sees it.
 * Nor does a sign-in screen: it waits for the portal itself. It asks who is visiting:
 * name, email or phone, and whether they are a principal, teacher, parent or
 * other (all three required), and saves it with
 * POST /api/marketing/portal-visitors; skolarbot.com/admin lists the answers.
 *
 * Once per browser: after it is answered it never shows again, on any
 * portal. It cannot be put off: there is no close button, no "Not now", and
 * neither Esc nor a click outside closes it - the demo goes on once the form is
 * filled in, and Tab keeps to the form, not the page behind it. Only if the
 * details were filled in correctly but could not be SAVED (the server is down)
 * does it let the visitor in, for this tab only, rather than lock the demo.
 * It stays out of frames (a portal shown inside another page) and out of
 * automated browsers, which are test runs rather than visitors.
 */
export type PortalName = "principal" | "staff" | "student" | "parent" | "super-admin";

const LABEL: Record<PortalName, string> = {
  principal: "Principal",
  staff: "Teacher",
  student: "Student",
  parent: "Parent",
  "super-admin": "Super admin",
};

// "I am a ..." — the same list as VISITOR_ROLES in comm-service visitors.py.
const ROLES = [
  { key: "principal", label: "Principal" },
  { key: "teacher", label: "Teacher" },
  { key: "parent", label: "Parent" },
  { key: "other", label: "Other" },
] as const;
type Role = (typeof ROLES)[number]["key"];
// Chosen to start with from the portal being visited; the visitor can change it.
const ROLE_OF_PORTAL: Partial<Record<PortalName, Role>> = {
  principal: "principal",
  staff: "teacher",
  parent: "parent",
};

// What a correct answer looks like; comm-service visitors.py checks the same.
// An email needs a name, an @, a domain and a real ending (".com", ".in"...).
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
// An Indian mobile: 10 digits starting 6-9, with +91, 91 or 0 in front allowed.
const PHONE_RE = /^(?:\+?91|0)?[6-9]\d{9}$/;

/** Why this email or phone is not usable, or "" when it is. */
export function contactProblem(raw: string): string {
  const v = raw.trim();
  if (!v) return "Please enter your email or phone number.";
  if (v.includes("@")) {
    return EMAIL_RE.test(v) ? "" : "Please enter a correct email, like name@school.com.";
  }
  const digits = v.replace(/[\s-]/g, "");
  if (/^\+?\d+$/.test(digits)) {
    return PHONE_RE.test(digits) ? "" : "Please enter a correct 10-digit mobile number.";
  }
  return "Please enter a correct email (like name@school.com) or a 10-digit mobile number.";
}

const GIVEN_KEY = "skolar.portalVisitor.email";
// Filled in, but the server could not save it: let this tab in, ask next visit.
const UNSAVED_KEY = "skolar.portalVisitor.unsaved";
const DELAY_MS = 1200;

/** A sign-in screen ("/staff/login", "/app/login"...): not the portal yet. */
const isSignIn = (path: string) => /\/login(\/|$)/.test(path);

function shouldAsk(path: string): boolean {
  try {
    // Only a demo tab: the demo's sign-in marks it (rememberDemoSession), a
    // real sign-in does not, and signing out clears it.
    if (!isDemoSession()) return false;
    if (isSignIn(path)) return false;
    if (window.top !== window.self) return false;
    if (navigator.webdriver) return false;
    if (localStorage.getItem(GIVEN_KEY)) return false;
    if (sessionStorage.getItem(UNSAVED_KEY)) return false;
    return true;
  } catch {
    // Storage blocked: we could not remember an answer, so asking would mean
    // asking on every page. Stay quiet instead.
    return false;
  }
}

export function PortalEmailPrompt({ portal }: { portal: PortalName }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState(""); // an email, or a phone number
  const [role, setRole] = useState<Role | "">(ROLE_OF_PORTAL[portal] ?? "");
  const [website, setWebsite] = useState(""); // honeypot
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState("");
  // Each field's own message, shown under it. The contact box is checked when
  // the visitor leaves it, and again on every keystroke once it has been shown.
  const [nameErr, setNameErr] = useState("");
  const [contactErr, setContactErr] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname() ?? "";

  // Looked at again on every page: the demo is marked while its sign-in screen
  // signs in, and this layout stays mounted from there into the portal.
  useEffect(() => {
    if (open || !shouldAsk(pathname)) return;
    const t = setTimeout(() => { if (shouldAsk(window.location.pathname)) setOpen(true); }, DELAY_MS);
    return () => clearTimeout(t);
  }, [pathname, open]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    // Tab and Shift+Tab go round the form's own fields and button, never to
    // the page behind it, which the form has to be filled in to reach.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !dialogRef.current) return;
      const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>("input:not([tabindex='-1']), button:not([disabled])"))
        .filter((el) => el.offsetParent !== null || el.getAttribute("type") === "radio");
      const first = items[0], last = items[items.length - 1];
      if (!first || !last) return;
      const at = document.activeElement as HTMLElement | null;
      if (!at || !dialogRef.current.contains(at)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const who = name.trim();
    const value = contact.trim();
    const badName = who ? "" : "Please enter your name.";
    const badContact = contactProblem(value);
    setNameErr(badName); setContactErr(badContact);
    if (badName || badContact) return;
    if (!role) { setErr("Please choose who you are."); return; }
    // One box takes either: an @ makes it an email, anything else a phone number.
    const isEmail = value.includes("@");
    setState("busy"); setErr("");
    try {
      const res = await fetch("/api/marketing/portal-visitors", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: who, email: isEmail ? value : "", phone: isEmail ? "" : value, role,
          portal, path: window.location.pathname, visitor_id: visitorId(), website,
        }),
      });
      if (res.status >= 500) { letInUnsaved(); return; }
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message || "Could not save your details. Please try again.");
      }
      try { localStorage.setItem(GIVEN_KEY, value.toLowerCase()); } catch { /* ignore */ }
      setState("done");
      setTimeout(() => setOpen(false), 1400);
    } catch (e2) {
      // No answer at all (offline, server down): the details were filled in.
      if (e2 instanceof TypeError) { letInUnsaved(); return; }
      setErr(e2 instanceof Error ? e2.message : String(e2));
      setState("idle");
    }
  }

  /** The form was filled in correctly but could not be saved: don't lock the
   *  demo over it. This tab goes on; the next visit asks again. */
  function letInUnsaved() {
    try { sessionStorage.setItem(UNSAVED_KEY, "1"); } catch { /* ignore */ }
    setState("done");
    setTimeout(() => setOpen(false), 1400);
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[1000] grid place-items-center bg-slate-900/50 px-4 backdrop-blur-[2px]">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="portal-visitor-title"
        className="relative w-full max-w-[420px] rounded-2xl bg-white p-6 font-sans shadow-[0_30px_80px_rgba(2,12,40,.35)] sm:p-7">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#0A55EB]/10 text-[#0A55EB]">
          <Mail className="h-6 w-6" />
        </span>
        {state === "done" ? (
          <p role="status" className="mt-5 inline-flex items-center gap-2 text-[16px] font-semibold text-green-700">
            <Check className="h-5 w-5" /> Thank you. Enjoy the portal.
          </p>
        ) : (
          <>
            <h2 id="portal-visitor-title" className="mt-4 text-[20px] font-bold tracking-[-.01em] text-slate-900">
              Welcome to the {LABEL[portal]} portal
            </h2>
            <p className="mt-1.5 text-[14.5px] leading-[1.55] text-slate-600">
              Tell us who you are so we know who is visiting. We only use it to follow up about Skolar Bot.
            </p>
            {/* noValidate: the checks and their messages are this form's own
                (below each field), not the browser's "Please fill in this field". */}
            <form onSubmit={submit} noValidate className="mt-5 space-y-3">
              {/* Each frame is the focus ring: a solid 2px brand ring round the
                  icon and the field together. The field draws none of its own,
                  inline, because the portals' stylesheets put an outline back on
                  any focused input marked outline-none, and that drew a second
                  ring inside this one. */}
              <div>
                <label className={`flex items-center gap-2 rounded-xl border px-3 focus-within:ring-2 ${nameErr ? "border-red-400 focus-within:ring-red-200" : "border-slate-200 focus-within:border-[#0A55EB] focus-within:ring-[#0A55EB]"}`}>
                  <UserRound className="h-4 w-4 shrink-0 text-slate-400" />
                  <input ref={inputRef} type="text" required value={name}
                    onChange={(e) => { setName(e.target.value); if (nameErr && e.target.value.trim()) setNameErr(""); }}
                    placeholder="Your name" aria-label="Your name" autoComplete="name" maxLength={120}
                    aria-invalid={!!nameErr} aria-describedby={nameErr ? "visitor-name-err" : undefined}
                    style={{ outline: "none", boxShadow: "none" }}
                    className="min-w-0 flex-1 border-0 bg-transparent py-3 text-[15px] text-slate-900 placeholder:text-slate-400" />
                </label>
                {nameErr && <p id="visitor-name-err" className="mt-1 text-[13px] font-semibold text-red-600">{nameErr}</p>}
              </div>
              <div>
                <label className={`flex items-center gap-2 rounded-xl border px-3 focus-within:ring-2 ${contactErr ? "border-red-400 focus-within:ring-red-200" : "border-slate-200 focus-within:border-[#0A55EB] focus-within:ring-[#0A55EB]"}`}>
                  <AtSign className="h-4 w-4 shrink-0 text-slate-400" />
                  <input type="text" required value={contact}
                    onChange={(e) => { setContact(e.target.value); if (contactErr) setContactErr(contactProblem(e.target.value)); }}
                    onBlur={() => { if (contact.trim()) setContactErr(contactProblem(contact)); }}
                    placeholder="Email or phone number" aria-label="Your email or phone number" autoComplete="email" maxLength={254}
                    aria-invalid={!!contactErr} aria-describedby={contactErr ? "visitor-contact-err" : undefined}
                    style={{ outline: "none", boxShadow: "none" }}
                    className="min-w-0 flex-1 border-0 bg-transparent py-3 text-[15px] text-slate-900 placeholder:text-slate-400" />
                </label>
                {contactErr && <p id="visitor-contact-err" className="mt-1 text-[13px] font-semibold text-red-600">{contactErr}</p>}
              </div>
              <fieldset>
                <legend className="mb-2 text-[13.5px] font-semibold text-slate-700">I am a</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {ROLES.map((r) => (
                    <label key={r.key}
                      className={`cursor-pointer rounded-xl border px-2 py-2 text-center text-[14px] font-semibold transition ${role === r.key ? "border-[#0A55EB] bg-[#0A55EB]/10 text-[#0A55EB]" : "border-slate-200 text-slate-600 hover:border-slate-300"}`}>
                      <input type="radio" name="visitor-role" value={r.key} checked={role === r.key}
                        onChange={() => setRole(r.key)} className="sr-only" />
                      {r.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              {/* Hidden from people; a bot fills it in and is quietly ignored. */}
              <input type="text" tabIndex={-1} autoComplete="off" aria-hidden value={website} onChange={(e) => setWebsite(e.target.value)}
                className="absolute -left-[9999px] h-0 w-0 opacity-0" name="website" />
              {err && <p role="alert" className="text-[13.5px] font-semibold text-red-600">{err}</p>}
              <button type="submit" disabled={state === "busy"}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0A55EB] py-3 text-[15px] font-semibold text-white transition hover:bg-[#0846C4] disabled:opacity-60">
                {state === "busy" && <Loader2 className="h-4 w-4 animate-spin" />} Continue <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
