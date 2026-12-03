import { cms, s } from "@/lib/content";
import type { Section } from "./index";

/**
 * Where the school is.
 *
 * The field takes whatever a principal actually has to hand. Asked for "the
 * address", people paste a share link off their phone, or the whole
 * ``<iframe>`` snippet Google's "Embed a map" button gives them, and a field
 * that only accepts one of those three is a support ticket rather than a
 * feature. ``embedSrc`` sorts them out.
 *
 * No API key is required. Google's Embed API wants one, and a block that is
 * silently blank until someone sets an environment variable is a bad default for
 * a platform where every school shares one deployment — so the keyless embed is
 * the fallback, and the official endpoint is used automatically if a key is ever
 * configured. Nothing to change in the block either way.
 */

const KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY || "";

/** A Google Maps URL already in embeddable form. */
const isEmbed = (u: string) => /^https?:\/\/(www\.)?google\.[a-z.]+\/maps\/embed/i.test(u);

/**
 * Turn whatever was pasted into a src the browser can frame.
 *
 * Returns null when there is nothing usable, so the caller can say so rather
 * than render an empty grey box the principal has to guess about.
 */
export function embedSrc(raw: string, zoom: string): string | null {
  const q = (raw || "").trim();
  if (!q) return null;

  // 1. The whole <iframe …> snippet from Google's "Embed a map" panel.
  const framed = /<iframe[^>]+src=["']([^"']+)["']/i.exec(q);
  if (framed?.[1]) return framed[1];

  // 2. Already an embed URL.
  if (isEmbed(q)) return q;

  // 3. Some other maps URL. The coordinates in "@lat,lng,17z" are the most
  //    reliable thing in it — place names in the path are slugged and often
  //    fail to geocode back to the same spot.
  const at = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(q);
  const place = /\/maps\/place\/([^/@?]+)/.exec(q);
  const target = at ? `${at[1]},${at[2]}` : place?.[1] ? decodeURIComponent(place[1]).replace(/\+/g, " ") : q;

  const z = /^\d+$/.test((zoom || "").trim()) ? `&z=${zoom.trim()}` : "";
  if (KEY) {
    return `https://www.google.com/maps/embed/v1/place?key=${KEY}&q=${encodeURIComponent(target)}${
      z ? `&zoom=${zoom.trim()}` : ""
    }`;
  }
  return `https://maps.google.com/maps?q=${encodeURIComponent(target)}${z}&output=embed`;
}

/**
 * The "open in Maps" link — documented, keyless, works on every device.
 *
 * Null when there is nothing to point at, so the caller hides the button rather
 * than shipping one that opens an empty search. That case is real: stripping the
 * tags out of a pasted ``<iframe>`` leaves no address at all, which is why the
 * coordinates buried in Google's ``pb`` string are dug out first.
 */
export function directionsHref(raw: string): string | null {
  const q = (raw || "").trim();
  if (!q) return null;

  // "@lat,lng" in a share link.
  const at = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(q);
  if (at) return search(`${at[1]},${at[2]}`);

  // "!2d<lng>!3d<lat>" inside an embed's pb blob — longitude first, latitude
  // second, which is the opposite order to everything else Maps takes.
  const pb = /!2d(-?\d+\.\d+)!3d(-?\d+\.\d+)/.exec(q);
  if (pb) return search(`${pb[2]},${pb[1]}`);

  const place = /\/maps\/place\/([^/@?]+)/.exec(q);
  if (place?.[1]) return search(decodeURIComponent(place[1]).replace(/\+/g, " "));

  // Anything left that still looks like markup or a URL has no address in it.
  const plain = q.replace(/<[^>]*>/g, " ").trim();
  if (!plain || /^https?:\/\//i.test(plain)) return null;
  return search(plain);
}

const search = (target: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target)}`;

export function MapBlock({ sec }: { sec: Section }) {
  const query = s(sec.content, "query");
  const src = embedSrc(query, s(sec.content, "zoom"));
  const heading = s(sec.content, "heading");
  const label = s(sec.content, "label");
  const directions = s(sec.content, "directions");

  return (
    <section className="sx sx-map">
      <style dangerouslySetInnerHTML={{ __html: MAP_CSS }} />
      <div className="sx-wrap">
        {heading && (
          <div className="sx-head">
            <h2 {...cms(`sections.${sec.id}.heading`)}>{heading}</h2>
          </div>
        )}

        <div className="sxm-frame">
          {src ? (
            <iframe
              src={src}
              title={heading || "Map of the school"}
              // Deferred until the visitor scrolls near it, so a page with a map
              // costs nothing to Google — or to the visitor's data — unless it is
              // actually looked at.
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              allowFullScreen
            />
          ) : (
            <div className="sxm-empty">
              <b>No address yet</b>
              <span>Put the school&apos;s address in the panel on the right.</span>
            </div>
          )}
        </div>

        {(label || directions) && (
          <div className="sxm-foot">
            {label && <p {...cms(`sections.${sec.id}.label`)}>{label}</p>}
            {directions && directionsHref(query) && (
              <a className="sxm-btn" href={directionsHref(query)!} target="_blank" rel="noreferrer noopener">
                <span {...cms(`sections.${sec.id}.directions`)}>{directions}</span>
              </a>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

const MAP_CSS = `
.sx-map .sxm-frame {
  position: relative; overflow: hidden; border-radius: 12px;
  border: 1px solid rgb(var(--site-ink) / .12);
  background: rgb(var(--site-surface));
  aspect-ratio: 16 / 7;
}
/* A percentage fallback for browsers without aspect-ratio — the frame must have
   height before the iframe loads, or the lazy load never triggers. */
@supports not (aspect-ratio: 1) { .sx-map .sxm-frame { height: 420px; } }
.sx-map .sxm-frame iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; }
.sx-map .sxm-empty {
  position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 4px; text-align: center; padding: 20px;
  color: rgb(var(--site-ink) / .55);
  font: 500 13.5px/1.5 ui-sans-serif, system-ui, sans-serif;
}
.sx-map .sxm-empty b { font-weight: 700; color: rgb(var(--site-ink) / .8); }
.sx-map .sxm-foot {
  display: flex; flex-wrap: wrap; align-items: center; gap: 16px; margin-top: 16px;
}
.sx-map .sxm-foot p { margin: 0; color: rgb(var(--site-ink) / .72); font-size: 15px; line-height: 1.6; }
.sx-map .sxm-btn {
  margin-left: auto; display: inline-block; padding: 11px 20px; border-radius: 8px;
  background: rgb(var(--site-accent)); color: #fff; font-weight: 700; font-size: 14px;
  text-decoration: none;
}
@media (max-width: 700px) {
  .sx-map .sxm-frame { aspect-ratio: 4 / 3; }
  .sx-map .sxm-btn { margin-left: 0; }
}
`;
