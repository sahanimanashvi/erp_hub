"use client";

import { useEffect, useState } from "react";
import { Play } from "lucide-react";
import type { Film } from "@/lib/product-films";

/**
 * A product's film — the thing shown working, rather than described.
 *
 * One band for every product that has a film; what plays comes from
 * lib/product-films.ts, so a page never names a file. A film with a vertical
 * cut switches to it below `WIDE` and the frame changes shape with it, because
 * a 16:9 film on a phone is a letterboxed strip. A film with only the wide cut
 * plays that everywhere and the frame stays 16:9.
 *
 * Click-to-play on purpose. These files run to tens of megabytes; `preload`
 * would pull one down for every visitor who scrolls past, so nothing but the
 * poster loads until someone asks for it. The <video> is mounted by the click
 * and autoplays, which is the one case a browser allows sound without a block.
 *
 * Every film in /public is muxed +faststart, so playback starts before the
 * whole file is down. Re-cut a film's poster frames with it.
 */

/** The breakpoint the frame's `lg:` classes switch shape at. */
const WIDE = "(min-width: 1024px)";

export function ProductFilm({ film, className = "" }: { film: Film; className?: string }) {
  const [cut, setCut] = useState<Film["wide"] | null>(null);

  // Chosen on the click, not on render: the server has no screen to measure,
  // and a guess here would hydrate wrong on half the devices.
  const play = () => setCut(!film.tall || window.matchMedia(WIDE).matches ? film.wide : film.tall);

  // Arriving at #film means somebody pressed "Live Demo" up in the header, and
  // what they asked for is the film — so start it rather than leaving them a
  // poster to press again. Both cases: the page loaded on #film, and the hash
  // changed while the page was already open.
  //
  // The click is the user gesture the browser needs to allow sound. If it has
  // lapsed by the time this runs, autoplay is refused and the <video> simply
  // sits there with its controls — the same place the poster would have left
  // them, never a blank frame.
  useEffect(() => {
    const start = () => {
      if (window.location.hash === "#film") play();
    };
    start();
    window.addEventListener("hashchange", start);
    return () => window.removeEventListener("hashchange", start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section
      id="film"
      className={`relative scroll-mt-24 overflow-hidden px-4 py-16 sm:px-8 lg:px-12 lg:py-20 ${className}`}
      style={{ background: "linear-gradient(180deg,#0B1526 0%,#13253F 100%)" }}
    >
      <div className="relative mx-auto max-w-[1120px]">
        <div className="mx-auto max-w-[720px] text-center">
          <p data-reveal="up" className="inline-flex rounded-full bg-white/10 px-4 py-1.5 text-[12px] font-bold uppercase tracking-[.14em] text-[#7FB2FF]">
            See it running
          </p>
          <h2
            data-reveal="rise"
            data-reveal-delay="100"
            className="mt-5 text-balance text-[clamp(28px,4vw,48px)] font-bold leading-[1.08] tracking-[-.02em] text-white"
          >
            {film.heading}
          </h2>
          <p data-reveal="up" data-reveal-delay="200" className="mx-auto mt-4 max-w-[600px] text-[15.5px] leading-[1.6] text-white/70">
            {film.blurb}
          </p>
        </div>

        {/* With a vertical cut: 9:16 up to lg, 16:9 beyond, and max-w-[420px]
            keeps the tall one off a tablet's full height. Without one, 16:9
            throughout. */}
        <div
          data-reveal="zoom"
          data-reveal-delay="150"
          className={`mx-auto mt-10 w-full overflow-hidden rounded-[18px] border border-white/10 bg-black shadow-[0_40px_80px_-30px_rgba(0,0,0,.8)] sm:rounded-[24px] ${
            film.tall ? "aspect-[9/16] max-w-[420px] lg:aspect-video lg:max-w-none" : "aspect-video"
          }`}
        >
          {cut ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <video
              src={cut.src}
              poster={cut.poster}
              controls
              autoPlay
              playsInline
              className="block h-full w-full"
            />
          ) : (
            <button
              type="button"
              onClick={play}
              aria-label={`Play the ${film.heading.replace(/[.]$/, "")} film`}
              className="group relative block h-full w-full cursor-pointer"
            >
              <picture>
                {film.tall && (
                  <source
                    media={WIDE}
                    srcSet={`${film.wide.posterSmall} 960w, ${film.wide.poster} 1920w`}
                    sizes="1120px"
                  />
                )}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={(film.tall ?? film.wide).poster}
                  srcSet={`${(film.tall ?? film.wide).posterSmall} ${film.tall ? 540 : 960}w, ${(film.tall ?? film.wide).poster} ${film.tall ? 1080 : 1920}w`}
                  sizes={film.tall ? "(max-width: 460px) 100vw, 420px" : "(max-width: 1180px) 100vw, 1120px"}
                  loading="lazy"
                  decoding="async"
                  alt={`${film.heading} — the opening frame of the film`}
                  className="block h-full w-full object-cover"
                />
              </picture>
              <span className="absolute inset-0 grid place-items-center bg-[#0B1526]/10 transition-colors group-hover:bg-transparent">
                <span className="grid h-16 w-16 place-items-center rounded-full bg-[#0A55EB] shadow-[0_18px_40px_-10px_rgba(10,85,235,.9)] transition-transform group-hover:scale-105 sm:h-20 sm:w-20">
                  <Play className="h-7 w-7 translate-x-[2px] fill-white text-white sm:h-8 sm:w-8" />
                </span>
              </span>
            </button>
          )}
        </div>

        <ul data-reveal="up" data-reveal-delay="250" className="mt-7 flex flex-wrap justify-center gap-2.5">
          {film.chapters.map((c) => (
            <li
              key={c}
              className="rounded-full border border-white/10 bg-white/[.06] px-3.5 py-1.5 text-[13px] font-medium text-white/80"
            >
              {c}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
