"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Cloud, ShieldCheck, Smartphone, Users, Zap } from "lucide-react";
import { track } from "@/lib/track";
import { mobileApp } from "@/lib/site";

/**
 * The /apps hero: three phones on the left, copy on the right.
 *
 * The phones are photographs of the running app (the same three /download
 * uses), not drawings of one — a teacher's, a principal's and a student's home
 * screen, because the claim is one app whose screens follow the role.
 *
 * Motion: the side phones slide in from their own side and the middle one
 * rises, when the stage comes on screen. They slide back out when the stage
 * leaves the screen, when the cursor leaves the window, and before a click
 * takes the visitor to another page of the site — then come back when the
 * visitor does. Reduced motion shows them in place with none of this.
 */

const FEATURES = [
  { icon: Zap, title: "Complete School Management", copy: "Attendance, academics, fees and more.", tone: "bg-site-blue-tint", well: "bg-site-blue", text: "text-site-blue" },
  { icon: Users, title: "For Everyone", copy: "Principal, teachers, students and parents.", tone: "bg-site-orange-tint", well: "bg-site-orange", text: "text-site-orange-dark" },
  { icon: Smartphone, title: "Real-Time Access", copy: "Manage every activity on the go.", tone: "bg-site-purple-tint", well: "bg-site-purple", text: "text-site-purple" },
  { icon: ShieldCheck, title: "Secure and Reliable", copy: "Your data, always protected.", tone: "bg-site-green-tint", well: "bg-site-green", text: "text-[#0E7A4A]" },
];

const STRIP = [
  { icon: Users, title: "Multi-role Access", copy: "Principal, teachers, students & parents", well: "bg-site-blue-tint text-site-blue" },
  { icon: Cloud, title: "Real-Time Updates", copy: "Stay informed always", well: "bg-site-green-tint text-site-green" },
  { icon: Smartphone, title: "Beautiful & Easy to Use", copy: "Clean, modern and intuitive", well: "bg-site-purple-tint text-site-purple" },
  { icon: ShieldCheck, title: "Secure & Reliable", copy: "Your data is safe with us", well: "bg-site-orange-tint text-site-orange" },
];

type Side = "left" | "center" | "right";
export type Pose = { rest: string; away: string; delay: number; box: string };

// Where each phone rests, and where it waits off stage. The side phones leave
// by their own side, far enough (vw) to clear the viewport from any width.
const POSE: Record<Side, Pose> = {
  left: { rest: "translate3d(0,0,0) rotate(-8deg)", away: "translate3d(-75vw,6%,0) rotate(-22deg)", delay: 120, box: "left-[2%] top-[9%] z-10 w-[37%]" },
  center: { rest: "translate3d(0,0,0)", away: "translate3d(0,70%,0)", delay: 0, box: "left-1/2 top-0 z-20 w-[42%] -translate-x-1/2" },
  right: { rest: "translate3d(0,0,0) rotate(8deg)", away: "translate3d(75vw,6%,0) rotate(22deg)", delay: 220, box: "right-[2%] top-[9%] z-10 w-[37%]" },
};

/** A phone frame around a real app screenshot, sliding between `away` and `rest`. */
export function Phone({ pose, src, alt, shown, still }: { pose: Pose; src: string; alt: string; shown: boolean; still: boolean }) {
  const style: CSSProperties = still
    ? { transform: pose.rest }
    : {
        transform: shown ? pose.rest : pose.away,
        opacity: shown ? 1 : 0,
        // In: a long ease-out, staggered. Out: quick, all together, so leaving
        // the page is not held up by the animation.
        transition: shown
          ? `transform 1s cubic-bezier(.2,.8,.2,1) ${pose.delay}ms, opacity .5s ease ${pose.delay}ms`
          : "transform .45s cubic-bezier(.5,0,.75,0), opacity .45s ease",
        willChange: "transform, opacity",
      };
  return (
    // The outer box places the phone; the inner one moves, so the centring
    // translate on the middle phone is not overwritten by the animation.
    <div className={`absolute ${pose.box}`}>
      <div
        style={style}
        className="rounded-[14%/6.5%] bg-[#0B1220] p-[3.2%] shadow-[0_40px_80px_-20px_rgba(11,27,58,.45)]"
      >
        <div className="flex aspect-[390/844] flex-col overflow-hidden rounded-[11%/5.2%] bg-white">
          <div className="relative h-[5%] shrink-0 bg-white">
            <span className="absolute left-1/2 top-[30%] h-[70%] w-[32%] -translate-x-1/2 rounded-full bg-[#0B1220]" />
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={alt} className="min-h-0 w-full flex-1 object-cover object-top" draggable={false} />
        </div>
      </div>
    </div>
  );
}

function AppleLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="h-7 w-7 fill-current">
      <path d="M16.37 12.73c-.02-2.3 1.88-3.4 1.96-3.46-1.07-1.56-2.73-1.78-3.32-1.8-1.41-.14-2.76.83-3.47.83-.72 0-1.82-.81-2.99-.79-1.54.02-2.96.9-3.75 2.27-1.6 2.78-.41 6.89 1.15 9.14.76 1.1 1.67 2.34 2.86 2.3 1.15-.05 1.58-.74 2.97-.74 1.38 0 1.77.74 2.98.72 1.23-.02 2.01-1.12 2.76-2.23.87-1.28 1.23-2.51 1.25-2.58-.03-.01-2.39-.92-2.4-3.66zM14.1 5.98c.63-.77 1.06-1.83.94-2.9-.91.04-2.02.61-2.67 1.37-.58.67-1.1 1.76-.96 2.8 1.02.08 2.06-.51 2.69-1.27z" />
    </svg>
  );
}

function PlayLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="h-7 w-7">
      <path d="M3.6 2.3c-.3.3-.4.7-.4 1.2v17c0 .5.2.9.4 1.2l.1.1 9.5-9.5v-.2L3.7 2.2z" fill="#00D7FE" />
      <path d="m16.4 15.5-3.2-3.2v-.2l3.2-3.2.1.1 3.8 2.1c1.1.6 1.1 1.6 0 2.2l-3.8 2.2z" fill="#FFCE00" />
      <path d="M16.5 15.4 13.2 12l-9.6 9.7c.4.4.9.4 1.6.1l11.3-6.4" fill="#FF3A44" />
      <path d="M16.5 8.6 5.2 2.2c-.7-.4-1.2-.3-1.6.1l9.6 9.7z" fill="#00F076" />
    </svg>
  );
}

function StoreBadge({
  logo,
  over,
  name,
  href,
  note,
  event = "apk_download_clicked",
}: {
  logo: ReactNode;
  over: string;
  name: string;
  href?: string;
  note?: string;
  /** What a click is counted as: the Android APK unless this badge is another file. */
  event?: string;
}) {
  const body = (
    <>
      {logo}
      <span className="leading-none">
        <span className="block text-[11px] font-medium tracking-[.02em] text-white/85">{over}</span>
        <span className="mt-[3px] block text-[20px] font-semibold tracking-[-.01em]">{name}</span>
      </span>
      {note && (
        <span className="absolute -right-2 -top-2 rounded-full bg-site-orange px-2 py-[2px] text-[10px] font-bold uppercase tracking-[.06em] text-white">
          {note}
        </span>
      )}
    </>
  );
  const cls = "relative inline-flex items-center gap-3 rounded-[12px] bg-black px-4 py-[10px] text-white";
  // A badge with no file behind it is a label, not a link.
  return href ? (
    <a
      href={href}
      download
      onClick={() => track(event, { app: "erp", version: mobileApp.version, from: "apps_hero" })}
      className={`${cls} shadow-[0_14px_30px_-12px_rgba(0,0,0,.55)] transition-transform hover:-translate-y-[2px]`}
    >
      {body}
    </a>
  ) : (
    <span className={`${cls} opacity-60`} aria-label={`${name}: ${note}`}>
      {body}
    </span>
  );
}

/**
 * Whether a stage of phones should be on screen: while it is in view, the
 * cursor is in the window and no link is taking the visitor elsewhere. See
 * the file comment for the full behaviour; `still` means reduced motion.
 */
export function useSlideStage() {
  const router = useRouter();
  const stage = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [cursorIn, setCursorIn] = useState(true);
  const [leaving, setLeaving] = useState(false);
  const [still, setStill] = useState(false);
  const inViewRef = useRef(false);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setStill(true);
      return;
    }

    // In and out with the stage's own visibility — both directions, so
    // scrolling back up plays the entrance again.
    const io = new IntersectionObserver(
      ([entry]) => {
        const visible = entry?.isIntersecting ?? false;
        inViewRef.current = visible;
        setInView(visible);
      },
      { threshold: 0.2 },
    );
    if (stage.current) io.observe(stage.current);

    // The cursor leaving the window: `mouseout` with no element to go to.
    const onOut = (e: MouseEvent) => {
      if (!e.relatedTarget) setCursorIn(false);
    };
    const onOver = () => setCursorIn(true);

    // Before a link takes the visitor to another page of this site, send the
    // phones out, then navigate. Only while they are on screen — from the
    // footer there is nothing to see leave. Capture phase on the document, so
    // this runs before next/link's own handler and can stand in for it.
    const onClick = (e: MouseEvent) => {
      if (!inViewRef.current || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.href || a.hasAttribute("download") || (a.target && a.target !== "_self")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      setLeaving(true);
      window.setTimeout(() => router.push(url.pathname + url.search + url.hash), 420);
    };

    document.addEventListener("mouseout", onOut);
    document.addEventListener("mouseover", onOver);
    document.addEventListener("click", onClick, true);
    return () => {
      io.disconnect();
      document.removeEventListener("mouseout", onOut);
      document.removeEventListener("mouseover", onOver);
      document.removeEventListener("click", onClick, true);
    };
  }, [router]);

  const shown = inView && cursorIn && !leaving;

  return { stage, shown, still };
}

export function AppsHero() {
  const { stage, shown, still } = useSlideStage();

  return (
    <section className="relative overflow-x-clip bg-white px-4 pb-16 pt-10 sm:px-8 lg:px-12 lg:pt-14">
      <span
        aria-hidden
        className="pointer-events-none absolute left-[-10%] top-[5%] h-[70vw] max-h-[820px] w-[70vw] max-w-[820px] rounded-full"
        style={{ background: "radial-gradient(circle,rgba(29,111,232,.12),transparent 65%)" }}
      />

      <div className="relative mx-auto grid max-w-site items-center gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-8">
        {/* Copy on the right from lg (first on a phone), above the stage, so a
            phone leaving to the right passes under it. */}
        <div className="relative z-30 lg:order-2">
          <div className="flex items-center gap-4">
            <span aria-hidden className="h-px w-12 bg-site-orange/60" />
            <span className="rounded-full border border-site-orange/30 bg-site-orange-tint px-5 py-[7px] text-[13px] font-semibold uppercase tracking-[.14em] text-site-orange-dark">
              Mobile app
            </span>
            <span aria-hidden className="h-px w-12 bg-site-orange/60" />
          </div>

          <h1 className="mt-6 text-[clamp(40px,4.6vw,64px)] font-extrabold leading-[1.02] tracking-[-.045em] text-site-navy">
            Your School,
            <br />
            In <span className="text-site-orange">Your Pocket.</span>
          </h1>
          <p className="mt-6 max-w-[520px] text-[18px] leading-[1.5] text-site-navy/80">
            Stay connected, manage your school, and access powerful tools anytime, anywhere with the{" "}
            <span className="font-bold text-site-blue">Skolar Bot</span> app.
          </p>

          <ul className="mt-6 flex max-w-[460px] flex-col gap-[10px]">
            {FEATURES.map((f) => (
              <li key={f.title} className={`flex items-center gap-4 rounded-[14px] px-4 py-[10px] ${f.tone}`}>
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-[11px] text-white ${f.well}`}>
                  <f.icon className="h-5 w-5" strokeWidth={2.2} />
                </span>
                <span>
                  <span className={`block text-[16px] font-bold ${f.text}`}>{f.title}</span>
                  <span className="block text-[14px] text-site-navy/75">{f.copy}</span>
                </span>
              </li>
            ))}
          </ul>

          <div className="mt-8 flex flex-wrap gap-4">
            <StoreBadge
              logo={<PlayLogo />}
              over="DOWNLOAD FOR"
              name="Android"
              href={mobileApp.apkUrl || undefined}
            />
            {/* The Mac app is a file like the APK, so it downloads. An iPhone
                cannot install a file (Apple allows only the App Store and
                TestFlight), so that badge stays a label until there is a
                listing to link to. */}
            {mobileApp.macUrl ? (
              <StoreBadge
                logo={<AppleLogo />}
                over="DOWNLOAD FOR"
                name="Mac"
                href={mobileApp.macUrl}
                event="mac_download_clicked"
              />
            ) : null}
            <StoreBadge logo={<AppleLogo />} over="Coming to the" name="App Store" note="Soon" />
          </div>
          <p className="mt-3 text-[13px] text-site-navy/60">
            Android APK · v{mobileApp.version} · {mobileApp.sizeLabel}.
            {mobileApp.macUrl ? " Mac: the first time, right-click the app and choose Open." : ""}
            {" "}iPhone app coming to the App Store.
          </p>
        </div>

        <div ref={stage} className="relative mx-auto aspect-[10/9] w-full max-w-[680px] lg:order-1 lg:mr-0">
          <Phone
            pose={POSE.left}
            shown={shown}
            still={still}
            src="/app-teacher-home.webp"
            alt="The app signed in as a teacher at Green Valley School: 3 unread notifications, 64 periods this week and 70 pieces of homework set."
          />
          <Phone
            pose={POSE.center}
            shown={shown}
            still={still}
            src="/app-principal-home.webp"
            alt="The app signed in as the principal of Green Valley School: 391 students, 76 teachers, 20 classes, 103 staff, a 68% exam average and ₹39.84L collected in fees."
          />
          <Phone
            pose={POSE.right}
            shown={shown}
            still={still}
            src="/app-student-home.webp"
            alt="The app signed in as a student at Green Valley School: 7 unread notifications, 96% attendance this year and 7 pieces of homework to hand in."
          />
        </div>
      </div>

      <ul className="relative mx-auto mt-14 grid max-w-site gap-6 rounded-[20px] border border-site-navy/[.07] bg-white px-6 py-6 shadow-site-card sm:grid-cols-2 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-site-navy/10 lg:px-4">
        {STRIP.map((s) => (
          <li key={s.title} className="flex items-center gap-4 lg:px-6">
            <span className={`grid h-14 w-14 shrink-0 place-items-center rounded-full ${s.well}`}>
              <s.icon className="h-6 w-6" strokeWidth={2} />
            </span>
            <span>
              <span className="block text-[16px] font-bold text-site-navy">{s.title}</span>
              <span className="block text-[14px] text-site-navy/65">{s.copy}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
