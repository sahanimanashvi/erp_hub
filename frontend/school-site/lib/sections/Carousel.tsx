"use client";

import { useCallback, useEffect, useState } from "react";
import type { Section } from "./index";

/**
 * A rotating band of photographs.
 *
 * Client-side because it has state. Autoplay pauses on hover and is skipped
 * entirely when the visitor has asked for reduced motion — a carousel that keeps
 * moving under someone reading a caption is the complaint people actually have
 * about carousels.
 */
export function Carousel({ sec }: { sec: Section }) {
  const slides = Array.isArray(sec.content.slides)
    ? (sec.content.slides as Record<string, string>[])
    : [];
  const heading = typeof sec.content.heading === "string" ? sec.content.heading : "";
  const every = Number(sec.content.autoplay_seconds ?? 6);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);

  const go = useCallback(
    (n: number) => setI((c) => (slides.length ? (c + n + slides.length) % slides.length : 0)),
    [slides.length],
  );

  useEffect(() => {
    if (paused || !every || every < 1 || slides.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => go(1), every * 1000);
    return () => clearInterval(t);
  }, [paused, every, slides.length, go]);

  if (!slides.length) return null;
  const slide = slides[i]!;

  return (
    <section className="sx">
      <div className="sx-wrap">
        {heading && (
          <div className="sx-head">
            <h2 data-cms-key={`sections.${sec.id}.heading`}>{heading}</h2>
          </div>
        )}
        <div
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          className="sx-carousel"
        >
          <div
            data-cms-image={`sections.${sec.id}.slides.${i}.image`}
            data-cms-image-value={slide.image ?? ""}
            className="sx-slide"
            style={slide.image ? { backgroundImage: `url(${JSON.stringify(slide.image)})` } : undefined}
          >
            {slide.caption && (
              <span
                data-cms-key={`sections.${sec.id}.slides.${i}.caption`}
                className="sx-cap"
              >
                {slide.caption}
              </span>
            )}
          </div>

          {slides.length > 1 && (
            <>
              <Arrow side="left" onClick={() => go(-1)} />
              <Arrow side="right" onClick={() => go(1)} />
              <div className="sx-dots">
                {slides.map((_, n) => (
                  <button
                    key={n}
                    aria-label={`Slide ${n + 1}`}
                    onClick={() => setI(n)}
                    style={{
                      width: n === i ? 22 : 8,
                      background: n === i ? "#fff" : "rgba(255,255,255,.55)",
                    }}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function Arrow({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  return (
    <button
      aria-label={side === "left" ? "Previous slide" : "Next slide"}
      onClick={onClick}
      className="sx-arrow"
      style={{ [side]: 12 }}
    >
      {side === "left" ? "‹" : "›"}
    </button>
  );
}
