import Link from "next/link";
import { heroPhoto, heroView, pageWords } from "./hero";
import type { TemplateProps } from "./types";
import { sitePath } from "./links";
import { Sections } from "@/lib/sections";
import { cms, cmsImage, list, multiline, rows, s, initials } from "@/lib/content";
import { TemplateStyle } from "@/lib/template-style";
import { LanguageSwitch } from "./LanguageSwitch";

/**
 * Vidya — transcribed from web-templates/theme-d-vidya-bilingual.html.
 *
 * Bilingual: every headline exists twice, and the stylesheet shows one and hides
 * the other based on `body[data-lang]`. Both languages are always in the markup,
 * which means the switch is instant and a search engine indexes both.
 */

const FONTS =
  "https://fonts.googleapis.com/css2?family=Tiro+Devanagari+Hindi:ital@0;1&family=Mukta:wght@300;400;500;600;700&display=swap";

const TILE_ICONS = ["📝", "💰", "📊", "📄"];

export function Vidya({ site, page, nav, slot, hero, href = sitePath }: TemplateProps) {
  const { node: heroNode, has, c: hc, hcms, hcmsImage } = heroView(hero);
  const c = site.content;
  const isHome = !page.path;
  const words = pageWords(page);
  const bodySection = (
    <section>
      <div className="wrap">
        <div className="board">
          {(words.body || "This page has no content yet.")
            .split("\n\n")
            .map((p, i) => <p key={i} style={{ marginBottom: 14 }}>{p}</p>)}
        </div>
      </div>
    </section>
  );
  // A page with its own blocks replaces the template's designed layout; without
  // any, the template's layout is what the school chose it for.
  const hasSections = (page.sections ?? []).length > 0;
  const quick = list(c, "block.quick_links");
  const notices = list(c, "notices.list");
  const stats = list(c, "block.stats");
  const fees = rows(c, "block.fee_table");
  const gallery = list(c, "gallery.featured");
  const nameHi = s(c, "profile.name_hi", site.school_name);
  const nameEn = s(c, "profile.name_en", site.school_name);

  return (
    <>
      <TemplateStyle template="vidya" fonts={FONTS} />

      <div className="strip">
        <div className="wrap">
          <span {...cms("profile.phone")}>{s(c, "profile.phone")}</span>
          <LanguageSwitch defaultLang={s(c, "site.languages.default", "hi")} />
        </div>
      </div>

      <header className="mast">
        <div className="wrap">
          <div className="emblem" {...cms("profile.crest")}>{s(c, "profile.crest", initials(site.school_name))}</div>
          <div>
            <h1 className="hi only-hi" {...cms("profile.name_hi")}>{nameHi}</h1>
            <h1 className="en only-en" {...cms("profile.name_en")}>{nameEn}</h1>
            <div className="sub">
              <span className="only-hi" {...cms("profile.tagline_hi")}>{s(c, "profile.tagline_hi")}</span>
              <span className="only-en" {...cms("profile.tagline_en")}>{s(c, "profile.tagline_en")}</span>
            </div>
          </div>
          <div className="mast-cta">
            <a className="btn btn-mari" href="#">
              <span className="only-hi">प्रवेश फॉर्म</span>
              <span className="only-en">Admission Form</span>
            </a>
          </div>
        </div>
      </header>

      <nav className="nav">
        <div className="wrap">
          {nav.map((n) => (
            <Link key={n.path} href={href(n.path)}>{n.label}</Link>
          ))}
        </div>
      </nav>

      {/* A page carrying a hero block replaces this band entirely — the
          renderer hands it over, so the choice lives in one place. */}
      {heroNode ?? (
      <div className="hero">
        <div className="hero-bg" style={photo(heroPhoto(hc))} {...hcmsImage("slides.0.image", heroPhoto(hc))} />
        <div className="wrap">
          {has && s(hc, "eyebrow") && <span className="kicker" {...hcms("eyebrow")}>{s(hc, "eyebrow")}</span>}
          {has ? (
            <>
              <h2 className="hi only-hi" {...hcms("heading_hi")}>{s(hc, "heading_hi", nameHi)}</h2>
              <h2 className="only-en" {...hcms("heading_en")}>{s(hc, "heading_en", nameEn)}</h2>
              <p className="only-hi" {...hcms("sub_hi")}>{s(hc, "sub_hi")}</p>
              <p className="only-en" {...hcms("sub_en")}>{s(hc, "sub_en")}</p>
            </>
          ) : (
            <>
              <h2 className="hi">{words.heading}</h2>
              {words.sub && <p>{words.sub}</p>}
            </>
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
          {quick.length > 0 && (
            <div className="tiles">
              <div className="wrap">
                {quick.map((q, i) => (
                  <a className="tile" href={q.href || "#"} key={i}>
                    <div className="ico">{TILE_ICONS[i % TILE_ICONS.length]}</div>
                    <h3 {...cms("block.quick_links", i, "title")}>{q.title}</h3>
                    <p {...cms("block.quick_links", i, "note")}>{q.note}</p>
                  </a>
                ))}
              </div>
            </div>
          )}

          {notices.length > 0 && (
            <section>
              <div className="wrap">
                <div className="board">
                  <h3>
                    <span className="only-hi">सूचना पट्ट</span>
                    <span className="only-en">Notice Board</span>
                  </h3>
                  <div className="slips">
                    {notices.map((n, i) => (
                      <article className="slip" key={i}>
                        <div className="pin" />
                        <div className="dt"><span {...cms("notices.list", i, "day")}>{n.day}</span> <span {...cms("notices.list", i, "month")}>{n.month}</span></div>
                        <h4 className="hi" {...cms("notices.list", i, "title")}>{n.title}</h4>
                        <p {...cms("notices.list", i, "body")}>{n.body}</p>
                      </article>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}

          {s(c, "principal.pull_quote") && (
            <section className="prin">
              <div className="wrap">
                <div className="prin-photo" style={photo(s(c, "principal.photo"))} {...cmsImage("principal.photo", s(c, "principal.photo"))} />
                <div>
                  <div className="shead" style={{ marginBottom: 22 }}>
                    <div className="k">
                      <span className="only-hi">प्रधानाचार्य की कलम से</span>
                      <span className="only-en">From the Principal</span>
                    </div>
                  </div>
                  <blockquote {...cms("principal.pull_quote")}>{s(c, "principal.pull_quote")}</blockquote>
                  <div className="who">
                    <span {...cms("principal.name")}>{s(c, "principal.name")}</span>
                    <span {...cms("principal.designation")}>{s(c, "principal.designation")}</span>
                  </div>
                </div>
              </div>
            </section>
          )}

          {stats.length > 0 && (
            <div className="facts">
              <div className="wrap">
                {stats.map((st, i) => (
                  <div className="fact" key={i}>
                    <div className="n" {...cms("block.stats", i, "figure")}>{st.figure}</div>
                    <div className="l" {...cms("block.stats", i, "caption")}>{st.caption}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {fees.length > 0 && (
            <section>
              <div className="wrap">
                <div className="shead">
                  <div className="k">
                    <span className="only-hi">शुल्क विवरण</span>
                    <span className="only-en">Fee structure</span>
                  </div>
                </div>
                <table className="tbl">
                  <tbody>
                    <tr>
                      <th><span className="only-hi">कक्षा</span><span className="only-en">Class</span></th>
                      <th><span className="only-hi">मासिक शुल्क</span><span className="only-en">Monthly fee</span></th>
                      <th><span className="only-hi">वार्षिक शुल्क</span><span className="only-en">Annual fee</span></th>
                    </tr>
                    {fees.map((row, i) => (
                      <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {gallery.length > 0 && (
            <section style={{ paddingTop: 0 }}>
              <div className="wrap">
                <div className="shead">
                  <div className="k">
                    <span className="only-hi">विद्यालय परिसर</span>
                    <span className="only-en">Our Campus</span>
                  </div>
                </div>
                <div className="gal">
                  {gallery.slice(0, 4).map((g, i) => (
                    <div className={`gi gi${i + 1}`} key={i} style={photo(g.image)} {...cmsImage("gallery.featured." + i + ".image", g.image)} />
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
              <h4><span className="only-hi">{nameHi}</span><span className="only-en">{nameEn}</span></h4>
              <p {...cms("profile.address")}>{multiline(s(c, "profile.address"))}</p>
              {s(c, "profile.affiliation") && (
                <div className="reg" {...cms("profile.affiliation")}>{multiline(s(c, "profile.affiliation"))}</div>
              )}
            </div>
            <div>
              <h4><span className="only-hi">विद्यालय</span><span className="only-en">School</span></h4>
              <ul>
                {nav.slice(0, 4).map((n) => (
                  <li key={n.path}><Link href={href(n.path)}>{n.label}</Link></li>
                ))}
              </ul>
            </div>
            <div>
              <h4><span className="only-hi">संपर्क</span><span className="only-en">Contact</span></h4>
              <ul>
                {list(c, "profile.contact").map((l, i) => <li key={i} {...cms("profile.contact", i, "line")}>{l.line}</li>)}
              </ul>
            </div>
          </div>
          <div className="fbar">
            <span>© {new Date().getFullYear()} {nameEn}</span>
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
