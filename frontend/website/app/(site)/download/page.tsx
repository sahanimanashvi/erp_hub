"use client";

import {
  Apple, ArrowRight, Check, Download, GraduationCap, Home, Info, Laptop,
  ShieldCheck, Smartphone, Users, Wallet,
} from "lucide-react";
import Link from "next/link";
import { Container, Eyebrow, Reveal } from "@/components/ui/primitives";
import { mobileApp, site } from "@/lib/site";

/**
 * Get-the-app page.
 *
 * Deliberately honest about state: the Play Store and App Store buttons only
 * render when their URLs are configured, so nothing on this page links to a
 * listing that does not exist yet. Until then the APK is the route in, and the
 * sideload steps are spelled out because Android will block the install
 * otherwise and most people read that as "the app is broken".
 */

const roles = [
  { icon: Home, title: "Principal", copy: "Approvals, attendance, fees and at-risk students — the day's decisions in one place." },
  { icon: Users, title: "Teacher", copy: "Your classes, attendance marking, homework and marks." },
  { icon: GraduationCap, title: "Student", copy: "Timetable, assignments, results, fees and the AI tutor." },
  { icon: Wallet, title: "Parent", copy: "Your children's attendance and results, fee payment and messages." },
];

const steps = [
  "Tap the download button — the file saves to your Downloads folder.",
  "Open it. Android will ask whether to allow installs from your browser.",
  "Turn on “Allow from this source”, then go back and tap Install.",
  "Open Skolar Bot and sign in with your school email or your ID number.",
];

export default function DownloadPage() {
  const hasPlay = Boolean(mobileApp.playUrl);
  const hasAppStore = Boolean(mobileApp.appStoreUrl);
  const hasMac = Boolean(mobileApp.macUrl);

  return (
    <main className="pb-28 pt-10 sm:pt-14">
      <Container>
        {/* ── hero ── */}
        <Reveal className="text-center">
          <Eyebrow>Get the app</Eyebrow>
        </Reveal>

        <div className="mt-8 grid items-center gap-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
          <Reveal>
            <h1 className="text-balance text-4xl font-bold leading-[1.08] tracking-tight text-ink-900 sm:text-5xl xl:text-6xl">
              One app for your <span className="text-gradient">whole school</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-600">
              Principals, teachers, students and parents all install the same app
              and sign in with the same screen. What you see is decided by your
              role at your school — there is nothing to choose between.
            </p>

            <div className="mt-8 flex flex-wrap gap-3">
              {hasPlay ? (
                <a
                  href={mobileApp.playUrl}
                  className="inline-flex h-14 items-center gap-3 rounded-2xl bg-ink-900 px-6 text-white transition hover:brightness-125"
                >
                  <Smartphone className="h-6 w-6" />
                  <span className="text-left leading-tight">
                    <span className="block text-[11px] uppercase tracking-wider opacity-70">Get it on</span>
                    <span className="block text-base font-semibold">Google Play</span>
                  </span>
                </a>
              ) : null}

              <a
                href={mobileApp.apkUrl}
                download
                className="inline-flex h-14 items-center gap-3 rounded-2xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-white shadow-[0_16px_36px_-14px_rgba(248,80,0,.7)] transition hover:brightness-95"
              >
                <Download className="h-6 w-6" />
                <span className="text-left leading-tight">
                  <span className="block text-[11px] uppercase tracking-wider opacity-80">Android APK</span>
                  <span className="block text-base font-semibold">Download v{mobileApp.version}</span>
                </span>
              </a>
              {/* Mac. Shown only once the .dmg is on the server (macUrl set),
                  so it is never a download that 404s. */}
              {hasMac ? (
                <a
                  href={mobileApp.macUrl}
                  download
                  className="inline-flex h-14 items-center gap-3 rounded-2xl bg-ink-900 px-6 text-white transition hover:brightness-125"
                >
                  <Laptop className="h-6 w-6" />
                  <span className="text-left leading-tight">
                    <span className="block text-[11px] uppercase tracking-wider opacity-70">Mac app</span>
                    <span className="block text-base font-semibold">Download for Mac</span>
                  </span>
                </a>
              ) : null}
              {/* iPhone. An iOS app cannot be handed over as a file the way an
                  APK can — Apple only installs from the App Store or TestFlight
                  — so this is a real link when there is a listing, and points at
                  the iPhone section below when there is not. Never a dead
                  button that downloads nothing. */}
              {hasAppStore ? (
                <a
                  href={mobileApp.appStoreUrl}
                  className="inline-flex h-14 items-center gap-3 rounded-2xl bg-ink-900 px-6 text-white transition hover:brightness-125"
                >
                  <Apple className="h-6 w-6" />
                  <span className="text-left leading-tight">
                    <span className="block text-[11px] uppercase tracking-wider opacity-70">Download on the</span>
                    <span className="block text-base font-semibold">App Store</span>
                  </span>
                </a>
              ) : (
                <a
                  href="#iphone"
                  className="inline-flex h-14 items-center gap-3 rounded-2xl bg-white px-6 text-ink-900 ring-1 ring-slate-200 transition hover:bg-slate-50"
                >
                  <Apple className="h-6 w-6" />
                  <span className="text-left leading-tight">
                    <span className="block text-[11px] uppercase tracking-wider text-slate-500">iPhone &amp; iPad</span>
                    <span className="block text-base font-semibold">Use it in Safari</span>
                  </span>
                </a>
              )}
            </div>

            <p className="mt-4 flex items-center gap-2 text-sm text-slate-500">
              <ShieldCheck className="h-4 w-4 shrink-0 text-brand-600" />
              {mobileApp.minAndroid} · {mobileApp.packageId}
            </p>
            {hasMac ? (
              <p className="mt-2 flex items-start gap-2 text-sm text-slate-500">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
                Mac: open the .dmg and drag Skolar Bot to Applications. The first
                time, right-click the app and choose Open (or System Settings &gt;
                Privacy &amp; Security &gt; Open Anyway): it is not yet signed
                with an Apple developer certificate.
              </p>
            ) : null}
          </Reveal>

          {/* ── the app itself ───────────────────────────────────────────
              Photographs of the running app, not drawings of one. What stood
              here was hand-built markup showing 94% attendance, three
              approvals, ₹1.2L outstanding and two students at risk — figures
              invented to look plausible on a page whose whole job is to say
              what you get when you install it.

              Three phones rather than one, because that is the claim the
              headline makes: the same app, and what you see is decided by your
              role. A principal's school-wide tiles, a teacher's periods and
              homework, a student's own attendance and what they owe — side by
              side, you can see the roles differ without reading a word.

              Re-take them with mobile/skolar_app built for web, signed in at
              390x844 — the whole screen, because clipping it short made the
              frames as wide as they were tall and the three read as tablets. */}
          <Reveal delay={0.08}>
            <div className="relative mx-auto flex w-full max-w-[300px] items-center justify-center sm:max-w-[460px]">
              {/* The side phones are decoration for the middle one: they sit
                  behind it, tipped away from it, and are dropped entirely on a
                  narrow screen, where three phones would each be too small to
                  read and the row would push the download buttons off the
                  fold. */}
              <AppPhone
                src="/app-teacher-home.webp"
                alt="The app signed in as a teacher at Green Valley School: 3 unread notifications, 64 periods this week and 70 pieces of homework set."
                className="hidden w-[34%] -rotate-6 sm:block"
                tucked="right"
              />
              <AppPhone
                src="/app-principal-home.webp"
                alt="The app signed in as the principal of Green Valley School: 391 students, 76 teachers, 20 classes, 103 staff, a 68% exam average and ₹39.84L collected in fees."
                className="z-10 w-[64%] sm:w-[42%]"
              />
              <AppPhone
                src="/app-student-home.webp"
                alt="The app signed in as a student at Green Valley School: 7 unread notifications, 96% attendance this year and 7 pieces of homework to hand in."
                className="hidden w-[34%] rotate-6 sm:block"
                tucked="left"
              />
            </div>
          </Reveal>
        </div>

        {/* ── who it's for ── */}
        <div className="mt-20 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {roles.map((r, i) => (
            <Reveal key={r.title} delay={0.04 * i}>
              <div className="h-full rounded-2xl border border-slate-100 bg-white p-5 shadow-soft">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-brand-600">
                  <r.icon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-base font-bold text-ink-900">{r.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{r.copy}</p>
              </div>
            </Reveal>
          ))}
        </div>

        {/* ── install steps ── */}
        <div className="mt-20 grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,.9fr)]">
          <Reveal>
            <h2 className="text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
              Installing the APK
            </h2>
            <p className="mt-3 text-slate-600">
              Android blocks apps that do not come from the Play Store until you
              allow it once. This is normal and takes about ten seconds.
            </p>
            <ol className="mt-6 space-y-4">
              {steps.map((s, i) => (
                <li key={s} className="flex gap-4">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-50 text-sm font-bold text-brand-700">
                    {i + 1}
                  </span>
                  <span className="pt-0.5 text-slate-700">{s}</span>
                </li>
              ))}
            </ol>
          </Reveal>

          <Reveal delay={0.08}>
            <div className="rounded-2xl border border-brand-100 bg-brand-50/50 p-6">
              <div className="flex items-start gap-3">
                <Info className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
                <div>
                  <h3 className="text-base font-bold text-ink-900">Signing in</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                    Use the email your school registered, or your school code
                    with your admission / employee number. Your school code is
                    the name in your portal address — for
                    <code className="mx-1 rounded bg-white px-1.5 py-0.5 text-[13px] text-brand-700">
                      green-valley.skolarbot.com
                    </code>
                    it is <strong>green-valley</strong>.
                  </p>
                </div>
              </div>

              <ul className="mt-5 space-y-2.5 border-t border-brand-100 pt-5">
                {[
                  "Your login is created by your school",
                  "One account works across every school you belong to",
                  "Everything you can see on the web, you can see here",
                ].map((t) => (
                  <li key={t} className="flex gap-2.5 text-sm text-slate-700">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
                    {t}
                  </li>
                ))}
              </ul>

              <p className="mt-5 text-sm text-slate-500">
                Trouble installing? Call{" "}
                <a href={`tel:${site.phone.replace(/\s/g, "")}`} className="font-semibold text-brand-700">
                  {site.phone}
                </a>
                .
              </p>
            </div>
          </Reveal>
        </div>

        {/* ── iPhone ── */}
        <Reveal>
          {/* scroll-mt clears the sticky header when the hero button jumps here */}
          <div
            id="iphone"
            className="mt-16 flex scroll-mt-28 flex-wrap items-center justify-between gap-5 rounded-2xl border border-slate-200 bg-white p-6"
          >
            <div className="flex items-start gap-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-slate-100 text-ink-900">
                <Apple className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-base font-bold text-ink-900">On iPhone</h3>
                <p className="mt-1 max-w-xl text-sm leading-relaxed text-slate-600">
                  {hasAppStore
                    ? "Download Skolar Bot from the App Store."
                    : "The iPhone build is in progress and not on the App Store yet. Until it lands, everything works in Safari — sign in at your school's portal and add it to your Home Screen."}
                </p>
              </div>
            </div>
            {hasAppStore ? (
              <a
                href={mobileApp.appStoreUrl}
                className="inline-flex h-12 items-center gap-2 rounded-xl bg-ink-900 px-5 text-sm font-semibold text-white transition hover:brightness-125"
              >
                App Store <ArrowRight className="h-4 w-4" />
              </a>
            ) : (
              <Link
                href="/demo"
                className="inline-flex h-12 items-center gap-2 rounded-xl bg-white px-5 text-sm font-semibold text-ink-900 ring-1 ring-slate-200 transition hover:bg-slate-50"
              >
                Open in browser <ArrowRight className="h-4 w-4" />
              </Link>
            )}
          </div>
        </Reveal>
      </Container>
    </main>
  );
}

/**
 * One phone, holding a screenshot of the app.
 *
 * `tucked` slides a side phone under the middle one and drops it behind: the
 * three read as a set that way rather than as three separate pictures. The
 * white strip is the notch's: a browser capture has no OS status bar, so
 * without it the drawn notch lay across the app's own title bar and
 * "Dashboard" read as half a word.
 */
function AppPhone({
  src, alt, className = "", tucked,
}: {
  src: string;
  alt: string;
  className?: string;
  tucked?: "left" | "right";
}) {
  const tuck = tucked === "right" ? "-mr-[7%] translate-y-5" : tucked === "left" ? "-ml-[7%] translate-y-5" : "";
  return (
    <div className={`${className} ${tuck} shrink-0`}>
      <div className="relative rounded-[1.9rem] border-[5px] border-ink-900 bg-ink-900 shadow-[0_26px_60px_-28px_rgba(0,6,43,.55)]">
        <div className="absolute left-1/2 top-0 z-10 h-3 w-14 -translate-x-1/2 rounded-b-xl bg-ink-900" />
        <div className="overflow-hidden rounded-[1.6rem] bg-white">
          <div className="h-3 bg-white" />
          {/* width/height are the capture's own, so the browser keeps the space
              before the file arrives and the hero does not jump as it loads. */}
          <img src={src} width={780} height={1688} decoding="async" alt={alt} className="block h-auto w-full"
              loading="lazy" />
        </div>
      </div>
    </div>
  );
}
