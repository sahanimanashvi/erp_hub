import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { SectionHeading, Accent, Blue } from "@/components/site/SectionHeading";
import { solutions } from "@/lib/site";

/**
 * Solutions, on the homepage — the nav's sixth stop, after AI Features.
 *
 * The way in for a reader who knows who they are but not which of the five
 * products they want. The four audiences and their three points each are
 * `solutions` in lib/site, the same list /solutions is built from.
 *
 * Deliberately the short form: four flat cards, no carousel. Benefits, lower
 * down the page, is the long version of the same four roles — this one is a
 * signpost to /solutions, not a second pitch.
 */
const TONE: Record<string, { colour: string; tint: string }> = {
  brand: { colour: "#1D6FE8", tint: "#E3EDFD" },
  feature: { colour: "#7C1FE8", tint: "#F1E8FD" },
  accent: { colour: "#FF7300", tint: "#FFF0DE" },
  success: { colour: "#12B01E", tint: "#E3F7E6" },
};

export function SolutionsBand() {
  return (
    <section className="bg-white px-4 py-[70px] sm:px-8 lg:px-12 lg:py-14">
      <div className="mx-auto max-w-site">
        <SectionHeading
          eyebrow="Solutions"
          title={
            <>
              One Platform. <Accent>Four People</Accent> Who Need Different Things From It.
            </>
          }
          subtitle={
            <>
              If You Know <Blue>Who You Are</Blue> But Not Which Of The Five Products You Want,
              Start Here.
            </>
          }
        />

        <div data-reveal className="mt-12 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          {solutions.map((s) => {
            const t = TONE[s.tone] ?? TONE.brand!;
            return (
              <Link
                key={s.audience}
                href="/solutions"
                className="group rounded-[22px] border border-slate-200 bg-white p-7 transition-[border-color,box-shadow] hover:border-slate-400 hover:shadow-[0_14px_38px_rgba(11,27,58,.1)]"
              >
                <span
                  className="inline-flex rounded-full px-4 py-1.5 text-[12px] font-bold uppercase tracking-[.1em]"
                  style={{ background: t.tint, color: t.colour }}
                >
                  {s.audience}
                </span>
                <ul className="mt-6 space-y-3">
                  {s.points.map((pt) => (
                    <li key={pt} className="flex items-start gap-2.5">
                      <span
                        className="mt-[3px] grid h-5 w-5 shrink-0 place-items-center rounded-full"
                        style={{ background: t.tint, color: t.colour }}
                      >
                        <Check className="h-3 w-3" strokeWidth={3.5} />
                      </span>
                      <span className="text-[15px] leading-[1.45] text-black">{pt}</span>
                    </li>
                  ))}
                </ul>
                <span
                  className="mt-7 inline-flex items-center gap-1.5 text-[13.5px] font-semibold"
                  style={{ color: t.colour }}
                >
                  What we do for them
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}
