import Link from "next/link";
import { heroPhoto, heroView, pageWords } from "./hero";
import type { TemplateProps } from "./types";
import { sitePath } from "./links";
import { Sections } from "@/lib/sections";
import { cms, cmsImage, emphasise, list, multiline, s} from "@/lib/content";
import { TemplateStyle } from "@/lib/template-style";

/** Modern — transcribed from web-templates/theme-c-modern.html. */

const FONTS =
  "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap";

export function Modern({ site, page, nav, slot, hero, href = sitePath }: TemplateProps) {
  const { node: heroNode, has, c: hc, hcms, hcmsImage } = heroView(hero);
  const c = site.content;
  const isHome = !page.path;
  const words = pageWords(page);
  const bodySection = (
    <section>
      <div className="wrap">
        <div className="head" style={{ display: "block" }}>
          {(words.body || "This page has no content yet.")
            .split("\n\n")
            .map((p, i) => <p className="side" key={i} style={{ marginBottom: 16 }}>{p}</p>)}
        </div>
      </div>
    </section>
  );
  // A page with its own blocks replaces the template's designed layout; without
  // any, the template's layout is what the school chose it for.
  const hasSections = (page.sections ?? []).length > 0;
  const stats = list(c, "block.stats");
  const programmes = list(c, "academics.programmes");
  const unis = list(c, "block.university_placements");
  const notices = list(c, "notices.list");
  const steps = list(c, "block.admission_steps");
  const tiles = list(c, "gallery.featured");

  return (
    <>
      <TemplateStyle template="modern" fonts={FONTS} />

      <header>
        <div className="wrap">
          <Link className="mark" href="/">
            <i /> <span {...cms("profile.name")}>{s(c, "profile.name", site.school_name)}</span>
          </Link>
          <nav>
            {nav.map((n) => (
              <Link key={n.path} href={href(n.path)}>
                {n.label}
              </Link>
            ))}
          </nav>
          <a className="btn" href="#">Apply</a>
        </div>
      </header>

      {/* A page carrying a hero block replaces this band entirely — the
          renderer hands it over, so the choice lives in one place. */}
      {heroNode ?? (
        <div className="hero">
          <div className="wrap">
            <p className="mono" style={{ marginBottom: 26 }} {...(has ? hcms("eyebrow") : cms("profile.tagline"))}>
              {has ? s(hc, "eyebrow") : s(c, "profile.tagline")}
            </p>
            <h1 {...hcms("heading")}>{emphasise(has ? s(hc, "heading", site.school_name) : words.heading)}</h1>
            <div className="hero-meta">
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
            <div className="hero-vis" style={photo(heroPhoto(hc))} {...hcmsImage("slides.0.image", heroPhoto(hc))}>
              {!heroPhoto(hc) && <span>Campus hero image</span>}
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
          {stats.length > 0 && (
            <div className="rail">
              <div className="wrap">
                {stats.map((st, i) => (
                  <div className="rail-cell" key={i}>
                    <div className="v"><em {...cms("block.stats", i, "figure")}>{st.figure}</em></div>
                    <div className="k mono" {...cms("block.stats", i, "caption")}>{st.caption}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {programmes.length > 0 && (
            <section>
              <div className="wrap">
                <div className="head">
                  <h2 {...cms("academics.heading")}>{s(c, "academics.heading")}</h2>
                </div>
                <div className="cards">
                  {programmes.map((p, i) => (
                    <div className="card" key={i}>
                      <div className="yrs" {...cms("academics.programmes", i, "label")}>{p.label}</div>
                      <h3 {...cms("academics.programmes", i, "title")}>{p.title}</h3>
                      <p {...cms("academics.programmes", i, "body")}>{p.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {unis.length > 0 && (
            <div className="dark">
              <div className="dark-in">
                <p className="mono" style={{ color: "#8A8C93", marginBottom: 24 }}>Outcomes</p>
                <h2>Where they went, <mark>all of them</mark>, not just the top ten.</h2>
                <div className="uni">
                  {unis.map((u, i) => (
                    <div key={i}>
                      <div className="nm" {...cms("block.university_placements", i, "university")}>{u.university}</div>
                      <div className="ct" {...cms("block.university_placements", i, "detail")}>{u.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <section>
            <div className="wrap two">
              {notices.length > 0 && (
              <div>
                <p className="mono" style={{ marginBottom: 16 }}>Newsroom</p>
                <h2 style={{ fontSize: 38, marginBottom: 36 }}>Latest from campus</h2>
                <div>
                  {notices.map((n, i) => (
                    <a className="row-n" href="#" key={i}>
                      <span className="mono"><span {...cms("notices.list", i, "day")}>{n.day}</span> <span {...cms("notices.list", i, "month")}>{n.month}</span></span>
                      <div>
                        <h4 {...cms("notices.list", i, "title")}>{n.title}</h4>
                        <p {...cms("notices.list", i, "body")}>{n.body}</p>
                      </div>
                      <span className="arrow">→</span>
                    </a>
                  ))}
                </div>
              </div>
              )}
              {steps.length > 0 && (
                <div className="side-panel">
                  <p className="mono" style={{ color: "var(--lime)", marginBottom: 14 }}>Admissions</p>
                  <h3 style={{ marginBottom: 22 }}>How to apply</h3>
                  {steps.map((st, i) => (
                    <div className="step" key={i}>
                      <b {...cms("block.admission_steps", i, "step")}>{st.step}</b>
                      <p><strong {...cms("block.admission_steps", i, "title")}>{st.title}</strong><span {...cms("block.admission_steps", i, "body")}>{st.body}</span></p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {tiles.length > 0 && (
            <section style={{ paddingTop: 0 }}>
              <div className="wrap">
                <div className="head"><h2>Our campus</h2></div>
                <div className="tiles">
                  {tiles.map((t, i) => (
                    <div className="tile" key={i} style={photo(t.image)} {...cmsImage("gallery.featured." + i + ".image", t.image)}><span {...cms("gallery.featured", i, "caption")}>{t.caption}</span></div>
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
              <div className="fbig" {...cms("profile.name")}>{s(c, "profile.name", site.school_name)}</div>
              <p style={{ marginTop: 22, color: "var(--ink-2)" }} {...cms("profile.address")}>
                {multiline(s(c, "profile.address"))}
              </p>
              <p style={{ marginTop: 12 }}>
                {list(c, "profile.contact").map((l) => l.line).join(" · ")}
              </p>
            </div>
            <div>
              <h4>Pages</h4>
              <ul>
                {nav.slice(0, 4).map((n) => (
                  <li key={n.path}>
                    <Link href={href(n.path)}>{n.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Admissions</h4>
              <ul>
                <li><a href="#">How to Apply</a></li>
                <li><a href="#">Fee Schedule</a></li>
                <li><a href="#">Visit Campus</a></li>
              </ul>
            </div>
            <div>
              <h4>About</h4>
              <ul>
                <li><a href="#">Leadership</a></li>
                <li><a href="#">Faculty</a></li>
                <li><a href="#">Careers</a></li>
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
