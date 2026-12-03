/**
 * Baseline styling for composed sections.
 *
 * The first attempt styled sections by piling on class names borrowed from the
 * templates (`className="ledger rail nums facts rbar"`), hoping whichever
 * template was active would define one. It does not hold: Early Years has none
 * of those names, so a key-figures block rendered there as a bare vertical list.
 * Borrowing another stylesheet's private class names is a guess, and it fails
 * silently and differently per template.
 *
 * So sections style themselves, under an `sx-` prefix that cannot collide with
 * any template's CSS, and take their colour from the school's theme via the
 * `--site-*` custom properties the renderer already sets. The result is a block
 * that looks deliberate under every template and picks up each school's palette,
 * while the template keeps owning the chrome around it.
 *
 * Templates can still override any of this — their stylesheet is loaded first,
 * but they only need a more specific selector to win where they want to.
 */
export const SECTION_CSS = `
.sx { padding: 64px 0; }
.sx + .sx { padding-top: 0; }
.sx-wrap { max-width: 1120px; margin: 0 auto; padding: 0 24px; }
.sx-head { margin-bottom: 28px; }
.sx-eyebrow {
  font-size: 11.5px; letter-spacing: .18em; text-transform: uppercase;
  color: rgb(var(--site-accent)); margin-bottom: 10px; font-weight: 600;
}
.sx-head h2 {
  font-size: clamp(26px, 3.4vw, 38px); line-height: 1.15; letter-spacing: -.01em;
  color: rgb(var(--site-ink));
}
.sx-prose { max-width: 68ch; color: rgb(var(--site-ink) / .82); font-size: 16.5px; line-height: 1.75; }
.sx-prose p + p { margin-top: 14px; }

/* Key figures */
.sx-stats { background: rgb(var(--site-ink)); }
.sx-stats .sx-wrap {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  padding-top: 40px; padding-bottom: 40px;
}
.sx-stat { padding: 8px 20px; border-left: 1px solid rgb(255 255 255 / .14); }
.sx-stat:first-child { border-left: 0; }
.sx-stat b {
  display: block; font-size: clamp(30px, 3.6vw, 46px); line-height: 1;
  color: rgb(var(--site-accent)); font-weight: 700; font-style: normal;
}
.sx-stat span {
  display: block; margin-top: 10px; font-size: 12px; letter-spacing: .14em;
  text-transform: uppercase; color: rgb(255 255 255 / .68);
}

/* Cards */
.sx-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 18px; }
.sx-card {
  background: rgb(var(--site-surface)); border: 1px solid rgb(var(--site-ink) / .08);
  border-radius: 14px; padding: 26px 24px;
}
.sx-card .sx-label {
  font-size: 11px; letter-spacing: .16em; text-transform: uppercase;
  color: rgb(var(--site-accent)); font-weight: 600;
}
.sx-card h3 { margin: 10px 0 8px; font-size: 21px; color: rgb(var(--site-ink)); }
.sx-card p { font-size: 14.5px; line-height: 1.65; color: rgb(var(--site-ink) / .72); }

/* Notice board */
.sx-notice { display: grid; grid-template-columns: 72px 1fr; gap: 20px; padding: 20px 0;
  border-bottom: 1px solid rgb(var(--site-ink) / .12); }
.sx-notice:first-of-type { border-top: 1px solid rgb(var(--site-ink) / .12); }
.sx-date { text-align: center; border-right: 1px solid rgb(var(--site-ink) / .12); padding-right: 14px; }
.sx-date b { display: block; font-size: 26px; line-height: 1; color: rgb(var(--site-ink)); }
.sx-date span { display: block; margin-top: 4px; font-size: 11px; letter-spacing: .14em;
  text-transform: uppercase; color: rgb(var(--site-accent)); }
.sx-notice h4 { font-size: 17px; line-height: 1.35; color: rgb(var(--site-ink)); }
.sx-notice p { margin-top: 5px; font-size: 14.5px; color: rgb(var(--site-ink) / .7); }
.sx-tag { display: inline-block; margin-top: 9px; font-size: 10.5px; letter-spacing: .12em;
  text-transform: uppercase; border: 1px solid rgb(var(--site-ink) / .2);
  padding: 3px 9px; border-radius: 999px; color: rgb(var(--site-ink) / .65); }

/* Table */
.sx-table-scroll { overflow-x: auto; }
.sx-table { width: 100%; border-collapse: collapse; font-size: 15px; }
.sx-table th, .sx-table td { padding: 12px 16px; text-align: left;
  border-bottom: 1px solid rgb(var(--site-ink) / .12); }
.sx-table th { background: rgb(var(--site-ink)); color: #fff; font-size: 12px;
  letter-spacing: .1em; text-transform: uppercase; }
.sx-table tr:nth-child(even) td { background: rgb(var(--site-surface)); }

/* Gallery */
.sx-gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px; }
.sx-photo { aspect-ratio: 4/3; border-radius: 12px; display: grid; place-items: end start;
  padding: 14px; color: #fff; font-size: 13px; font-weight: 600;
  background: linear-gradient(150deg, rgb(var(--site-accent) / .8), rgb(var(--site-ink)));
  background-size: cover; background-position: center; }

/* FAQ */
.sx-faq { max-width: 70ch; }
.sx-faq details { border-bottom: 1px solid rgb(var(--site-ink) / .12); padding: 16px 0; }
.sx-faq summary { cursor: pointer; font-weight: 600; font-size: 16.5px; color: rgb(var(--site-ink)); }
.sx-faq p { margin-top: 10px; color: rgb(var(--site-ink) / .72); line-height: 1.7; }

/* Call to action */
.sx-cta { background: rgb(var(--site-accent)); color: #fff; text-align: center; padding: 64px 24px; }
.sx-cta h2 { font-size: clamp(26px, 3.4vw, 38px); color: #fff; }
.sx-cta p { margin-top: 12px; color: rgb(255 255 255 / .85); }
.sx-btn { display: inline-block; margin-top: 24px; padding: 13px 26px; border-radius: 10px;
  background: #fff; color: rgb(var(--site-ink)); font-weight: 700; font-size: 14.5px; }

/* Video */
.sx-video { position: relative; padding-top: 56.25%; border-radius: 14px; overflow: hidden;
  background: rgb(var(--site-ink) / .08); }
.sx-video iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }

/* Contact */
.sx-contact { display: grid; grid-template-columns: 1.1fr .9fr; gap: 40px; align-items: start; }
.sx-panel { background: rgb(var(--site-surface)); border: 1px solid rgb(var(--site-ink) / .1);
  border-radius: 14px; padding: 26px 24px; }
.sx-panel h3 { font-size: 19px; color: rgb(var(--site-ink)); margin-bottom: 12px; }

/* Carousel */
.sx-carousel { position: relative; border-radius: 14px; overflow: hidden; }
.sx-slide { aspect-ratio: 16/7; display: grid; place-items: end start;
  background-size: cover; background-position: center;
  background-image: linear-gradient(135deg, rgb(var(--site-accent) / .45), rgb(var(--site-ink) / .75)); }
.sx-cap { margin: 18px; padding: 8px 14px; border-radius: 999px;
  background: rgb(0 0 0 / .55); color: #fff; font-size: 14px; font-weight: 600; }
.sx-arrow { position: absolute; top: 50%; transform: translateY(-50%); width: 40px; height: 40px;
  border-radius: 999px; border: 0; cursor: pointer; background: rgb(0 0 0 / .5); color: #fff;
  font-size: 18px; line-height: 1; }
.sx-dots { position: absolute; inset-inline: 0; bottom: 12px; display: flex;
  justify-content: center; gap: 7px; }
.sx-dots button { height: 8px; border-radius: 999px; border: 0; cursor: pointer;
  transition: width .2s; }

@media (max-width: 760px) {
  .sx { padding: 44px 0; }
  .sx-contact { grid-template-columns: 1fr; }
  .sx-stat { border-left: 0; border-top: 1px solid rgb(255 255 255 / .14); padding: 18px 20px; }
  .sx-stat:first-child { border-top: 0; }
}
@media (prefers-reduced-motion: reduce) { .sx-dots button { transition: none; } }
`;
