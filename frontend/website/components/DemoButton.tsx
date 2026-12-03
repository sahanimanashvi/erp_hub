"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Play } from "lucide-react";
import { cn } from "@skolar/ui";

/**
 * The demo / login call-to-action — the clean pill the design draws, kept just
 * eye-catching enough with a shimmer sweep and a gentle float. All motion is
 * disabled under prefers-reduced-motion, leaving a plain static button.
 */
export function DemoButton({
  href = "/demo",
  label = "Live Demo",
  size = "md",
  block = false,
  className,
  variant = "solid",
  icon,
}: {
  href?: string;
  label?: string;
  size?: "md" | "lg";
  block?: boolean;
  className?: string;
  /** The design gives this button two faces: filled accent where it is the
   *  page's main call to action (the header), and a quiet outline where it
   *  sits beside one (the hero, next to "Explore Modules"). Two filled accent
   *  buttons side by side would read as two primaries. */
  variant?: "solid" | "outline";
  /** Which glyph the design puts on the button: a trailing arrow on the filled
   *  "Login Here" pill, a leading play triangle on the outlined "Watch Demo".
   *  Defaults follow the variant. */
  icon?: "arrow" | "play";
}) {
  const reduce = useReducedMotion();
  // `useReducedMotion` reads a media query, so it is always false during SSR and
  // on the first client render, then flips to true for a visitor who prefers
  // reduced motion. Gating the shimmer on it directly would add a DOM node on
  // the server that the client then omits — a hydration mismatch. Waiting for
  // mount keeps both first renders identical and drops the shimmer after.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const animate = mounted && !reduce;

  const dims = size === "lg" ? "h-14 px-8 text-lg" : "h-12 px-6 text-sm";
  const outline = variant === "outline";
  const glyph = icon ?? (outline ? "play" : "arrow");
  const face = outline
    ? "border-2 border-brand-200 bg-white text-brand-700 shadow-[0_10px_28px_-14px_rgba(30,42,86,0.35)]"
    : "btn-accent shadow-[0_12px_30px_-10px_rgba(248,80,0,0.55)]";

  return (
    <div className={cn("relative inline-flex", block && "flex w-full", className)}>
      <motion.a
        href={href}
        className={cn(
          "group relative z-10 inline-flex items-center justify-center overflow-hidden rounded-2xl font-semibold",
          face,
          dims,
          block && "w-full",
        )}
        animate={animate ? { y: [0, -2, 0] } : undefined}
        transition={animate ? { duration: 2.4, repeat: Infinity, ease: "easeInOut" } : undefined}
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.97 }}
      >
        {/* Shimmer sweep across the face. */}
        {animate && (
          <motion.span
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-y-0 w-1/3 -skew-x-12 blur-[2px]",
              // A white sweep is invisible on the white outline face.
              outline ? "bg-brand-500/10" : "bg-white/25",
            )}
            initial={{ x: "-160%" }}
            animate={{ x: "460%" }}
            transition={{ duration: 2.6, repeat: Infinity, repeatDelay: 1.4, ease: "easeInOut" }}
          />
        )}

        {glyph === "play" && (
          <Play className={cn("relative fill-current", size === "lg" ? "mr-3 h-5 w-5" : "mr-2.5 h-4 w-4")} />
        )}
        <span className="relative">{label}</span>
        {glyph === "arrow" && (
          <ArrowRight
            className={cn(
              "relative transition-transform group-hover:translate-x-0.5",
              size === "lg" ? "ml-3 h-5 w-5" : "ml-2.5 h-4 w-4",
            )}
          />
        )}
      </motion.a>
    </div>
  );
}
