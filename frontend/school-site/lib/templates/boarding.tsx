import Link from "next/link";
import { heroPhoto, heroView, pageWords } from "./hero";
import type { TemplateProps } from "./types";
import { sitePath } from "./links";
import { Sections } from "@/lib/sections";
import { cms, cmsImage, list, multiline, s} from "@/lib/content";
import { TemplateStyle } from "@/lib/template-style";

/** Boarding — transcribed from web-templates/theme-e-boarding.html. */

const FONTS =
  "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600;9..144,700&family=Work+Sans:wght@300;400;500;600;700&display=swap";

export function Boarding({ site, page, nav, slot, hero, href = sitePath }: TemplateProps) {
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
            .map((p, i) => <p className="aside" key={i} style={{ marginBottom: 16 }}>{p}</p>)}
        </div>
      </div>
    </section>
  );
  // A page with its own blocks replaces the template's designed layout; without
  // any, the template's layout is what the school chose it for.
  const hasSections = (page.sections ?? []).length > 0;
  const houses = list(c, "block.houses");
  const pillars = list(c, "block.pillars");
  const schedule = list(c, "block.daily_schedule");
  const stats = list(c, "block.stats");
  const notices = list(c, "notices.list");

  return (
    <>
      <TemplateStyle template="boarding" fonts={FONTS} />

      <header>
        <div className="wrap">
          <Link className="mark" href="/"><i /> <span {...cms("profile.name")}>{s(c, "profile.name", site.school_name)}</span></Link>
          <nav>
            {nav.map((n) => (
              <Link key={n.path} href={href(n.path)}>{n.label}</Link>
            ))}
          </nav>
          <a className="btn btn-line" href="#">Enquire</a>
        </div>
      </header>

      {/* A page carrying a hero block replaces this band entirely — the
          renderer hands it over, so the choice lives in one place. */}
      {heroNode ?? (
        <div className="hero">
          <div className="hero-bg" style={photo(heroPhoto(hc))} {...hcmsImage("slides.0.image", heroPhoto(hc))} />
          <div className="wrap">
            <span className="lbl" {...(has ? hcms("eyebrow") : cms("profile.tagline"))}>{has ? s(hc, "eyebrow") : s(c, "profile.tagline")}</span>
            <h1 className="dsp" {...hcms("heading")}>{has ? s(hc, "heading", site.school_name) : words.heading}</h1>
            <div className="hero-foot">
              <p {...hcms("subheading")}>{has ? s(hc, "subheading") : words.sub}</p>
              {has && (
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                  {list(hc, "buttons").map((b, i) => (
                    <a key={i} className={i === 0 ? "btn" : "btn btn-line"} href={b.href || "#"}>
                      {b.label}
                    </a>
                  ))}
                </div>
              )}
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
          {houses.length > 0 && (
            <div className="houses">
              {houses.slice(0, 4).map((h, i) => (
                <div className={`house h${i + 1}`} key={i}>
                  <span className="lbl">House {["I", "II", "III", "IV"][i]}</span>
                  <div className="nm" {...cms("block.houses", i, "name")}>{h.name}</div>
                  <div className="pt" {...cms("block.houses", i, "motto")}>{h.motto}</div>
                </div>
              ))}
            </div>
          )}

          {pillars.length > 0 && (
            <section>
              <div className="wrap">
                <div className="shead">
                  <h2 className="dsp">Three things we do properly.</h2>
                </div>
                <div className="pillars">
                  {pillars.slice(0, 3).map((p, i) => (
                    <a className="pil" href="#" key={i}>
                      <div
                        className={`pil-bg ${["b-acad", "b-sport", "b-arts"][i] ?? "b-acad"}`}
                        style={photo(p.image)}
                      />
                      <div className="pil-in">
                        <h3 {...cms("block.pillars", i, "title")}>{p.title}</h3>
                        <p {...cms("block.pillars", i, "body")}>{p.body}</p>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            </section>
          )}

          {schedule.length > 0 && (
            <section className="life">
              <div className="wrap">
                <div>
                  <span className="lbl" style={{ color: "var(--sand)" }}>Boarding Life</span>
                  <h2 className="dsp" style={{ marginTop: 18 }}>What a Tuesday actually looks like.</h2>
                  <ul>
                    {schedule.map((sl, i) => (
                      <li key={i}><b {...cms("block.daily_schedule", i, "time")}>{sl.time}</b><span {...cms("block.daily_schedule", i, "title")}>{sl.title}</span></li>
                    ))}
                  </ul>
                </div>
                <div className="rt" style={photo(s(c, "block.house_image"))} {...cmsImage("block.house_image", s(c, "block.house_image"))} />
              </div>
            </section>
          )}

          {stats.length > 0 && (
            <div className="nums">
              <div className="wrap">
                {stats.map((st, i) => (
                  <div className="num" key={i}>
                    <div className="v" {...cms("block.stats", i, "figure")}>{st.figure}</div>
                    <div className="k" {...cms("block.stats", i, "caption")}>{st.caption}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {s(c, "principal.pull_quote") && (
            <section className="head-let">
              <div className="wrap">
                <div className="head-photo" style={photo(s(c, "principal.photo"))} {...cmsImage("principal.photo", s(c, "principal.photo"))} />
                <div>
                  <span className="lbl" style={{ color: "var(--rust)" }}>From the Headmaster</span>
                  <blockquote style={{ marginTop: 22 }} {...cms("principal.pull_quote")}>{s(c, "principal.pull_quote")}</blockquote>
                  <div className="sig">
                    <span {...cms("principal.name")}>{s(c, "principal.name")}</span>
                    <span {...cms("principal.designation")}>{s(c, "principal.designation")}</span>
                  </div>
                </div>
              </div>
            </section>
          )}

          {notices.length > 0 && (
            <section style={{ paddingTop: 0 }}>
              <div className="wrap">
                <div className="shead"><h2 className="dsp">From the estate</h2></div>
                <div className="news">
                  {notices.slice(0, 3).map((n, i) => (
                    <a className={`nw n${i + 1}`} href="#" key={i}>
                      <div className="im" />
                      <div className="bd">
                        <span className="lbl">{n.day} {n.month}{n.tag ? ` · ${n.tag}` : ""}</span>
                        <h4 {...cms("notices.list", i, "title")}>{n.title}</h4>
                        <p {...cms("notices.list", i, "body")}>{n.body}</p>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            </section>
          )}

          {s(c, "block.cta.heading") && (
            <div className="cta">
              <h2 className="dsp" {...cms("block.cta.heading")}>{s(c, "block.cta.heading")}</h2>
              <p {...cms("block.cta.body")}>{s(c, "block.cta.body")}</p>
              <a className="btn" href="#">{s(c, "block.cta.button", "Arrange a Visit")}</a>
            </div>
          )}
        </>
      ) : bodySection}

      <footer>
        <div className="wrap">
          <div className="fg">
            <div>
              <div className="fbig" {...cms("profile.name")}>{s(c, "profile.name", site.school_name)}</div>
              <p style={{ marginTop: 22 }} {...cms("profile.address")}>{multiline(s(c, "profile.address"))}</p>
              <p style={{ marginTop: 12 }}>
                {list(c, "profile.contact").map((l) => l.line).join(" · ")}
              </p>
            </div>
            <div>
              <h4>The School</h4>
              <ul>
                {nav.slice(0, 4).map((n) => (
                  <li key={n.path}><Link href={href(n.path)}>{n.label}</Link></li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Admissions</h4>
              <ul>
                <li><a href="#">Entry Points</a></li>
                <li><a href="#">Fees</a></li>
                <li><a href="#">Scholarships</a></li>
              </ul>
            </div>
            <div>
              <h4>Statutory</h4>
              <ul>
                <li><a href="#">Mandatory Disclosure</a></li>
                <li><a href="#">Safeguarding</a></li>
                <li><a href="#">Managing Committee</a></li>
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
