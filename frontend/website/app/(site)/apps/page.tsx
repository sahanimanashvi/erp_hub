"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { Loader2 } from "lucide-react";
import { SiteNav } from "@/components/site/SiteNav";
import { SiteFooter } from "@/components/site/SiteFooter";
import { AppsHero } from "@/components/site/AppsHero";
import { useHashScroll } from "@/lib/useHashScroll";
import { attribution, track } from "@/lib/track";
import { mobileApp } from "@/lib/site";

/**
 * /apps — one card per product, with the Android APK where one exists.
 *
 * Honest about state, per product. Today ONE binary ships: the universal
 * Skolar Bot app (every role, every ABI) — that is the ERP card, and it links
 * the real file with its real version, size, date and SHA-256. The other four
 * products do not have an Android build yet, and their cards say so instead of
 * linking a file that 404s; the moment a build exists, its URL goes in APK_URLS
 * (or the matching NEXT_PUBLIC_APK_* env) and the card flips to a download.
 *
 * Play Store / App Store tiles are "Coming soon" until the listings exist —
 * the same rule /download has always followed: never a button that goes nowhere.
 */
// The QR must encode a URL a PHONE can open, so a localhost dev value is no
// use — only an https origin from the env is trusted, else the public site.
const envSite = process.env.NEXT_PUBLIC_WEBSITE_URL ?? "";
const SITE_URL = envSite.startsWith("https://") ? envSite.replace(/\/$/, "") : "https://skolarbot.com";

// Per-product APK locations. Empty string = no Android build yet.
const APK_URLS = {
  erp: mobileApp.apkUrl,
  "ai-tutor": process.env.NEXT_PUBLIC_APK_AI_TUTOR ?? "",
  live: process.env.NEXT_PUBLIC_APK_LIVE ?? "",
  kids: process.env.NEXT_PUBLIC_APK_KIDS ?? "",
  "ai-lab": process.env.NEXT_PUBLIC_APK_AI_LAB ?? "",
};

type App = {
  key: keyof typeof APK_URLS;
  name: string; abbr: string; tagline: string;
  colour: string; grad: string; glow: string; tint: string;
  audience: string[];
  meta?: { version: string; size: string; updated: string; requires: string; sha256: string };
};

const APPS: App[] = [
  {
    key: "erp", name: "ERP", abbr: "ERP", tagline: "School management for admins, staff, students & parents",
    colour: "#1D6FE8", grad: "linear-gradient(135deg,#1D6FE8,#5B9BFF)", glow: "rgba(29,111,232,.35)", tint: "#EAF1FD",
    audience: ["Principal", "Teachers", "Students", "Parents"],
    meta: {
      version: mobileApp.version, size: mobileApp.sizeLabel, updated: mobileApp.updated,
      requires: mobileApp.minAndroid, sha256: mobileApp.sha256,
    },
  },
  {
    key: "ai-tutor", name: "AI Tutor", abbr: "Ai", tagline: "Personal AI tutor, 24/7, grounded in your syllabus",
    colour: "#7C3AED", grad: "linear-gradient(135deg,#7C3AED,#A78BFA)", glow: "rgba(124,58,237,.35)", tint: "#F3EEFD",
    audience: ["Students", "Parents", "Teachers"],
  },
  {
    key: "live", name: "Live Learning Workspace", abbr: "LIVE", tagline: "Live classes, digital board and engagement tools",
    colour: "#16A34A", grad: "linear-gradient(135deg,#16A34A,#4ADE80)", glow: "rgba(22,163,74,.35)", tint: "#E9F8EF",
    audience: ["Teachers", "Students"],
  },
  {
    key: "kids", name: "Kids Learning", abbr: "KIDS", tagline: "Playful early-years learning for ages 3–8",
    colour: "#C6480F", grad: "linear-gradient(135deg,#F26A21,#FBBF24)", glow: "rgba(242,106,33,.35)", tint: "#FFF1E8",
    audience: ["Kids", "Parents"],
  },
  {
    key: "ai-lab", name: "AI Lab", abbr: "LAB", tagline: "Interactive, personalised AI learning for every child",
    colour: "#0891B2", grad: "linear-gradient(135deg,#0891B2,#22D3EE)", glow: "rgba(8,145,178,.35)", tint: "#E0F7FA",
    audience: ["Students", "Teachers"],
  },
];

const STATUS = [
  { label: "Android · APK available now", dot: "#16A34A", pulse: true },
  { label: "Google Play · in review", dot: "#FBBF24", pulse: false },
  { label: "App Store · in review", dot: "#FBBF24", pulse: false },
];

const INSTALL_STEPS = [
  ["Tap Download", "Your phone may warn about files from outside the Play Store — this is normal."],
  ["Allow “Install unknown apps”", "Tap Settings on the prompt and switch it on for your browser, once."],
  ["Open and sign in", "Use the login your school shared. Demo accounts work too."],
];

const shine = (
  <span
    aria-hidden
    className="absolute left-0 top-0 h-full w-[40%] [animation:sbShine_3.2s_ease-in-out_infinite]"
    style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,.45),transparent)" }}
  />
);

function StoreTile({ name }: { name: string }) {
  return (
    <div className="flex items-center gap-[10px] rounded-[14px] border border-dashed border-site-navy/15 bg-site-tint px-3 py-[10px] opacity-80">
      <span className="h-7 w-7 shrink-0 rounded-[8px] bg-site-navy/10" />
      <span className="leading-tight">
        <span className="block text-[12px] font-bold uppercase tracking-[.08em] text-site-navy/80">{name}</span>
        <span className="block text-[13px] font-semibold text-site-navy/70">Coming soon</span>
      </span>
    </div>
  );
}

function AppCard({ app, index }: { app: App; index: number }) {
  const apk = APK_URLS[app.key];
  const absolute = apk.startsWith("http") ? apk : `${SITE_URL}${apk}`;
  return (
    <article
      data-reveal
      data-reveal-index={index}
      className="group relative flex w-full max-w-[560px] flex-[1_1_380px] flex-col gap-[18px] overflow-hidden rounded-[30px] border border-site-navy/[.07] bg-white p-7 shadow-site-card transition-transform duration-300 hover:-translate-y-2"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -right-10 -top-10 h-[180px] w-[180px] rounded-full opacity-20 blur-[30px]"
        style={{ background: app.grad }}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[30px] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{ boxShadow: `0 34px 70px ${app.glow}` }}
      />

      <header className="relative flex items-center gap-4">
        <span
          className="grid h-[60px] w-[60px] shrink-0 place-items-center rounded-[20px] text-[14px] font-extrabold text-white"
          style={{ background: app.grad, boxShadow: `0 12px 28px ${app.glow}` }}
        >
          {app.abbr}
        </span>
        <div className="min-w-0">
          <p className="text-[13px] font-bold text-site-navy/70">Skolar Bot</p>
          <h2 className="text-[24px] font-extrabold leading-[1.1] tracking-[-.03em]" style={{ color: app.colour }}>
            {app.name}
          </h2>
          <p className="mt-1 text-[15px] font-medium leading-[1.4] text-site-navy/80">{app.tagline}</p>
        </div>
      </header>

      <ul className="relative flex flex-wrap gap-2">
        {app.audience.map((w) => (
          <li
            key={w}
            className="rounded-full px-3 py-[6px] text-[13px] font-bold"
            style={{ background: app.tint, color: app.colour }}
          >
            {w}
          </li>
        ))}
      </ul>

      {/* QR + facts. A real QR only for a real file — scanning a placeholder
          would open a 404 on the phone, which is worse than no QR. */}
      <div className="relative flex items-center gap-4 rounded-[18px] bg-site-tint p-4">
        {apk ? (
          <span className="grid h-[104px] w-[104px] shrink-0 place-items-center rounded-[12px] bg-white p-[6px] shadow-[0_6px_16px_rgba(11,27,58,.08)]">
            <QRCodeSVG value={absolute} size={92} level="M" bgColor="#ffffff" fgColor="#0B1B3A" />
          </span>
        ) : (
          <span className="grid h-[104px] w-[104px] shrink-0 place-items-center rounded-[12px] border border-dashed border-site-navy/20 bg-white text-center text-[12px] font-bold leading-[1.3] text-site-navy/70">
            QR
            <br />
            when the
            <br />
            build ships
          </span>
        )}
        <dl className="flex flex-col gap-1 text-[14px] leading-[1.45] text-site-navy/85">
          {app.meta ? (
            <>
              <div><dt className="inline font-extrabold text-site-navy">Version</dt> {app.meta.version} · <dt className="inline font-extrabold text-site-navy">Size</dt> {app.meta.size}</div>
              <div><dt className="inline font-extrabold text-site-navy">Requires</dt> {app.meta.requires}</div>
              <div><dt className="inline font-extrabold text-site-navy">Updated</dt> {app.meta.updated}</div>
            </>
          ) : (
            <>
              <div><dt className="inline font-extrabold text-site-navy">Android</dt> build in progress</div>
              <div><dt className="inline font-extrabold text-site-navy">Meanwhile</dt> use it in the browser via the live demo</div>
            </>
          )}
        </dl>
      </div>

      {apk ? (
        <a
          href={apk}
          download
          onClick={() => track("apk_download_clicked", { app: app.key, version: app.meta?.version ?? "" })}
          className="relative flex items-center justify-center gap-[10px] overflow-hidden rounded-full bg-site-cta px-6 py-[15px] text-[16px] font-extrabold text-white shadow-[0_12px_28px_rgba(242,106,33,.4)] transition-transform hover:-translate-y-[2px]"
        >
          <span className="text-[18px]">⤓</span>
          Download for Android (APK)
          {shine}
        </a>
      ) : (
        <Link
          href="/demo"
          className="flex items-center justify-center gap-[10px] rounded-full border border-site-navy/15 bg-white px-6 py-[15px] text-[16px] font-bold text-site-navy transition-colors hover:bg-site-tint"
        >
          Android build in progress — open in browser →
        </Link>
      )}

      {app.meta && (
        <p className="relative -mt-2 break-all text-[12px] font-medium leading-[1.5] text-site-navy/70">
          <span className="font-extrabold text-site-navy">SHA-256</span> {app.meta.sha256}
        </p>
      )}

      <div className="relative grid grid-cols-2 gap-2">
        <StoreTile name="Google Play" />
        <StoreTile name="App Store" />
      </div>
    </article>
  );
}

function NotifyForm() {
  const [status, setStatus] = useState<"idle" | "submitting" | "sent" | "error">("idle");

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatus("submitting");
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    try {
      // Rides the existing leads path so the request lands in the same inbox
      // as demo requests — there is no separate mailing-list store to write to.
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Store-launch notification request",
          email,
          school: "(not given — /apps notify form)",
          message: "Please notify me when the Google Play / App Store versions of the Skolar Bot apps go live.",
          source_path: window.location.pathname,
          ...attribution(),
        }),
      });
      if (!res.ok) throw new Error(String(res.status));
      track("app_notify_submitted", {});
      setStatus("sent");
    } catch {
      setStatus("error");
    }
  }

  if (status === "sent") {
    return <p className="text-[16px] font-bold text-site-green-light">✓ We&apos;ll email you when the store versions go live.</p>;
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap gap-[10px]">
      <input
        type="email"
        name="email"
        required
        placeholder="you@school.edu"
        aria-label="Email address"
        className="min-w-[240px] flex-1 rounded-full border border-white/20 bg-white/[.08] px-5 py-3 text-[16px] font-medium text-white outline-none placeholder:text-white/70 focus:border-white/50"
      />
      <button
        type="submit"
        disabled={status === "submitting"}
        className="relative inline-flex items-center gap-2 overflow-hidden rounded-full bg-site-cta px-6 py-3 text-[16px] font-bold text-white shadow-[0_10px_24px_rgba(242,106,33,.35)] disabled:opacity-60"
      >
        {status === "submitting" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Notify me
        {shine}
      </button>
      {status === "error" && (
        <p className="basis-full text-[14px] font-semibold text-[#FCA5A5]">Could not send — please try again.</p>
      )}
    </form>
  );
}

export default function AppsPage() {
  useHashScroll();

  return (
    // Poppins, as the homepage this page's nav belongs to. The two are one
    // journey — the nav's "Get the App" leads straight here — and they were
    // set in two different faces.
    <div className="font-[family-name:var(--font-poppins)]">
      <SiteNav />
      <AppsHero />
      <div id="download" className="relative overflow-hidden bg-site-tint px-6 pb-[90px] pt-[70px] lg:px-10 xl:px-14">
        <span aria-hidden className="pointer-events-none absolute -left-[10%] -top-[10%] h-[50vw] w-[50vw] rounded-full blur-[30px]" style={{ background: "radial-gradient(circle,rgba(29,111,232,.18),transparent 62%)", animation: "sbBlob 16s ease-in-out infinite" }} />
        <span aria-hidden className="pointer-events-none absolute -right-[10%] top-[30%] h-[44vw] w-[44vw] rounded-full blur-[30px]" style={{ background: "radial-gradient(circle,rgba(242,106,33,.16),transparent 62%)", animation: "sbBlob 19s ease-in-out infinite reverse" }} />

        <div className="relative mx-auto max-w-site">
          <header className="mx-auto max-w-[1280px] text-center" style={{ animation: "sbTypeIn .8s ease both" }}>
            <span className="inline-flex items-center gap-2 rounded-full border border-site-green/25 bg-site-green-tint px-4 py-2 text-[13px] font-bold uppercase tracking-[.12em] text-[#0E7A4A]">
              <span className="h-2 w-2 rounded-full bg-site-green [animation:sbPulse_1.6s_ease-in-out_infinite]" />
              Android early access · Stores coming soon
            </span>
            {/* One line from lg up: the size is capped so the whole sentence
                fits the 1280 container at any wider viewport. Below lg it
                wraps normally rather than shrinking to fit a phone. */}
            <h2 className="mt-6 text-[clamp(34px,4vw,58px)] font-extrabold leading-[1.06] tracking-[-.045em] text-site-navy lg:whitespace-nowrap">
              Five apps. Download today on Android.
            </h2>
            <p className="mx-auto mt-5 max-w-[760px] text-[18px] leading-[1.6] text-site-navy/85 xl:text-[19px]">
              Every Skolar Bot product has its own app for Android and iOS. While Google Play and
              App Store approvals are in progress, download the Android APK directly below — same
              app, same login, updated automatically once the store versions go live.
            </p>
            <ul className="mt-6 flex flex-wrap justify-center gap-[10px]">
              {STATUS.map((s) => (
                <li
                  key={s.label}
                  className="inline-flex items-center gap-2 rounded-full border border-site-navy/10 bg-white px-4 py-2 text-[14px] font-bold text-site-navy"
                >
                  <span
                    className={`h-2 w-2 rounded-full ${s.pulse ? "[animation:sbPulse_1.6s_ease-in-out_infinite]" : ""}`}
                    style={{ background: s.dot }}
                  />
                  {s.label}
                </li>
              ))}
            </ul>
          </header>

          <div className="mt-14 flex flex-wrap justify-center gap-[22px]">
            {APPS.map((a, i) => (
              <AppCard key={a.key} app={a} index={i % 3} />
            ))}

            {/* How to install — dark, so it reads as instructions, not a sixth app. */}
            <section
              data-reveal
              className="relative w-full max-w-[560px] flex-[1_1_380px] overflow-hidden rounded-[30px] bg-site-dark p-7 text-white shadow-[0_30px_70px_rgba(5,14,34,.35)]"
            >
              <span aria-hidden className="pointer-events-none absolute -right-20 -top-20 h-[260px] w-[260px] rounded-full" style={{ background: "radial-gradient(circle,rgba(124,58,237,.45),transparent 65%)" }} />
              <div className="relative">
                <p className="text-[13px] font-extrabold uppercase tracking-[.16em] text-site-orange-light">How to install an APK</p>
                <h3 className="mt-2 text-[26px] font-extrabold leading-[1.1] tracking-[-.03em]">Three taps. Under a minute.</h3>
                <ol className="mt-5 flex flex-col gap-4">
                  {INSTALL_STEPS.map(([t, d], i) => (
                    <li key={t} className="flex gap-3">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-[14px] font-extrabold">{i + 1}</span>
                      <span>
                        <span className="block text-[16px] font-bold">{t}</span>
                        <span className="block text-[14.5px] leading-[1.5] text-white/85">{d}</span>
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="mt-5 rounded-[14px] bg-white/[.06] px-4 py-3 text-[14px] leading-[1.5] text-white/90">
                  🔒 The APK is signed by Xenocipher Pvt. Ltd. — check the SHA-256 shown under the
                  download. Store versions will replace it automatically.
                </p>
                <div className="mt-5">
                  <p className="mb-3 text-[15px] font-bold">Get notified when the stores go live</p>
                  <NotifyForm />
                </div>
              </div>
            </section>
          </div>

          <p data-reveal className="mx-auto mt-12 max-w-[760px] text-center text-[16px] leading-[1.6] text-site-navy/85">
            Using an iPhone? iOS apps are in App Store review. Meanwhile, every portal works in
            Safari —{" "}
            <Link href="/demo" className="font-extrabold text-site-blue hover:underline">
              open the web app →
            </Link>
          </p>
        </div>
      </div>
      <SiteFooter />
    </div>
  );
}
