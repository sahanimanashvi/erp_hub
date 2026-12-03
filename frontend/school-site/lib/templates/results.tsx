import Link from "next/link";
import { heroPhoto, heroView, pageWords } from "./hero";
import type { TemplateProps } from "./types";
import { sitePath } from "./links";
import { Sections } from "@/lib/sections";
import { cms, cmsImage, emphasise, list, multiline, rows, s, initials } from "@/lib/content";
import { TemplateStyle } from "@/lib/template-style";

/** Results — transcribed from web-templates/theme-f-results.html. */

const FONTS =
  "https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=Sora:wght@600;700;800&display=swap";

export function Results({ site, page, nav, slot, hero, href = sitePath }: TemplateProps) {
  const { node: heroNode, has, c: hc, hcms, hcmsImage } = heroView(hero);
  const c = site.content;
  const isHome = !page.path;
  const words = pageWords(page);
  const bodySection = (
    <section>
      <div className="wrap">
        <div className="shead" style={{ display: "block" }}>
          {(words.body || "This page has no content yet.")
            .split("\n\n")
            .map((p, i) => <p key={i} style={{ marginBottom: 16 }}>{p}</p>)}
        </div>
      </div>
    </section>
  );
  // A page with its own blocks replaces the template's designed layout; without
  // any, the template's layout is what the school chose it for.
  const hasSections = (page.sections ?? []).length > 0;
  const stats = list(c, "block.stats");
  const toppers = list(c, "block.toppers");
  const table = rows(c, "block.results_table");
  const tracks = list(c, "academics.programmes");
  const why = list(c, "block.differentiators");
  const notices = list(c, "notices.list");
  const gallery = list(c, "gallery.featured");
  const ticker = s(c, "site.ticker");

  return (
    <>
      <TemplateStyle template="results" fonts={FONTS} />

      {ticker && (
        <div className="ticker">
          <div className="wrap">
            <span className="tag">Latest</span>
            <div className="scroll">
              {/* Doubled so the marquee has no visible gap when it wraps. */}
              <span><span {...cms("site.ticker")}>{ticker}</span>&nbsp;&nbsp;·&nbsp;&nbsp;{ticker}&nbsp;&nbsp;·&nbsp;&nbsp;</span>
            </div>
          </div>
        </div>
      )}

      <header>
        <div className="wrap">
          <Link className="mark" href="/">
            <i>{s(c, "profile.crest", initials(site.school_name))}</i>
            <span>
              <b {...cms("profile.name")}>{s(c, "profile.name", site.school_name)}</b>
              <small {...cms("profile.tagline")}>{s(c, "profile.tagline")}</small>
            </span>
          </Link>
          <nav>
            {nav.map((n) => (
              <Link key={n.path} href={href(n.path)}>{n.label}</Link>
            ))}
          </nav>
          <a className="btn" href="#">Apply Now</a>
        </div>
      </header>

      {/* A page carrying a hero block replaces this band entirely — the
          renderer hands it over, so the choice lives in one place. */}
      {heroNode ?? (
        <div className="hero">
          <div className="hero-img" style={photo(heroPhoto(hc))} {...hcmsImage("slides.0.image", heroPhoto(hc))} />
          <div className="wrap">
            {has && s(hc, "eyebrow") && (
              <span className="flag"><i /><span {...hcms("eyebrow")}>{s(hc, "eyebrow")}</span></span>
            )}
            <h1 {...hcms("heading")}>{emphasise(has ? s(hc, "heading", site.school_name) : words.heading)}</h1>
            <p {...hcms("subheading")}>{has ? s(hc, "subheading") : words.sub}</p>
            {has && (
              <div className="hero-btns">
                {list(hc, "buttons").map((b, i) => (
                  <a key={i} className={i === 0 ? "btn" : "btn btn-out"} href={b.href || "#"}>
                    {b.label}
                  </a>
                ))}
              </div>
            )}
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
          {stats.length > 0 && (
            <div className="rbar">
              <div className="wrap">
                {stats.map((st, i) => (
                  <div className="rb" key={i}>
                    <div className="v"><em {...cms("block.stats", i, "figure")}>{st.figure}</em></div>
                    <div className="k" {...cms("block.stats", i, "caption")}>{st.caption}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {toppers.length > 0 && (
            <section>
              <div className="wrap">
                <div className="shead">
                  <span className="kick">Our students</span>
                  <h2>Our toppers, with their real marks.</h2>
                </div>
                <div className="toppers">
                  {toppers.map((t, i) => (
                    <div className="top" key={i}>
                      <div className={`ph p${(i % 5) + 1}`} style={photo(t.image)}>
                        <span className="rank" {...cms("block.toppers", i, "rank")}>{t.rank}</span>
                      </div>
                      <div className="bd">
                        <div className="nm" {...cms("block.toppers", i, "name")}>{t.name}</div>
                        <div className="ex" {...cms("block.toppers", i, "exam")}>{t.exam}</div>
                        <div className="sc" {...cms("block.toppers", i, "score")}>{t.score}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {table.length > 0 && (
            <section style={{ paddingTop: 0 }}>
              <div className="wrap">
                <div className="shead">
                  <span className="kick">Track record</span>
                  <h2>The full picture, not just the best year.</h2>
                </div>
                <div className="rtable">
                  <table>
                    <tbody>
                      {table.map((row, i) => (
                        <tr key={i}>
                          {row.map((cell, j) =>
                            i === 0 ? <th key={j}>{cell}</th> : <td key={j}>{cell}</td>,
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {tracks.length > 0 && (
            <section style={{ paddingTop: 0 }}>
              <div className="wrap">
                <div className="shead">
                  <span className="kick">Programmes</span>
                  <h2 {...cms("academics.heading")}>{s(c, "academics.heading")}</h2>
                </div>
                <div className="progs">
                  {tracks.map((t, i) => (
                    <div className={`pg b${(i % 3) + 1}`} key={i}>
                      <div className="bar" />
                      <div className="bd">
                        <h3 {...cms("academics.programmes", i, "title")}>{t.title}</h3>
                        <div className="for" {...cms("academics.programmes", i, "label")}>{t.label}</div>
                        <p {...cms("academics.programmes", i, "body")}>{t.body}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {why.length > 0 && (
            <div className="why">
              <div className="why-in">
                <div className="why-txt">
                  <span className="kick" style={{ background: "rgba(255,107,24,.2)", color: "#FFB98A" }}>
                    Why parents choose us
                  </span>
                  <h2 style={{ marginTop: 18 }}>What a coaching centre cannot do.</h2>
                  <ul>
                    {why.map((w, i) => (
                      <li key={i}>
                        <b>{String(i + 1).padStart(2, "0")}</b>
                        <div><strong {...cms("block.differentiators", i, "title")}>{w.title}</strong><span {...cms("block.differentiators", i, "body")}>{w.body}</span></div>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="why-img" style={photo(s(c, "block.why_image"))} {...cmsImage("block.why_image", s(c, "block.why_image"))} />
              </div>
            </div>
          )}

          <section>
            <div className="wrap two">
              {s(c, "principal.pull_quote") && (
                <div className="pcard">
                  <div className="im" style={photo(s(c, "principal.photo"))} {...cmsImage("principal.photo", s(c, "principal.photo"))} />
                  <div className="bd">
                    <span className="kick">From the Principal</span>
                    <blockquote style={{ marginTop: 14 }} {...cms("principal.pull_quote")}>{s(c, "principal.pull_quote")}</blockquote>
                    <div className="who">
                      <span {...cms("principal.name")}>{s(c, "principal.name")}</span>
                      <span {...cms("principal.designation")}>{s(c, "principal.designation")}</span>
                    </div>
                  </div>
                </div>
              )}
              {notices.length > 0 && <div className="nlist">
                {notices.map((n, i) => (
                  <div className="nrow" key={i}>
                    <span className="dt"><span {...cms("notices.list", i, "day")}>{n.day}</span> <span {...cms("notices.list", i, "month")}>{n.month}</span></span>
                    <div><h4 {...cms("notices.list", i, "title")}>{n.title}</h4><p {...cms("notices.list", i, "body")}>{n.body}</p></div>
                  </div>
                ))}
              </div>}
            </div>
          </section>

          {gallery.length > 0 && (
            <section style={{ paddingTop: 0 }}>
              <div className="wrap">
                <div className="shead">
                  <span className="kick">Campus</span>
                  <h2>Where they actually spend the day</h2>
                </div>
                <div className="gal">
                  {gallery.slice(0, 3).map((g, i) => (
                    <div className={`gc g${i + 1}`} key={i} style={photo(g.image)} {...cmsImage("gallery.featured." + i + ".image", g.image)} />
                  ))}
                </div>
              </div>
            </section>
          )}
        </>
      ) : bodySection}

      <footer>
        <div className="wrap">
          <div className="fg">
            <div>
              <h4 {...cms("profile.name")}>{s(c, "profile.name", site.school_name)}</h4>
              <p {...cms("profile.address")}>{multiline(s(c, "profile.address"))}</p>
              <p style={{ marginTop: 12 }}>
                {list(c, "profile.contact").map((l) => l.line).join(" · ")}
              </p>
            </div>
            <div>
              <h4>Pages</h4>
              <ul>
                {nav.slice(0, 4).map((n) => (
                  <li key={n.path}><Link href={href(n.path)}>{n.label}</Link></li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Admissions</h4>
              <ul>
                <li><a href="#">How to Apply</a></li>
                <li><a href="#">Admission Test</a></li>
                <li><a href="#">Fee Structure</a></li>
              </ul>
            </div>
            <div>
              <h4>Statutory</h4>
              <ul>
                <li><a href="#">Mandatory Disclosure</a></li>
                <li><a href="#">Managing Committee</a></li>
                <li><a href="#">Grievance Redressal</a></li>
              </ul>
            </div>
          </div>
          <div className="fbar">
            <span {...cms("profile.affiliation")}>{s(c, "profile.affiliation")}</span>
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
