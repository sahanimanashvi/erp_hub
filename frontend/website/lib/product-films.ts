/**
 * The films: a product shown working, rather than described.
 *
 * One entry per product that has one, keyed by the slug in products-v3.ts, so
 * /products/<slug> shows a film exactly when a film exists and no page has to
 * know which. The Smart Board's film is also what /features/smart-board shows.
 *
 * Where they are served from: empty MEDIA means /public, which is where they
 * are now. Set NEXT_PUBLIC_MEDIA_BASE_URL at build time — an object store or a
 * CDN — and every film comes from there instead, at which point the megabytes
 * can leave the repository. It has to be a public, stable URL: a presigned one
 * expires and a marketing page outlives any expiry.
 *
 * The posters stay local whichever way that points. They are the first thing a
 * visitor sees, they are tens of kilobytes, and Next serves them with its own
 * caching headers.
 */
const MEDIA = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? "").replace(/\/$/, "");

/** One encoding of a film, with the frame a visitor sees before pressing play. */
export type Cut = { src: string; poster: string; posterSmall: string };

export type Film = {
  heading: string;
  blurb: string;
  /** The film's own chapter cards, in its order — not a claim beyond it. */
  chapters: string[];
  /** A laptop, or a tablet held sideways. Every film has this one. */
  wide: Cut;
  /** Phones and upright tablets, where a 16:9 film is a letterboxed strip.
   *  Without it the wide cut plays everywhere and the frame stays 16:9. */
  tall?: Cut;
};

export const films = {
  master: {
    heading: "Walk up and start writing.",
    blurb:
      "A minute on the Smart Board — pens that feel like ink, a board that turns itself into notes, and the register taken in a tap.",
    chapters: [
      "Whiteboard",
      "Shapes",
      "3D Maths",
      "AI Notes",
      "Look up",
      "Web search",
      "Split view",
      "Classroom tools",
      "Attendance",
      "Study material",
    ],
    wide: {
      src: `${MEDIA}/smart-board-promo.mp4`,
      poster: "/smart-board-poster-1920.webp",
      posterSmall: "/smart-board-poster-960.webp",
    },
    // 57s and eight chapters against the wide cut's 71 and ten: it drops AI
    // Notes and Look up. A different edit, not the same film reframed.
    tall: {
      src: `${MEDIA}/smart-board-promo-portrait.mp4`,
      poster: "/smart-board-poster-portrait-1080.webp",
      posterSmall: "/smart-board-poster-portrait-540.webp",
    },
  },

  erp: {
    heading: "The whole school, in a minute and a bit.",
    blurb:
      "A walkthrough of the ERP as it runs — signing in by role, the principal's morning dashboard, and the AI that watches the things nobody has time to watch.",
    chapters: [
      "Secure role login",
      "Principal dashboard",
      "AI chat bot",
      "Student assessments",
      "Leave approvals",
      "Early warning system",
      "AI powered timetable",
      "AI website builder",
    ],
    wide: {
      src: `${MEDIA}/erp-walkthrough.mp4`,
      poster: "/erp-walkthrough-poster-1920.webp",
      posterSmall: "/erp-walkthrough-poster-960.webp",
    },
    // No vertical cut of this one yet, so the wide cut plays on a phone too.
  },

  labs: {
    heading: "Real experiments, right in the browser.",
    blurb:
      "Wire a circuit and watch the meters move, build a titration by hand, turn the apparatus round in 3D — every NCERT practical, simulated and marked.",
    chapters: [
      "Every subject",
      "Circuit workbench",
      "Live simulation",
      "Formulas at work",
      "Benches in 3D",
      "From Class 6",
      "Titration bench",
      "Live chemistry",
      "Real consequences",
      "AI assistant",
      "For teachers",
    ],
    wide: {
      src: `${MEDIA}/ai-lab-walkthrough.mp4`,
      poster: "/ai-lab-poster-1920.webp",
      posterSmall: "/ai-lab-poster-960.webp",
    },
    // No vertical cut of this one either.
  },
} satisfies Record<string, Film>;

export const filmFor = (slug: string): Film | null => (films as Record<string, Film>)[slug] ?? null;
