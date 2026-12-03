import Link from "next/link";
import { heroPhoto, heroView, pageWords } from "./hero";
import type { TemplateProps } from "./types";
import { sitePath } from "./links";
import { Sections } from "@/lib/sections";
import { cms, cmsImage, list, multiline, s, initials } from "@/lib/content";
import { TemplateStyle } from "@/lib/template-style";

/** Early Years — transcribed from web-templates/theme-b-earlyyears.html. */

const FONTS =
  "https://fonts.googleapis.com/css2?family=Baloo+2:wght@500;600;700;800&family=Nunito:wght@300;400;500;600;700&display=swap";

const PROG_EMOJI = ["🌱", "🎨", "📚", "🧩", "🎵", "⚽"];
const QUICK_EMOJI = ["✏️", "💳", "🚌", "📱"];

export function EarlyYears({ site, page, nav, slot, hero, href = sitePath }: TemplateProps) {
  const { node: heroNode, has, c: hc, hcms, hcmsImage } = heroView(hero);
  const c = site.content;
  const isHome = !page.path;
  const words = pageWords(page);
  const bodySection = (
    <section>
      <div className="wrap">
        <div className="sec-head" style={{ textAlign: "left" }}>
          {(words.body || "This page has no content yet.")
            .split("\n\n")
            .map((p, i) => <p key={i}>{p}</p>)}
        </div>
      </div>
    </section>
  );
  // A page with its own blocks replaces the template's designed layout; without
  // any, the template's layout is what the school chose it for.
  const hasSections = (page.sections ?? []).length > 0;
  const stats = list(c, "block.stats");
  // Early Years shows a stack of three photographs rather than one backdrop —
  // the block's slides, same field every other template's single photo comes from.
  const heroGallery = list(hc, "slides");
  const quick = list(c, "block.quick_links");
  const programmes = list(c, "academics.programmes");
  const schedule = list(c, "block.daily_schedule");
  const notices = list(c, "notices.list");
  const safety = list(c, "block.safety");

  return (
    <>
      <TemplateStyle template="earlyyears" fonts={FONTS} />

      <header>
        <div className="wrap">
          <Link className="logo" href="/">
            <div className="lamp" style={photo(s(c, "profile.logo"))}>
              {!s(c, "profile.logo") && s(c, "profile.crest", initials(site.school_name))}
            </div>
            <div>
              <b {...cms("profile.name")}>{s(c, "profile.name", site.school_name)}</b>
              <small {...cms("profile.tagline")}>{s(c, "profile.tagline")}</small>
            </div>
          </Link>
          <nav>
            {nav.map((n) => (
              <Link key={n.path} href={href(n.path)}>{n.label}</Link>
            ))}
          </nav>
          <a className="pill" href="#">Book a Visit</a>
        </div>
      </header>

      {/* A page carrying a hero block replaces this band entirely — the
          renderer hands it over, so the choice lives in one place. */}
      {heroNode ?? (
      <div className="hero">
        <div className="blob b1" /><div className="blob b2" />
        <div className="wrap">
          <div>
            {has && s(hc, "eyebrow") && (
              <span className="badge"><i /><span {...hcms("eyebrow")}>{s(hc, "eyebrow")}</span></span>
            )}
            <h1 {...hcms("heading")}>{has ? s(hc, "heading", site.school_name) : words.heading}</h1>
            <p {...hcms("subheading")}>{has ? s(hc, "subheading") : words.sub}</p>
            {has && (
              <>
                <div className="hero-btns">
                  {list(hc, "buttons").map((b, i) => (
                    <a key={i} className={i === 0 ? "pill" : "pill pill-ghost"} href={b.href || "#"}>
                      {b.label}
                    </a>
                  ))}
                </div>
                {stats.length > 0 && (
                  <div className="trust">
                    {stats.slice(0, 3).map((st, i) => (
                      <div key={i}><b {...cms("block.stats", i, "figure")}>{st.figure}</b><span {...cms("block.stats", i, "caption")}>{st.caption}</span></div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          <div className="photo-stack">
            {(heroGallery.length ? heroGallery : [{ caption: "Classroom" }, { caption: "Play area" }, { caption: "Art corner" }])
              .slice(0, 3)
              .map((g, i) => (
                <div className={`pc pc${i + 1}`} key={i} style={photo(g.image)} {...hcmsImage("slides." + i + ".image", g.image ?? "")}>
                  {!g.image && g.caption}
                </div>
              ))}
          </div>
        </div>
      </div>
      )}

      {slot ? slot : hasSections ? (
        <Sections sections={page.sections} />
      ) : isHome ? (
        <>
          {/* The home page's own text first: the designed blocks below come from
              the site's settings and are empty until the school fills them. */}
          {words.body && bodySection}
          {quick.length > 0 && (
            <div className="quick">
              <div className="wrap">
                {quick.map((q, i) => (
                  <a className={`qc qc${(i % 4) + 1}`} href={q.href || "#"} key={i}>
                    <h3 {...cms("block.quick_links", i, "title")}>{q.title}</h3>
                    <p {...cms("block.quick_links", i, "note")}>{q.note}</p>
                    <div className="em">{QUICK_EMOJI[i % QUICK_EMOJI.length]}</div>
                  </a>
                ))}
              </div>
            </div>
          )}

          {programmes.length > 0 && (
            <section>
              <div className="wrap">
                <div className="sec-head">
                  <div className="kicker">Programmes</div>
                  <h2 {...cms("academics.heading")}>{s(c, "academics.heading")}</h2>
                </div>
                <div className="progs">
                  {programmes.map((p, i) => (
                    <div className={`prog p${(i % 3) + 1}`} key={i}>
                      <div className="prog-top">{PROG_EMOJI[i % PROG_EMOJI.length]}</div>
                      <div className="prog-body">
                        <h3 {...cms("academics.programmes", i, "title")}>{p.title}</h3>
                        <div className="age" {...cms("academics.programmes", i, "age")}>{p.age}</div>
                        <p {...cms("academics.programmes", i, "body")}>{p.body}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {schedule.length > 0 && (
            <div className="day">
              <div className="day-inner">
                <h2>A day here</h2>
                <p>Exactly what happens between drop-off and pick-up.</p>
                <div className="timeline">
                  {schedule.map((sl, i) => (
                    <div className="slot" key={i}>
                      <div className="t" {...cms("block.daily_schedule", i, "time")}>{sl.time}</div>
                      <div className="n" {...cms("block.daily_schedule", i, "title")}>{sl.title}</div>
                      <div className="d" {...cms("block.daily_schedule", i, "body")}>{sl.body}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <section>
            <div className="wrap two">
              <div>
                <div className="kicker">What&apos;s happening</div>
                <h2 style={{ fontSize: 34, margin: "8px 0 26px" }}>News &amp; notices</h2>
                <div>
                  {notices.map((n, i) => (
                    <article className="news-card" key={i}>
                      <div className="news-date">
                        <div className="d" {...cms("notices.list", i, "day")}>{n.day}</div>
                        <div className="m" {...cms("notices.list", i, "month")}>{n.month}</div>
                      </div>
                      <div><h4 {...cms("notices.list", i, "title")}>{n.title}</h4><p {...cms("notices.list", i, "body")}>{n.body}</p></div>
                    </article>
                  ))}
                </div>
              </div>
              {safety.length > 0 && (
                <div className="safety">
                  <h3>How we keep them safe</h3>
                  <ul>
                    {safety.map((sf, i) => (
                      <li key={i}><span>✓</span> <span {...cms("block.safety", i, "title")}>{sf.title}</span></li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>

          {s(c, "block.cta.heading") && (
            <div className="cta">
              <h2 {...cms("block.cta.heading")}>{s(c, "block.cta.heading")}</h2>
              <p {...cms("block.cta.body")}>{s(c, "block.cta.body")}</p>
              <a className="pill pill-mint" href="#">{s(c, "block.cta.button", "Book a visit")}</a>
            </div>
          )}
        </>
      ) : bodySection}

      <footer>
        <div className="wrap">
          <div className="fg">
            <div>
              <h4 {...cms("profile.name")}>{s(c, "profile.name", site.school_name)}</h4>
              <p {...cms("profile.address")}>{multiline(s(c, "profile.address"))}</p>
              <p style={{ marginTop: 14 }}>
                {list(c, "profile.contact").map((l, i) => (
                  <span key={i}>{i > 0 && <br />}{l.line}</span>
                ))}
              </p>
            </div>
            <div>
              <h4>School</h4>
              <ul>
                {nav.slice(0, 4).map((n) => (
                  <li key={n.path}><Link href={href(n.path)}>{n.label}</Link></li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Parents</h4>
              <ul>
                <li><a href="#">Fee Structure</a></li>
                <li><a href="#">Calendar</a></li>
                <li><a href="#">Bus Routes</a></li>
              </ul>
            </div>
            <div>
              <h4>Admissions</h4>
              <ul>
                <li><a href="#">How to Apply</a></li>
                <li><a href="#">Visit Us</a></li>
                <li><a href="#">FAQs</a></li>
              </ul>
            </div>
          </div>
          <div className="fbar">
            <span>© {new Date().getFullYear()} {s(c, "profile.name", site.school_name)}</span>
            <span>Powered by Skolar</span>
          </div>
        </div>
      </footer>
    </>
  );
}

function photo(url?: string): React.CSSProperties | undefined {
  if (!url) return undefined;
  return {
    backgroundImage: `url(${JSON.stringify(url)})`,
    backgroundSize: "cover",
    backgroundPosition: "center",
  };
}
