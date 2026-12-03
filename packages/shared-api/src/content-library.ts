/**
 * The shared content library: one syllabus index and one set of notes, held in
 * the platform's content bank and served to every school.
 *
 * It is not a school's own material. What a teacher uploads for their class is
 * a CourseMaterial, lives in that school's database and is theirs; what is here
 * was uploaded once by the platform (the NCERT chapter, a board's notes) and is
 * read by every school that teaches that board, so no school enters it twice.
 */

/** An examination board the bank covers. */
export interface LibraryBoard {
  code: string;            // "cbse" — joins to a school's `board`
  name: string;
  kind: "school" | "exam"; // exam: NEET, JEE
  aliases: string[];
}

/** A subject as one board teaches it in one class. */
export interface LibrarySubject {
  offering: string;        // "cbse.10.math"
  subject: string;         // "math"
  title: string;
  languages: string[];
  chapters: number;
}

export interface LibraryTopic {
  code: string;
  position: number;
  title: string;
}

export interface LibraryChapter {
  id: string;
  code: string;
  /** The chapter number as printed. Display only — the code is the identity. */
  position: number;
  title: string;
  summary: string | null;
  /** Board-exam marks, where the board publishes them. */
  weightage: number | null;
  periods: number | null;
  session: string;
  topics: LibraryTopic[];
}

/** One subject's whole index — the thing a school no longer types in each year. */
export interface LibrarySyllabus {
  offering: string;
  board: { code: string; name: string };
  class_level: number;
  subject: string;
  chapters: LibraryChapter[];
}

export type LibraryResourceKind =
  | "notes" | "textbook" | "syllabus" | "worksheet" | "sample_paper" | "solution" | "other";

export type LibrarySource = "ncert" | "cbse" | "icse" | "state" | "skolar" | "other";

/** Who a file is for. A student is never served the teacher's copy. */
export type LibraryAudience = "student" | "teacher" | "both";

/** An uploaded file in the bank. The bytes come from the download route. */
export interface LibraryFile {
  id: string;
  title: string;
  description: string | null;
  lang: string;
  kind: LibraryResourceKind;
  source: LibrarySource;
  audience: LibraryAudience;
  mime: string;
  size_bytes: number;
  file_name: string;
  chapter: { id: string; code: string; title: string } | null;
  created_at: string;
}

/** A written notes item: Markdown-lite sections, with LaTeX in $…$. */
export interface LibraryNote {
  id: string;
  lang: string;
  status: string;
  updated_at: string;
  body: {
    title?: string;
    sections?: Array<{ heading: string; body: string }>;
    key_points?: string[];
    definitions?: Array<{ term: string; meaning: string }>;
    formulas?: Array<{ name: string; latex: string; where?: string }>;
  };
}

export interface LibraryChapterContent {
  offering: string;
  chapter_id: string | null;
  notes: LibraryNote[];
  files: LibraryFile[];
}

/** A row on the operator's upload screen; retired files are listed too. */
export interface LibraryAdminFile {
  id: string;
  offering: string;
  title: string;
  kind: LibraryResourceKind;
  source: LibrarySource;
  audience: LibraryAudience;
  lang: string;
  mime: string;
  size_bytes: number;
  file_name: string;
  status: "draft" | "published" | "retired";
  chapter_code: string | null;
  created_at: string;
}

export const LIBRARY_KIND_LABEL: Record<LibraryResourceKind, string> = {
  notes: "Notes",
  textbook: "Textbook",
  syllabus: "Syllabus",
  worksheet: "Worksheet",
  sample_paper: "Sample paper",
  solution: "Solutions",
  other: "Other",
};

export const LIBRARY_SOURCE_LABEL: Record<LibrarySource, string> = {
  ncert: "NCERT",
  cbse: "CBSE",
  icse: "ICSE",
  state: "State board",
  skolar: "Skolar",
  other: "Other",
};

/** A school subject, and which bank offering it was mapped to (if any). */
export interface ContextSubject {
  id: string;
  name: string;
  code: string;
  offering: string | null;
  /** The caller's own sections for this subject. Only for a teacher. */
  sections?: Array<{ id: string; name: string }>;
  /** Why it is in scope. Only for a teacher. */
  via?: "assignment" | "timetable" | "class_teacher";
}

export interface ContextClass {
  id: string;
  name: string;
  /** The school's own class sequence. NOT the grade: a school with pre-primary
   *  years has Class 1 at level 4. Use `class_level` against the bank. */
  level: number;
  /** The academic grade 1-12, or null when the class name doesn't say one. */
  class_level?: number | null;
  subjects: ContextSubject[];
}

/**
 * What the signed-in caller may read from the bank: the school's board, and
 * their own classes with each subject's mapping. A student gets the one class
 * they are in, a teacher the classes they teach, a principal all of them.
 */
export interface ContentContext {
  board: string | null;
  classes: ContextClass[];
}

/** One school subject on the mapping screen: what it is now, and what it looks like. */
export interface SuggestedSubject {
  id: string;
  name: string;
  code: string;
  offering: string | null;
  subject: string | null;
  /** What `offering` and `subject` resolve to for this class. */
  resolved: string | null;
  /** Mapped to something the bank no longer serves. */
  stale: boolean;
  suggested: {
    offering: string | null;
    subject: string | null;
    title: string | null;
    chapters: number | null;
    /** "exact" matched an alias and is safe to apply; "fuzzy" is a guess to confirm. */
    confidence: "exact" | "fuzzy" | null;
  } | null;
  /** Why there is no suggestion: unknown_subject, not_offered, unknown_board. */
  reason: string | null;
}

export interface SuggestedClass {
  id: string;
  name: string;
  level: number;
  class_level: number | null;
  subjects: SuggestedSubject[];
}

/** Every subject in the school with the bank offering it probably is. */
export interface ContentSuggestions {
  board: string | null;
  bank: { available: boolean; reason: string | null; board_known: boolean };
  counts: { subjects: number; mapped: number; suggested: number };
  classes: SuggestedClass[];
  /** Subjects set up for the whole school; these carry a bank subject, not an offering. */
  school_wide: SuggestedSubject[];
}

/** One row of a bulk mapping save. A school-wide subject sets `subject`, a per-class one `offering`. */
export interface SubjectMapping {
  subject_id: string;
  offering?: string;
  subject?: string;
}
