/**
 * The website form, and how it reaches the editor.
 *
 * One shape, written in three places and read in one: the form fills it in, the
 * editor hands it over, the assistant builds from it. It is deliberately flat
 * and deliberately all-optional — a principal who types their school's name and
 * presses Build gets a website built from their school's name, and every other
 * answer only makes it better.
 *
 * Nothing here is stored on the server. The brief is a briefing: it is read
 * once, at the start of the build, and after that the site itself is the record
 * of what was asked for.
 */

/** One photograph the principal chose, once it is in the media library. */
export type BriefPhoto = {
  /** What an <img src> points at — the library URL, not a blob. */
  url: string;
  /** What they said it shows. This is what the assistant reads to place it. */
  caption: string;
};

export type SiteBrief = {
  // Who the school is.
  school_name: string;
  tagline: string;
  board: string;
  grades: string;
  established: string;
  about: string;
  strengths: string;

  // How a parent reaches them.
  address: string;
  phone: string;
  email: string;
  timings: string;
  admissions: string;

  /** The website they already have. Blank means there is none to read. */
  existing_url: string;

  // What they want built, and how it should look.
  pages: string[];
  extra_pages: string;
  style: string;
  colours: string;
  notes: string;

  photos: BriefPhoto[];
};

/**
 * The pages a school site has, in the order they belong in a nav.
 *
 * Offered as a checklist rather than asked as "which pages do you want?"
 * because a principal knows their school, not what a website is made of — and
 * a list they can tick is also a list that tells them what they are missing.
 * The first four are ticked to start with: that is a school website.
 */
export const PAGE_CHOICES = [
  "Home",
  "About Us",
  "Admissions",
  "Contact Us",
  "Academics",
  "Faculty",
  "Facilities",
  "Photo Gallery",
  "Fee Structure",
  "News & Notices",
  "Achievements",
  "Transport",
  "Alumni",
  "Careers",
  "Mandatory Disclosure",
] as const;

export const DEFAULT_PAGES = ["Home", "About Us", "Admissions", "Contact Us"];

/** The four looks worth offering. Read by the model as prose, so they read as prose. */
export const STYLE_CHOICES = [
  { key: "Warm and traditional", hint: "Deep colours, serif headings, a settled old-school feel" },
  { key: "Clean and modern", hint: "Lots of white space, crisp type, big photographs" },
  { key: "Bright and friendly", hint: "Colourful and welcoming — suits primary schools" },
  { key: "Formal and academic", hint: "Restrained and serious — suits senior schools and colleges" },
] as const;

export function emptyBrief(schoolName = ""): SiteBrief {
  return {
    school_name: schoolName,
    tagline: "",
    board: "",
    grades: "",
    established: "",
    about: "",
    strengths: "",
    address: "",
    phone: "",
    email: "",
    timings: "",
    admissions: "",
    existing_url: "",
    pages: [...DEFAULT_PAGES],
    extra_pages: "",
    style: "",
    colours: "",
    notes: "",
    photos: [],
  };
}

/**
 * Anything with a dot and no space in it.
 *
 * The server does the real checking — it has to resolve the host anyway to
 * refuse private addresses — and a strict pattern here would only reject valid
 * addresses this side cannot foresee.
 */
export const LOOKS_LIKE_A_SITE = /^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i;

/** `https://www.x.edu.in/` → `x.edu.in/`: what the reader wants, and what a principal typed. */
export function tidyUrl(raw: string): string {
  return raw.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

// The handoff between the form and the editor.
//
// sessionStorage rather than the query string: a brief is a page of answers and
// a list of photographs, which does not belong in a URL, and it must not
// survive a reload — the editor takes it once and the build starts once. A
// principal who reloads mid-build should watch the build, not start a second
// one.
const KEY = "skolar.site-brief";

/**
 * What the last `takeBrief` found, if it has been called on this page load.
 *
 * The read has to be idempotent. React's development double-render calls a
 * useState initializer twice, and a `takeBrief` that cleared the store on the
 * first call would hand the second one `null` — the editor would open with no
 * brief and quietly build nothing. Memoising makes every call in a page load
 * return the same answer; a reload gets `null`, which is the point, because the
 * build has already started.
 */
let taken: SiteBrief | null | undefined;

export function stashBrief(brief: SiteBrief): void {
  taken = undefined;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(brief));
  } catch {
    /* private mode, or a full store: the editor simply opens without a brief */
  }
}

/** Read the brief and consume it — after a reload there is nothing to read. */
export function takeBrief(): SiteBrief | null {
  if (taken !== undefined) return taken;
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    taken = raw ? (JSON.parse(raw) as SiteBrief) : null;
  } catch {
    // No sessionStorage at all — a server render, or a locked-down browser.
    taken = null;
  }
  return taken;
}
