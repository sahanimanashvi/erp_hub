import type { ReactNode } from "react";

/**
 * The "Skolar UI" section header: an orange outlined pill flanked by two thin
 * orange rules, a large black Poppins title (the accent words go in
 * <Accent>), and a one-line subtitle whose key phrase is blue (<Blue>).
 */
export function SectionHeading({
  eyebrow,
  title,
  subtitle,
  className = "",
  tone = "orange",
}: {
  eyebrow: string;
  title: ReactNode;
  subtitle?: ReactNode;
  className?: string;
  /** The eyebrow pill's colour; orange unless a section's design says blue. */
  tone?: "orange" | "blue";
}) {
  return (
    <div data-reveal className={`mx-auto max-w-[1300px] text-center ${className}`}>
      <Eyebrow tone={tone}>{eyebrow}</Eyebrow>
      {/* Capped at 52px, not 64. The handoff draws this on a 1440 canvas, where
          64px reads as a poster headline; on the 1900px+ screens the site is
          actually viewed on it filled the window and pushed the section's own
          content below the fold. */}
      <h2 className="mt-7 text-[clamp(28px,3.4vw,52px)] font-bold leading-[1.14] tracking-[-.02em] text-black [text-wrap:balance]">
        {title}
      </h2>
      {subtitle && (
        // Wide enough to hold the longest subtitle on one line at desktop
        // widths — at 900px "Shared AI." dropped to a line of its own, which
        // reads as a stray fragment rather than as the end of the sentence.
        <p className="mx-auto mt-4 max-w-[1120px] text-[clamp(15px,1.35vw,19px)] leading-[1.45] text-black [text-wrap:pretty]">
          {subtitle}
        </p>
      )}
    </div>
  );
}

const EYEBROW_TONE = {
  orange: {
    rule: "bg-site-orange",
    pill: "border-site-orange/50 bg-site-orange-tint text-site-orange shadow-[0_6px_16px_rgba(242,106,33,.15)]",
  },
  blue: {
    rule: "bg-site-blue/40",
    pill: "border-site-blue/25 bg-white text-site-blue shadow-[0_6px_16px_rgba(29,111,232,.12)]",
  },
} as const;

export function Eyebrow({ children, tone = "orange" }: { children: ReactNode; tone?: "orange" | "blue" }) {
  const t = EYEBROW_TONE[tone];
  return (
    <span className="inline-flex items-center gap-4">
      <span aria-hidden className={`hidden h-px w-16 sm:block ${t.rule}`} />
      <span className={`rounded-full border px-8 py-2.5 text-[14px] font-medium uppercase tracking-[.14em] sm:text-[16px] ${t.pill}`}>
        {children}
      </span>
      <span aria-hidden className={`hidden h-px w-16 sm:block ${t.rule}`} />
    </span>
  );
}

export function Accent({ children }: { children: ReactNode }) {
  return <span className="text-[#FF5A00]">{children}</span>;
}

export function Blue({ children }: { children: ReactNode }) {
  return <span className="text-site-blue">{children}</span>;
}
