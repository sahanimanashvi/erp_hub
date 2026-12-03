"use client";

import { cn } from "@skolar/ui";
import type { ReactNode } from "react";

/** Max-width content wrapper. */
export function Container({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("container-x", className)}>{children}</div>;
}

/** Small pill/eyebrow label above section headings.
 *  The design flanks it with hairlines — "— ABOUT US —" — so the pill reads as
 *  a divider the heading hangs from rather than a floating tag. */
export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center justify-center gap-3">
      <span aria-hidden className="h-px w-6 bg-accent-200 sm:w-10" />
      <span className="eyebrow">{children}</span>
      <span aria-hidden className="h-px w-6 bg-accent-200 sm:w-10" />
    </span>
  );
}

/** Centered section heading block with a fade-up reveal.
 *  The design sets these large and tight, with the second line of the title in
 *  accent orange — pass that line as `<span className="text-gradient">`. */
export function SectionHeading({
  eyebrow,
  title,
  subtitle,
}: {
  eyebrow?: string;
  title: ReactNode;
  subtitle?: string;
}) {
  return (
    <div data-reveal className="mx-auto max-w-3xl text-center 2xl:max-w-5xl">
      {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
      <h2 className="mt-5 text-balance text-4xl font-bold leading-[1.1] tracking-tight text-ink-900 sm:text-5xl lg:text-[3.25rem] 2xl:text-6xl">
        {title}
      </h2>
      {subtitle && (
        <p className="mx-auto mt-5 max-w-2xl text-balance text-base leading-relaxed text-slate-600 sm:text-lg 2xl:max-w-3xl 2xl:text-xl">
          {subtitle}
        </p>
      )}
    </div>
  );
}

/** Reveal-on-scroll wrapper with configurable delay (seconds, as before).
 *  Server-renders VISIBLE — see lib/useReveal.ts for why that matters. */
export function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <div data-reveal data-reveal-delay={Math.round(delay * 1000)} className={className}>
      {children}
    </div>
  );
}
