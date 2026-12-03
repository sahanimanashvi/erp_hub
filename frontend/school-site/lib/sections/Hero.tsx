"use client";

import { useCallback, useEffect, useState } from "react";
import { cms, emphasise, list, s } from "@/lib/content";
import type { Section } from "./index";

/**
 * The banner at the top of a page, as a block a school places itself.
 *
 * Until now the hero was the template's own: fixed markup above the section
 * slot, fed from site-wide ``hero.*`` content, and off-limits to the canvas.
 * That is still the default — a page with no hero block renders the template's
 * band exactly as before. This is what a school reaches for when one page wants
 * its own opening: a rotating set of photographs behind the headline, or beside
 * it.
 *
 * Two layouts, one block. ``layout`` is a field rather than two section types so
 * that changing your mind keeps the headline, the photographs and the buttons —
 * switching style should not mean writing the page again.
 *
 * It renders full-bleed and takes its colour from the school's theme, so it sits
 * under any of the six templates without borrowing their private class names.
 */

const k = (sec: Section, field: string) => `sections.${sec.id}.${field}`;
const ki = (sec: Section, field: string, i: number, sub: string) =>
  `sections.${sec.id}.${field}.${i}.${sub}`;

export function Hero({ sec }: { sec: Section }) {
  const slides = list(sec.content, "slides");
  const split = s(sec.content, "layout") === "split";
  const every = Number(sec.content.autoplay_seconds ?? 6);
  const buttons = list(sec.content, "buttons");
  const heading = s(sec.content, "heading");
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);

  const go = useCallback(
    (n: number) => setI((c) => (slides.length ? (c + n + slides.length) % slides.length : 0)),
    [slides.length],
  );

  // Same restraint as the carousel block: autoplay stops on hover and never runs
  // for a visitor who has asked for reduced motion. A hero that keeps moving
  // under someone reading it is the complaint people actually have about these.
  useEffect(() => {
    if (paused || !every || every < 1 || slides.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => go(1), every * 1000);
    return () => clearInterval(t);
  }, [paused, every, slides.length, go]);

  const active = slides[i];
  const words = (
    <div className="sxh-words">
      {s(sec.content, "eyebrow") && (
        <p className="sxh-eyebrow" {...cms(k(sec, "eyebrow"))}>
          {s(sec.content, "eyebrow")}
        </p>
      )}
      <h1 {...cms(k(sec, "heading"))}>{emphasise(heading)}</h1>
      {s(sec.content, "subheading") && (
        <p className="sxh-sub" {...cms(k(sec, "subheading"))}>
          {s(sec.content, "subheading")}
        </p>
      )}
      {buttons.length > 0 && (
        <div className="sxh-btns">
          {buttons.map((b, n) => (
            <a
              key={n}
              className={n === 0 ? "sxh-btn" : "sxh-btn sxh-btn-ghost"}
              href={b.href || "#"}
              {...cms(ki(sec, "buttons", n, "label"))}
            >
              {b.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );

  // The photograph stack, shared by both layouts. Every slide stays mounted and
  // is cross-faded by opacity — swapping the src instead would show the browser
  // fetching the next image, which on a hero is the first thing a visitor sees.
  const stack = (
    <div
      className="sxh-stack"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {slides.map((sl, n) => (
        <div
          key={n}
          className={`sxh-slide${n === i ? " is-on" : ""}`}
          style={sl.image ? { backgroundImage: `url("${sl.image}")` } : undefined}
          data-cms-image={ki(sec, "slides", n, "image")}
          data-cms-image-value={sl.image ?? ""}
          aria-hidden={n === i ? undefined : true}
        />
      ))}
      {!slides.length && <div className="sxh-slide is-on sxh-empty" />}
      {slides.length > 1 && (
        <div className="sxh-dots">
          {slides.map((_, n) => (
            <button
              key={n}
              type="button"
              className={n === i ? "is-on" : ""}
              aria-label={`Photograph ${n + 1}`}
              onClick={() => setI(n)}
            />
          ))}
        </div>
      )}
      {active?.caption && (
        <span className="sxh-cap" {...cms(ki(sec, "slides", i, "caption"))}>
          {active.caption}
        </span>
      )}
    </div>
  );

  return (
    <section className={`sxh${split ? " sxh-split" : " sxh-full"}`}>
      <style dangerouslySetInnerHTML={{ __html: HERO_CSS }} />
      {split ? (
        <div className="sxh-wrap">
          {words}
          {stack}
        </div>
      ) : (
        <>
          {stack}
          <div className="sxh-veil" />
          <div className="sxh-wrap">{words}</div>
        </>
      )}
    </section>
  );
}

const HERO_CSS = `
.sxh { position: relative; overflow: hidden; background: rgb(var(--site-ink, 18 41 77)); }
.sxh-wrap { position: relative; z-index: 2; max-width: 1120px; margin: 0 auto; padding: 0 24px; }

/* ---- photographs ---- */
.sxh-stack { position: absolute; inset: 0; }
.sxh-slide {
  position: absolute; inset: 0; background-size: cover; background-position: center;
  opacity: 0; transition: opacity 900ms cubic-bezier(0.4, 0, 0.2, 1);
}
.sxh-slide.is-on { opacity: 1; }
.sxh-empty { background:
  linear-gradient(135deg, rgb(var(--site-ink, 18 41 77)), rgb(var(--site-accent, 234 88 12) / .45)); }
.sxh-veil {
  position: absolute; inset: 0; z-index: 1;
  background: linear-gradient(90deg, rgb(0 0 0 / .72) 0%, rgb(0 0 0 / .5) 48%, rgb(0 0 0 / .18) 100%);
}
.sxh-dots { position: absolute; z-index: 3; bottom: 18px; right: 24px; display: flex; gap: 7px; }
.sxh-dots button {
  width: 8px; height: 8px; padding: 0; border: 0; border-radius: 99px; cursor: pointer;
  background: rgb(255 255 255 / .45); transition: background 160ms, width 160ms;
}
.sxh-dots button.is-on { background: #fff; width: 20px; }
.sxh-cap {
  position: absolute; z-index: 3; bottom: 16px; left: 24px;
  font-size: 11.5px; letter-spacing: .04em; color: rgb(255 255 255 / .75);
}

/* ---- words ---- */
.sxh-eyebrow {
  font-size: 11.5px; letter-spacing: .18em; text-transform: uppercase;
  color: rgb(var(--site-accent, 234 88 12)); font-weight: 700; margin: 0 0 14px;
}
.sxh h1 { font-size: clamp(30px, 4.6vw, 56px); line-height: 1.06; letter-spacing: -.02em; margin: 0; }
.sxh h1 em { font-style: italic; color: rgb(var(--site-accent, 234 88 12)); }
.sxh-sub { margin: 16px 0 0; max-width: 52ch; font-size: 16px; line-height: 1.6; opacity: .85; }
.sxh-btns { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 28px; }
.sxh-btn {
  display: inline-block; padding: 12px 22px; border-radius: 8px; text-decoration: none;
  font-weight: 700; font-size: 14px;
  background: rgb(var(--site-accent, 234 88 12)); color: #fff;
  border: 1.5px solid rgb(var(--site-accent, 234 88 12));
}
.sxh-btn-ghost { background: transparent; color: #fff; border-color: rgb(255 255 255 / .55); }

/* ---- full-bleed: words over the photographs ---- */
.sxh-full { color: #fff; }
.sxh-full .sxh-wrap { padding-top: 92px; padding-bottom: 92px; min-height: 420px;
  display: flex; flex-direction: column; justify-content: center; }

/* ---- split: words beside them ---- */
/* The stack is static here rather than absolute, so the two columns share a row
   and the photograph's height follows the words instead of the section. */
.sxh-split { color: #fff; }
.sxh-split .sxh-wrap {
  display: grid; grid-template-columns: 1fr 1fr; gap: 44px; align-items: center;
  padding-top: 64px; padding-bottom: 64px;
}
.sxh-split .sxh-stack { position: relative; inset: auto; min-height: 340px; border-radius: 14px; overflow: hidden; }
.sxh-split .sxh-veil { display: none; }
@media (max-width: 860px) {
  .sxh-split .sxh-wrap { grid-template-columns: 1fr; gap: 28px; }
  .sxh-split .sxh-stack { min-height: 240px; }
  .sxh-full .sxh-wrap { padding-top: 64px; padding-bottom: 64px; min-height: 320px; }
}
`;
