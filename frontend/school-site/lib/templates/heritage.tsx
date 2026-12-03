import Link from "next/link";
import { heroPhoto, heroView, pageWords } from "./hero";
import type { TemplateProps } from "./types";
import { sitePath } from "./links";
import { Sections } from "@/lib/sections";
import { cms, cmsImage, emphasise, lines, list, multiline, s, initials } from "@/lib/content";
import { TemplateStyle } from "@/lib/template-style";

/**
 * Heritage — transcribed from web-templates/theme-a-heritage.html.
 *
 * The markup mirrors that file element for element, and the stylesheet is the
 * same file's CSS copied verbatim to templates/heritage.css, so the published
 * site matches the design exactly. Every place the source carried a
 * ``data-cms="…"`` attribute now reads the matching CMS key.
 */

const FONTS =
  "https://fonts.googleapis.com/css2?family=Bodoni+Moda:ital,opsz,wght@0,6..96,400;0,6..96,600;0,6..96,700;1,6..96,400&family=Karla:wght@300;400;500;600;700&display=swap";

export function Heritage({ site, page, nav, slot, hero, href = sitePath }: TemplateProps) {
  const { node: heroNode, has, c: hc, hcms, hcmsImage } = heroView(hero);
  const c = site.content;
  const isHome = !page.path;
  const words = pageWords(page);
  // A page with its own blocks replaces the template's designed layout; without
  // any, the template's layout is what the school chose it for.
  const hasSections = (page.sections ?? []).length > 0;

  return (
    <>
      <TemplateStyle template="heritage" fonts={FONTS} />

      <div className="util">
        <div className="wrap">
          <span {...cms("profile.phone")}>{s(c, "profile.phone")}</span>
          <div className="util-right">
            <a href="#">Parent Portal</a>
            <a href="#">Staff Login</a>
            <a href="#">Mandatory Disclosure</a>
          </div>
        </div>
      </div>

      <header className="masthead">
        <div className="wrap">
          <div className="crest" {...cms("profile.crest")}>{s(c, "profile.crest", initials(site.school_name))}</div>
          <div className="lockup">
            <h1 {...cms("profile.name")}>{s(c, "profile.name", site.school_name)}</h1>
            <p {...cms("profile.tagline")}>{s(c, "profile.tagline")}</p>
          </div>
          <div className="masthead-cta">
            <a className="btn" href="#">Prospectus</a>
            <a className="btn btn-solid" href="#">Apply</a>
          </div>
        </div>
      </header>

      <nav className="nav" aria-label="Primary">
        <div className="wrap">
          {nav.map((item) => (
            <Link key={item.path} href={href(item.path)}>
              {item.label}
            </Link>
          ))}
        </div>
      </nav>

      {/* Off the home page the hero gives way to the page's own heading —
          repeating the school's pitch above every notice would bury the page. */}
      {/* A page carrying a hero block replaces this band entirely — the
          renderer hands it over, so the choice lives in one place. */}
      {heroNode ?? (
        <div className="hero">
          <div
            className="hero-photo"
            style={heroImage(heroPhoto(hc))}
            {...hcmsImage("slides.0.image", heroPhoto(hc))}
          />
          <div className="wrap">
            <p className="eyebrow" {...(has ? hcms("eyebrow") : cms("profile.tagline"))}>{has ? s(hc, "eyebrow") : s(c, "profile.tagline")}</p>
            <h2 {...hcms("heading")}>{emphasise(has ? s(hc, "heading", site.school_name) : words.heading)}</h2>
            <p {...hcms("subheading")}>{has ? s(hc, "subheading") : words.sub}</p>
            {has && (
              <div className="hero-actions">
                {list(hc, "buttons").map((b, i) => (
                  <a key={i} className={i === 0 ? "btn btn-solid" : "btn"} href={b.href || "#"}>
                    {b.label}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {slot ?? (hasSections ? <Sections sections={page.sections} /> : isHome ? (
        <>
          {/* The home page's own text first: the designed blocks below come from
              the site's settings and are empty until the school fills them. */}
          {words.body && <PageBody body={words.body} />}
          <Home content={c} />
        </>
      ) : <PageBody body={words.body} />)}

      <footer>
        <div className="wrap">
          <div className="foot-grid">
            <div>
              <h4>{s(c, "profile.name", site.school_name)}</h4>
              <p {...cms("profile.address")}>{multiline(s(c, "profile.address"))}</p>
              {s(c, "profile.affiliation") && (
                <div className="affil" {...cms("profile.affiliation")}>{multiline(s(c, "profile.affiliation"))}</div>
              )}
            </div>
            <div>
              <h4>Quick Links</h4>
              <ul>
                {nav.slice(0, 5).map((item) => (
                  <li key={item.path}>
                    <Link href={href(item.path)}>{item.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Statutory</h4>
              <ul>
                <li><a href="#">Mandatory Disclosure</a></li>
                <li><a href="#">Managing Committee</a></li>
                <li><a href="#">Staff List</a></li>
                <li><a href="#">POSH Committee</a></li>
                <li><a href="#">Grievance Redressal</a></li>
              </ul>
            </div>
            <div>
              <h4>Reach Us</h4>
              <ul>
                {list(c, "profile.contact").map((l, i) => (
                  <li key={i} {...cms("profile.contact", i, "line")}>{l.line}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="foot-bar">
            <span>© {new Date().getFullYear()} {s(c, "profile.name", site.school_name)}</span>
            <span>Powered by Skolar</span>
          </div>
        </div>
      </footer>
    </>
  );
}

/** The source template's hero uses a layered gradient when no photo is set. */
function heroImage(url: string): React.CSSProperties | undefined {
  if (!url) return undefined;
  return {
    backgroundImage: `linear-gradient(115deg,rgba(22,35,63,.88),rgba(58,76,121,.55)),url(${JSON.stringify(url)})`,
    backgroundSize: "cover",
    backgroundPosition: "center",
  };
}

function Home({ content: c }: { content: Record<string, unknown> }) {
  const quickLinks = list(c, "block.quick_links");
  const streams = list(c, "academics.streams");
  const stats = list(c, "block.stats");
  const notices = list(c, "notices.list");
  const admissions = list(c, "block.admission_summary");
  const gallery = list(c, "gallery.featured");

  return (
    <>
      {quickLinks.length > 0 && (
        <div className="desk">
          <div className="wrap">
            {quickLinks.map((q, i) => (
              <a className="desk-item" key={i} href={q.href || "#"}>
                <div className="num" {...cms("block.quick_links", i, "numeral")}>{q.numeral}</div>
                <h3 {...cms("block.quick_links", i, "title")}>{q.title}</h3>
                <p {...cms("block.quick_links", i, "note")}>{q.note}</p>
              </a>
            ))}
          </div>
        </div>
      )}

      {s(c, "principal.pull_quote") && (
        <section className="principal">
          <div className="wrap">
            <div>
              <div className="portrait" style={photo(s(c, "principal.photo"))} {...cmsImage("principal.photo", s(c, "principal.photo"))}>
                {!s(c, "principal.photo") && <span>Principal&apos;s photograph</span>}
              </div>
              <div className="portrait-cap">
                <strong {...cms("principal.name")}>{s(c, "principal.name")}</strong>
                <span {...cms("principal.designation")}>{s(c, "principal.designation")}</span>
              </div>
            </div>
            <div>
              <div className="sec-head" style={{ marginBottom: 28 }}>
                <p className="eyebrow">From the Principal&apos;s desk</p>
              </div>
              <p className="quote" {...cms("principal.pull_quote")}>{s(c, "principal.pull_quote")}</p>
              <div className="quote-body" {...cms("principal.message")}>
                {s(c, "principal.message")
                  .split("\n\n")
                  .map((para, i) => <p key={i}>{para}</p>)}
              </div>
            </div>
          </div>
        </section>
      )}

      {streams.length > 0 && (
        <section>
          <div className="wrap">
            <div className="sec-head">
              <p className="eyebrow">Academics</p>
              <h2 {...cms("academics.heading")}>{s(c, "academics.heading")}</h2>
            </div>
            <div className="streams">
              {streams.map((st, i) => (
                <div className="stream" key={i}>
                  <div className="label" {...cms("academics.streams", i, "label")}>{st.label}</div>
                  <h3 {...cms("academics.streams", i, "title")}>{st.title}</h3>
                  <p {...cms("academics.streams", i, "body")}>{st.body}</p>
                  <ul>
                    {lines({ p: st.points }, "p").map((pt, j) => <li key={j}>{pt}</li>)}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {stats.length > 0 && (
        <div className="ledger">
          <div className="wrap">
            {stats.map((st, i) => (
              <div className="ledger-cell" key={i}>
                <div className="fig" {...cms("block.stats", i, "figure")}>{st.figure}</div>
                <div className="cap" {...cms("block.stats", i, "caption")}>{st.caption}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {(notices.length > 0 || admissions.length > 0) && (
        <section>
          <div className="wrap dual">
            <div>
              <div className="sec-head" style={{ marginBottom: 30 }}>
                <p className="eyebrow">Notice Board</p>
                <h2>Circulars &amp; announcements</h2>
              </div>
              <div>
                {notices.map((n, i) => (
                  <article className="notice" key={i}>
                    <div className="date">
                      <div className="d" {...cms("notices.list", i, "day")}>{n.day}</div>
                      <div className="m" {...cms("notices.list", i, "month")}>{n.month}</div>
                    </div>
                    <div>
                      <h4 {...cms("notices.list", i, "title")}>{n.title}</h4>
                      <p {...cms("notices.list", i, "body")}>{n.body}</p>
                      {n.tag && <span className="tag" {...cms("notices.list", i, "tag")}>{n.tag}</span>}
                    </div>
                  </article>
                ))}
              </div>
            </div>
            {admissions.length > 0 && (
              <div className="panel">
                <h3>Admissions at a glance</h3>
                {admissions.map((r, i) => (
                  <div className="row" key={i}>
                    <dt {...cms("block.admission_summary", i, "label")}>{r.label}</dt>
                    <dd {...cms("block.admission_summary", i, "value")}>{r.value}</dd>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {gallery.length > 0 && (
        <section className="campus">
          <div className="wrap">
            <div className="sec-head">
              <p className="eyebrow">The Campus</p>
              <h2>Our grounds</h2>
            </div>
            <div className="grid-photos">
              {gallery.map((g, i) => (
                <div className="ph" key={i} style={photo(g.image)} {...cmsImage("gallery.featured." + i + ".image", g.image)}>
                  <span {...cms("gallery.featured", i, "caption")}>{g.caption}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  );
}

function photo(url?: string): React.CSSProperties | undefined {
  if (!url) return undefined;
  return { backgroundImage: `url(${JSON.stringify(url)})`, backgroundSize: "cover", backgroundPosition: "center" };
}

function PageBody({ body }: { body: string }) {
  return (
    <section className="campus">
      <div className="wrap">
        <div className="quote-body" style={{ maxWidth: "70ch" }}>
          {body ? body.split("\n\n").map((p, i) => <p key={i}>{p}</p>) : <p>This page has no content yet.</p>}
        </div>
      </div>
    </section>
  );
}
