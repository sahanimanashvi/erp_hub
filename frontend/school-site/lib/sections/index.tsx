import { Carousel } from "./Carousel";
import { Hero } from "./Hero";
import { MapBlock } from "./Map";
import { Popup } from "./Popup";
import { SECTION_CSS } from "./styles";
import { cms, cmsImage, list, multiline, rows, s } from "@/lib/content";

/**
 * Section renderers.
 *
 * A section stores content and a type, never markup, so reordering blocks or
 * switching template never invalidates the other choice.
 *
 * Sections style themselves (see styles.ts) under an `sx-` prefix, taking colour
 * from the school's theme through the `--site-*` custom properties. They do NOT
 * borrow the active template's class names: that was the first attempt and it
 * failed silently — a key-figures block rendered as a bare list under any
 * template that happened not to define `.ledger`/`.rail`/`.facts`.
 *
 * Keys MUST match SECTIONS in backend/erp-service/app/site_sections.py. A
 * palette entry with no renderer here drops onto a page and shows nothing, which
 * is why `Sections` skips unknown types rather than throwing: one bad block
 * should never take a school's public page down.
 */

export type Section = {
  id: string;
  type: string;
  content: Record<string, unknown>;
  visible?: boolean;
};

/** Path prefixes so inline editing can address a field inside a section. */
const k = (sec: Section, field: string) => `sections.${sec.id}.${field}`;
const ki = (sec: Section, field: string, i: number, sub: string) =>
  `sections.${sec.id}.${field}.${i}.${sub}`;

function Head({ sec, eyebrow }: { sec: Section; eyebrow?: string }) {
  const heading = s(sec.content, "heading");
  if (!heading) return null;
  return (
    <div className="sx-head">
      {eyebrow && <p className="sx-eyebrow">{eyebrow}</p>}
      <h2 {...cms(k(sec, "heading"))}>{heading}</h2>
    </div>
  );
}

function RichText({ sec }: { sec: Section }) {
  return (
    <section className="sx">
      <div className="sx-wrap">
        <Head sec={sec} />
        <div className="sx-prose" {...cms(k(sec, "body"))}>
          {s(sec.content, "body").split("\n\n").map((p, i) => <p key={i}>{p}</p>)}
        </div>
      </div>
    </section>
  );
}

function NoticeBoard({ sec }: { sec: Section }) {
  return (
    <section className="sx">
      <div className="sx-wrap">
        <Head sec={sec} eyebrow="Notice board" />
        {list(sec.content, "notices").map((n, i) => (
          <article className="sx-notice" key={i}>
            <div className="sx-date">
              <b {...cms(ki(sec, "notices", i, "day"))}>{n.day}</b>
              <span {...cms(ki(sec, "notices", i, "month"))}>{n.month}</span>
            </div>
            <div>
              <h4 {...cms(ki(sec, "notices", i, "title"))}>{n.title}</h4>
              <p {...cms(ki(sec, "notices", i, "body"))}>{n.body}</p>
              {n.tag && <span className="sx-tag" {...cms(ki(sec, "notices", i, "tag"))}>{n.tag}</span>}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function Table({ sec }: { sec: Section }) {
  const columns = list(sec.content, "columns");
  const body = rows(sec.content, "rows");
  return (
    <section className="sx">
      <div className="sx-wrap">
        <Head sec={sec} />
        {/* The table scrolls itself so a wide fee schedule never forces the whole
            page sideways on a phone. */}
        <div className="sx-table-scroll">
          <table className="sx-table">
            <tbody>
              {columns.length > 0 && (
                <tr>
                  {columns.map((c, j) => (
                    <th key={j} {...cms(ki(sec, "columns", j, "label"))}>{c.label}</th>
                  ))}
                </tr>
              )}
              {body.map((row, i) => (
                <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function Stats({ sec }: { sec: Section }) {
  return (
    <div className="sx sx-stats">
      <div className="sx-wrap">
        {list(sec.content, "figures").map((f, i) => (
          <div className="sx-stat" key={i}>
            <b {...cms(ki(sec, "figures", i, "figure"))}>{f.figure}</b>
            <span {...cms(ki(sec, "figures", i, "caption"))}>{f.caption}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Cards({ sec }: { sec: Section }) {
  return (
    <section className="sx">
      <div className="sx-wrap">
        <Head sec={sec} />
        <div className="sx-cards">
          {list(sec.content, "cards").map((c, i) => (
            <div className="sx-card" key={i}>
              {c.label && (
                <div className="sx-label" {...cms(ki(sec, "cards", i, "label"))}>{c.label}</div>
              )}
              <h3 {...cms(ki(sec, "cards", i, "title"))}>{c.title}</h3>
              <p {...cms(ki(sec, "cards", i, "body"))}>{c.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Gallery({ sec }: { sec: Section }) {
  return (
    <section className="sx">
      <div className="sx-wrap">
        <Head sec={sec} eyebrow="Gallery" />
        <div className="sx-gallery">
          {list(sec.content, "photos").map((p, i) => (
            <div
              className="sx-photo"
              key={i}
              style={p.image ? { backgroundImage: `url(${JSON.stringify(p.image)})` } : undefined}
              {...cmsImage(ki(sec, "photos", i, "image"), p.image)}
            >
              <span {...cms(ki(sec, "photos", i, "caption"))}>{p.caption}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Faq({ sec }: { sec: Section }) {
  return (
    <section className="sx">
      <div className="sx-wrap">
        <Head sec={sec} />
        <div className="sx-faq">
          {list(sec.content, "items").map((it, i) => (
            // <details> rather than JS: expandable, keyboard-accessible and
            // printable with no client bundle at all.
            <details key={i}>
              <summary>
                <span {...cms(ki(sec, "items", i, "question"))}>{it.question}</span>
              </summary>
              <p {...cms(ki(sec, "items", i, "answer"))}>{it.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function Cta({ sec }: { sec: Section }) {
  return (
    <div className="sx-cta">
      <h2 {...cms(k(sec, "heading"))}>{s(sec.content, "heading")}</h2>
      <p {...cms(k(sec, "body"))}>{s(sec.content, "body")}</p>
      <a className="sx-btn" href={s(sec.content, "button_href", "#")}>
        <span {...cms(k(sec, "button_label"))}>
          {s(sec.content, "button_label", "Find out more")}
        </span>
      </a>
    </div>
  );
}

/** YouTube/Vimeo watch links turned into their embed form. */
function embedUrl(raw: string): string {
  const yt = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/.exec(raw);
  if (yt) return `https://www.youtube.com/embed/${yt[1]}`;
  const vim = /vimeo\.com\/(\d+)/.exec(raw);
  if (vim) return `https://player.vimeo.com/video/${vim[1]}`;
  return raw;
}

function Video({ sec }: { sec: Section }) {
  const url = embedUrl(s(sec.content, "url"));
  return (
    <section className="sx">
      <div className="sx-wrap">
        <Head sec={sec} />
        {url ? (
          <div className="sx-video">
            <iframe src={url} title={s(sec.content, "heading", "Video")} allowFullScreen />
          </div>
        ) : (
          <p className="sx-prose">Add a YouTube or Vimeo link to show a video here.</p>
        )}
        {s(sec.content, "caption") && (
          <p className="sx-prose" style={{ marginTop: 12 }} {...cms(k(sec, "caption"))}>
            {s(sec.content, "caption")}
          </p>
        )}
      </div>
    </section>
  );
}

function Contact({ sec }: { sec: Section }) {
  return (
    <section className="sx">
      <div className="sx-wrap sx-contact">
        <div>
          <Head sec={sec} eyebrow="Contact" />
          <div className="sx-prose">
            <p {...cms(k(sec, "address"))}>{multiline(s(sec.content, "address"))}</p>
            <p {...cms(k(sec, "phone"))}>{s(sec.content, "phone")}</p>
            <p {...cms(k(sec, "email"))}>{s(sec.content, "email")}</p>
          </div>
        </div>
        {s(sec.content, "show_form", "yes") === "yes" && (
          <div className="sx-panel">
            <h3>Send an enquiry</h3>
            {/* Not wired yet. The public admission-enquiry endpoint exists
                (/api/erp/admissions/public/enquiry) but posting to it needs the
                school slug and a spam guard, so this renders as an honest
                placeholder rather than silently dropping a parent's message. */}
            <p className="sx-prose" style={{ fontSize: 14 }}>
              Enquiry form coming soon — until then, please call or email.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

const RENDERERS: Record<string, (p: { sec: Section }) => React.JSX.Element> = {
  hero: ({ sec }) => <Hero sec={sec} />,
  rich_text: RichText,
  notice_board: NoticeBoard,
  table: Table,
  stats: Stats,
  cards: Cards,
  gallery: Gallery,
  faq: Faq,
  cta: Cta,
  video: Video,
  contact: Contact,
  map: ({ sec }) => <MapBlock sec={sec} />,
  carousel: ({ sec }) => <Carousel sec={sec} />,
  popup: ({ sec }) => <Popup sec={sec} />,
};

export function Sections({ sections }: { sections: Section[] }) {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: SECTION_CSS }} />
      {sections.map((sec) => {
        if (sec.visible === false) return null;
        const R = RENDERERS[sec.type];
        // Unknown type: skip. A block saved by a newer build should leave a gap,
        // not a 500 on a school's public page.
        if (!R) return null;
        return <R key={sec.id} sec={sec} />;
      })}
    </>
  );
}
