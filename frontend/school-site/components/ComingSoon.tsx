import { ArrowRight, BookOpen, GraduationCap, Sparkles, Users } from "lucide-react";

/**
 * Shown at a registered school's subdomain before they publish a site.
 *
 * Every school gets a live subdomain the moment it registers, so this page is
 * reachable long before anyone builds anything — which makes it, in aggregate,
 * one of the most-visited pages on the platform. It has two jobs: reassure a
 * parent who followed a link that they are in the right place, and use the
 * space to introduce Skolar rather than apologise for an empty page.
 */

const MARKETING_URL = process.env.NEXT_PUBLIC_WEBSITE_URL || "https://skolarbot.com";

const FEATURES = [
  { icon: BookOpen, label: "School ERP", copy: "Admissions, attendance, exams, and fees in one place." },
  { icon: GraduationCap, label: "AI Tutor", copy: "Round-the-clock help that adapts to each student." },
  { icon: Users, label: "Parent Portal", copy: "Progress, invoices, and notices — on any phone." },
];

export function ComingSoon({ schoolName }: { schoolName: string }) {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#00062B] text-white">
      {/* Two soft pools of brand colour rather than a flat navy — the page is
          mostly empty by nature, so the background is doing the visual work. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -left-40 -top-40 h-[32rem] w-[32rem] rounded-full bg-[#0054F8] opacity-25 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-52 -right-32 h-[34rem] w-[34rem] rounded-full bg-[#F85000] opacity-20 blur-3xl"
      />

      <div className="relative mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-6 py-20 sm:px-10">
        <span className="inline-flex w-fit items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-xs font-semibold uppercase tracking-widest text-white/70">
          <Sparkles className="h-3.5 w-3.5" />
          Website coming soon
        </span>

        <h1 className="mt-7 max-w-3xl text-4xl font-bold leading-[1.1] tracking-tight sm:text-5xl lg:text-6xl">
          {schoolName}
        </h1>

        <p className="mt-5 max-w-xl text-lg leading-relaxed text-white/65">
          This school is setting up its website. It will appear here shortly — in the
          meantime, everything below is already running behind the scenes.
        </p>

        <div className="mt-14 grid gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 sm:grid-cols-3">
          {FEATURES.map(({ icon: Icon, label, copy }) => (
            <div key={label} className="bg-[#00062B]/85 p-6">
              <Icon className="h-5 w-5 text-[#F85000]" />
              <h2 className="mt-4 text-sm font-semibold text-white">{label}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-white/55">{copy}</p>
            </div>
          ))}
        </div>

        <div className="mt-14 flex flex-col gap-4 border-t border-white/10 pt-8 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-white/50">
            Powered by <span className="font-semibold text-white/80">Skolar</span> — the
            AI-powered platform for modern schools.
          </p>
          <a
            href={MARKETING_URL}
            className="group inline-flex w-fit items-center gap-2 rounded-xl bg-[#F85000] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#C94100]"
          >
            Explore Skolar
            <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
          </a>
        </div>
      </div>
    </main>
  );
}
