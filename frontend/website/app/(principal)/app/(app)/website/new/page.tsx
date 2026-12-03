"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "@principal/link";
import { useRouter } from "@principal/navigation";
import {
  ArrowLeft, ArrowRight, Check, Clock, Globe, ImagePlus, Loader2, Phone,
  School, Sparkles, TriangleAlert, X,
} from "lucide-react";
import { api } from "@skolar/api";
import { Badge, Button, Card, PageHeader } from "@principal/components/ui";
import { useAuth } from "@principal/lib/auth";
import {
  DEFAULT_PAGES, LOOKS_LIKE_A_SITE, PAGE_CHOICES, STYLE_CHOICES,
  type BriefPhoto, type SiteBrief, emptyBrief, stashBrief, tidyUrl,
} from "@principal/lib/site-brief";

/**
 * "Build my website" — the form the whole module starts from.
 *
 * This used to be a single box asking for the address of the school's old
 * website, on the assumption that the old site was the brief. It was, for the
 * schools that had one worth reading. For everyone else — a new school, a
 * school whose site is a JavaScript shell with no text in it, a school whose
 * site is four years out of date — the assistant was left building from
 * nothing, which is the one thing it is forbidden to do: it may not invent a
 * fact about a school, so with no facts it writes a shell.
 *
 * So the address became one question among many. The form asks what a designer
 * would ask in the first meeting — who you are, how a parent reaches you, what
 * pages you want, what it should look like, and which photographs are yours to
 * use — and the old website, if there is one, is read as *evidence* on top of
 * that rather than in place of it.
 *
 * Five short steps rather than one long page, because the answers come from
 * different places: the school's own description, the office's phone number,
 * the photo folder. A principal can get through step one, go and find the
 * prospectus, and come back. Only the name is required — every other blank is
 * a thing the assistant will mark as a placeholder and tell them about, which
 * is far better than a form nobody finishes.
 */

type Picked = {
  id: string;
  file: File;
  /** An object URL for the thumbnail. Revoked when the card goes. */
  preview: string;
  caption: string;
  /** Where it landed in the media library, once it has been uploaded. */
  url?: string;
};

const STEPS = [
  { key: "school", title: "Your school", icon: School },
  { key: "contact", title: "Contact", icon: Phone },
  { key: "existing", title: "Current website", icon: Globe },
  { key: "photos", title: "Photographs", icon: ImagePlus },
  { key: "site", title: "Your new site", icon: Sparkles },
] as const;

export default function BuildWebsitePage() {
  const router = useRouter();
  const { activeSchool } = useAuth();

  const [brief, setBrief] = useState<SiteBrief>(() => emptyBrief());
  const [picked, setPicked] = useState<Picked[]>([]);
  const [step, setStep] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [uploaded, setUploaded] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  // The school's registered name, once auth has it. Only as a default: a school
  // registered as "ST XAVIERS HS" wants "St Xavier's High School" on its
  // website, and this is the field where they say so.
  const registered = activeSchool?.school_name ?? "";
  useEffect(() => {
    setBrief((b) => (b.school_name || !registered ? b : { ...b, school_name: registered }));
  }, [registered]);

  const set = useCallback(
    <K extends keyof SiteBrief>(key: K, value: SiteBrief[K]) => {
      setBrief((b) => ({ ...b, [key]: value }));
      setProblem(null);
    },
    [],
  );

  const addFiles = useCallback((files: FileList | File[] | null) => {
    const images = Array.from(files ?? []).filter((f) => f.type.startsWith("image/"));
    if (!images.length) return;
    setPicked((list) => [
      ...list,
      ...images.map((file) => ({
        id: `${file.name}:${file.size}:${Math.random().toString(36).slice(2)}`,
        file,
        preview: URL.createObjectURL(file),
        caption: "",
      })),
    ]);
  }, []);

  const drop = useCallback((id: string) => {
    setPicked((list) => {
      const gone = list.find((p) => p.id === id);
      if (gone) URL.revokeObjectURL(gone.preview);
      return list.filter((p) => p.id !== id);
    });
  }, []);

  // Object URLs outlive the component unless they are let go of. Released on
  // the way out only — through a ref, because a cleanup that depended on
  // `picked` would revoke every thumbnail the moment a sixth photograph was
  // added, and the five already on screen would go blank.
  const pickedRef = useRef<Picked[]>([]);
  useEffect(() => { pickedRef.current = picked; }, [picked]);
  useEffect(() => () => pickedRef.current.forEach((p) => URL.revokeObjectURL(p.preview)), []);

  const togglePage = (title: string) =>
    setBrief((b) => ({
      ...b,
      pages: b.pages.includes(title)
        ? b.pages.filter((p) => p !== title)
        : [...b.pages, title],
    }));

  /** What must be true to leave a step. Only one thing ever is. */
  function check(at: number): string | null {
    if (at === 0 && !brief.school_name.trim()) {
      return "Your school's name is the one thing we can't build the site without.";
    }
    if (at === 2 && brief.existing_url.trim()) {
      const cleaned = tidyUrl(brief.existing_url);
      if (!LOOKS_LIKE_A_SITE.test(cleaned)) {
        return "That doesn't look like a website address. It should look like " +
          "yourschool.edu.in or www.yourschool.edu.in.";
      }
    }
    return null;
  }

  /** Move to a step, refusing to skip forward past something unanswered. */
  function jump(to: number) {
    const wrong = to > step ? check(step) : null;
    if (wrong) return setProblem(wrong);
    setProblem(null);
    setStep(to);
  }

  const next = () => jump(Math.min(step + 1, STEPS.length - 1));

  /**
   * Upload the photographs, then hand the brief to the editor.
   *
   * The pictures go up here rather than in the editor because the assistant
   * reads the media library with list_media — they have to be *in* the library
   * before the first turn, or its first act is to discover there is nothing to
   * build with. Each one carries the principal's caption as its alt text, which
   * is both what the assistant reads to place it and what a screen reader will
   * read out on the finished site.
   */
  async function build() {
    for (let i = 0; i < STEPS.length; i++) {
      const wrong = check(i);
      if (wrong) {
        setStep(i);
        return setProblem(wrong);
      }
    }
    setStarting(true);
    setProblem(null);
    setUploaded(0);
    try {
      const photos: BriefPhoto[] = [];
      for (const item of picked) {
        const caption = item.caption.trim() || nameToCaption(item.file.name);
        // Remembered per photograph, so that pressing Build again after one
        // upload failed does not put the four that succeeded into the library
        // a second time.
        if (item.url) {
          photos.push({ url: item.url, caption });
          setUploaded((n) => n + 1);
          continue;
        }
        const { data_b64, width, height } = await readImage(item.file);
        const saved = await api.uploadSiteMedia({
          filename: item.file.name,
          content_type: item.file.type,
          data_b64,
          alt_text: caption,
          width,
          height,
        });
        setPicked((list) => list.map((x) => (x.id === item.id ? { ...x, url: saved.url } : x)));
        photos.push({ url: saved.url, caption });
        setUploaded((n) => n + 1);
      }
      stashBrief({
        ...brief,
        school_name: brief.school_name.trim(),
        existing_url: tidyUrl(brief.existing_url),
        photos,
      });
      router.push("/website/edit");
    } catch (e) {
      setStarting(false);
      setProblem(
        `Your photographs could not be uploaded: ${(e as Error).message} — ` +
          "you can remove them and start without, then add them later.",
      );
    }
  }

  const pageCount = useMemo(() => {
    const extra = brief.extra_pages.split(/[,\n]/).filter((p) => p.trim()).length;
    return brief.pages.length + extra;
  }, [brief.pages, brief.extra_pages]);

  const last = step === STEPS.length - 1;

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Build your website"
      />

      {/* ── where they are ── */}
      <div className="flex flex-wrap items-center gap-1.5">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const state = i === step ? "here" : i < step ? "done" : "ahead";
          return (
            <button
              key={s.key}
              onClick={() => jump(i)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                state === "here"
                  ? "bg-brand-600 text-white"
                  : state === "done"
                    ? "bg-brand-50 text-brand-700 hover:bg-brand-100"
                    : "bg-slate-100 text-slate-400 hover:bg-slate-200"
              }`}
            >
              {state === "done" ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
              {s.title}
            </button>
          );
        })}
        <span className="ml-auto text-xs text-slate-400">
          Step {step + 1} of {STEPS.length}
        </span>
      </div>

      {/* ── step 1: who they are ── */}
      {step === 0 && (
        <Card className="space-y-5">
          <Intro
            title="Tell us about your school"
            body="This is what the assistant writes from. Everything you type here appears on the site in your own words — it will not invent a fact about your school, so a blank here becomes a gap you'll be told about at the end."
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="School name" required hint="Exactly as it should appear on the site">
              <Text
                value={brief.school_name}
                onChange={(v) => set("school_name", v)}
                placeholder="Your school's full name"
                autoFocus
              />
            </Field>
            <Field label="Motto or tagline" hint="The line under your name, if you have one">
              <Text
                value={brief.tagline}
                onChange={(v) => set("tagline", v)}
                placeholder="Lead, kindly light"
              />
            </Field>
            <Field label="Board / affiliation">
              <Text
                value={brief.board}
                onChange={(v) => set("board", v)}
                placeholder="CBSE"
                list="boards"
              />
              <datalist id="boards">
                {["CBSE", "ICSE / ISC", "State Board", "IB", "IGCSE", "NIOS"].map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </Field>
            <Field label="Classes you teach">
              <Text
                value={brief.grades}
                onChange={(v) => set("grades", v)}
                placeholder="Nursery to Class 12"
                list="grades"
              />
              <datalist id="grades">
                {[
                  "Nursery to Class 12", "Nursery to Class 10", "Class 1 to Class 12",
                  "Class 1 to Class 8", "Pre-primary only",
                ].map((g) => <option key={g} value={g} />)}
              </datalist>
            </Field>
            <Field label="Established" hint="The year on your crest">
              <Text value={brief.established} onChange={(v) => set("established", v)} placeholder="1974" />
            </Field>
          </div>

          <Field
            label="How would you describe your school to a parent?"
            hint="A few sentences in your own words. This becomes your About page and the welcome on your home page."
          >
            <Area
              value={brief.about}
              onChange={(v) => set("about", v)}
              rows={4}
              placeholder="Who runs the school, since when, which classes it takes, and what it does well…"
            />
          </Field>

          <Field
            label="What should a parent notice first?"
            hint="Your results, your labs, your playground, your teachers, your fees — whatever makes parents choose you."
          >
            <Area
              value={brief.strengths}
              onChange={(v) => set("strengths", v)}
              rows={3}
              placeholder="100% Class 10 results for six years, a 1:20 teacher ratio, a science block opened in 2023, buses covering the whole city…"
            />
          </Field>
        </Card>
      )}

      {/* ── step 2: how a parent reaches them ── */}
      {step === 1 && (
        <Card className="space-y-5">
          <Intro
            title="How does a parent reach you?"
            body="These go in the footer of every page and on your contact page, and they are the details a parent actually came looking for. Type them exactly — the assistant will never guess a phone number, and it will not make one up if you leave it blank."
          />
          <Field label="Address">
            <Area
              value={brief.address}
              onChange={(v) => set("address", v)}
              rows={3}
              placeholder={"Street\nArea, City PIN\nState"}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Phone" hint="More than one is fine — separate them with commas">
              <Text value={brief.phone} onChange={(v) => set("phone", v)} placeholder="Office landline, mobile" />
            </Field>
            <Field label="Email">
              <Text value={brief.email} onChange={(v) => set("email", v)} placeholder="office@yourschool.edu.in" />
            </Field>
            <Field label="School timings / office hours">
              <Text value={brief.timings} onChange={(v) => set("timings", v)} placeholder="7:40 am – 2:10 pm · Office 8 am – 4 pm" />
            </Field>
          </div>
          <Field
            label="How does a parent apply for admission?"
            hint="When forms open, what is needed, where to collect them, and who to ask. This becomes your admissions page."
          >
            <Area
              value={brief.admissions}
              onChange={(v) => set("admissions", v)}
              rows={3}
              placeholder="Forms for the coming year are available from the office from the first week of January. Bring the birth certificate, the previous school's report card and two photographs…"
            />
          </Field>
        </Card>
      )}

      {/* ── step 3: the site they already have ── */}
      {step === 2 && (
        <Card className="space-y-5">
          <Intro
            title="Do you already have a website?"
            body="If you do, give us its address and we'll read it — every page it has, its text, its photographs, its logo and colours — and rebuild the lot here in a modern design. Your answers on this form win wherever the two disagree, because your old site may be years out of date."
          />
          <Field label="Your current website address" hint="Leave this blank if you don't have one — we'll build from your answers instead.">
            <div className="flex items-center rounded-xl border border-slate-200 bg-white pl-3.5 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
              <Globe className="h-4 w-4 shrink-0 text-slate-400" />
              <input
                value={brief.existing_url}
                onChange={(e) => set("existing_url", e.target.value)}
                placeholder="yourschool.edu.in"
                autoComplete="url"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent px-3 py-3 text-sm outline-none placeholder:text-slate-400"
              />
            </div>
          </Field>

          {brief.existing_url.trim() ? (
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <p className="text-sm font-semibold text-slate-900">What that means</p>
              <Note icon={<Clock className="h-4 w-4 text-slate-400" />}>
                Rebuilding an existing site takes <strong>ten to twenty minutes</strong> —
                we read your own sitemap to find its pages and write them one at a
                time. You&apos;ll watch each one appear, and you can stop at any point
                and keep whatever is done.
              </Note>
              <Note icon={<TriangleAlert className="h-4 w-4 text-slate-400" />}>
                Some things can&apos;t come across on their own: <strong>PDFs</strong> like a
                prospectus or fee structure, anything behind a <strong>login</strong>, and
                old <strong>enquiry forms</strong> — the new contact form sends enquiries
                into your admissions pipeline instead. You&apos;ll get a list of exactly
                what was left out when it finishes.
              </Note>
            </div>
          ) : (
            <Note icon={<Sparkles className="h-4 w-4 text-brand-600" />}>
              No website yet? That&apos;s the normal case. Your answers and your
              photographs are enough — the assistant writes the pages from those,
              and marks anything it is missing so you can fill it in.
            </Note>
          )}
        </Card>
      )}

      {/* ── step 4: their photographs ── */}
      {step === 3 && (
        <Card className="space-y-5">
          <Intro
            title="Which photographs should go on the site?"
            body="Your building, your classrooms, your playground, your last annual day. The assistant cannot create or find imagery and is forbidden from substituting a stock photograph — so these are the pictures your website will have. Tell it what each one shows and it will put them in the right places."
          />

          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }}
          />
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
            onClick={() => fileRef.current?.click()}
            className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/60 p-8 text-center transition hover:border-brand-300 hover:bg-brand-50/40"
          >
            <ImagePlus className="mx-auto h-6 w-6 text-slate-400" />
            <p className="mt-2 text-sm font-semibold text-slate-700">
              Drop photographs here, or click to choose
            </p>
            <p className="mt-1 text-xs text-slate-500">
              PNG, JPEG, WebP or SVG · up to 8 MB each · your logo too, if you have it
            </p>
          </div>

          {picked.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-sm font-semibold text-slate-900">
                {picked.length} photograph{picked.length === 1 ? "" : "s"}
                <span className="ml-2 font-normal text-slate-400">
                  — say what each one shows, so it lands on the right page
                </span>
              </p>
              {picked.map((item) => (
                <div key={item.id} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-2.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.preview}
                    alt=""
                    className="h-14 w-20 shrink-0 rounded-lg bg-slate-50 object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <input
                      value={item.caption}
                      onChange={(e) =>
                        setPicked((list) =>
                          list.map((p) => (p.id === item.id ? { ...p, caption: e.target.value } : p)),
                        )
                      }
                      placeholder="The main building from the front gate"
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                    />
                    <p className="mt-1 truncate text-[11px] text-slate-400">{item.file.name}</p>
                  </div>
                  <button
                    onClick={() => drop(item.id)}
                    title="Remove"
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-rose-600"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <Note icon={<ImagePlus className="h-4 w-4 text-slate-400" />}>
            You can add more later from{" "}
            <Link href="/website/media" className="font-semibold text-brand-600 hover:underline">
              Photographs
            </Link>
            , and ask the assistant to put them on a page.
            {brief.existing_url.trim()
              ? " The photographs on your current website are brought across for you as well."
              : ""}
          </Note>
        </Card>
      )}

      {/* ── step 5: what to build ── */}
      {step === 4 && (
        <Card className="space-y-5">
          <Intro
            title="What should your website have?"
            body="Tick the pages you want. Each one is written as its own step, so you'll see them appear one by one — and you can always ask for another page afterwards."
          />

          <div>
            <p className="text-sm font-semibold text-slate-900">Pages</p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {PAGE_CHOICES.map((title) => {
                const on = brief.pages.includes(title);
                return (
                  <button
                    key={title}
                    onClick={() => togglePage(title)}
                    aria-pressed={on}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                      on
                        ? "border-brand-600 bg-brand-600 text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:border-brand-300 hover:text-brand-700"
                    }`}
                  >
                    {on && <Check className="h-3.5 w-3.5" />}
                    {title}
                  </button>
                );
              })}
            </div>
            {brief.pages.length === 0 && (
              <p className="mt-2 text-xs text-amber-600">
                Nothing ticked — we&apos;ll build {DEFAULT_PAGES.join(", ")}.
              </p>
            )}
          </div>

          <Field label="Any other page?" hint="One per line — a house system, a chapel, a hostel, whatever your school has.">
            <Area
              value={brief.extra_pages}
              onChange={(v) => set("extra_pages", v)}
              rows={2}
              placeholder={"Hostel\nSports"}
            />
          </Field>

          <div className="border-t border-slate-100 pt-4">
            <p className="text-sm font-semibold text-slate-900">How should it look?</p>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
              {STYLE_CHOICES.map((choice) => {
                const on = brief.style === choice.key;
                return (
                  <button
                    key={choice.key}
                    onClick={() => set("style", on ? "" : choice.key)}
                    aria-pressed={on}
                    className={`rounded-xl border p-3 text-left transition ${
                      on
                        ? "border-brand-500 bg-brand-50 ring-2 ring-brand-100"
                        : "border-slate-200 bg-white hover:border-brand-300"
                    }`}
                  >
                    <p className="text-[13px] font-semibold text-slate-900">{choice.key}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{choice.hint}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <Field
            label="Your colours"
            hint="Your crest's colours, if you know them. Anything you can say helps — “maroon and gold”, or a code like #7B1E28."
          >
            <Text value={brief.colours} onChange={(v) => set("colours", v)} placeholder="Maroon and gold, like our crest" />
          </Field>

          <Field label="Anything else we should know?" hint="Anything that doesn't fit above.">
            <Area
              value={brief.notes}
              onChange={(v) => set("notes", v)}
              rows={3}
              placeholder="We're a minority institution and that has to appear on the home page. Please keep the site in English and Marathi headings…"
            />
          </Field>

          <div className="rounded-xl bg-slate-50 p-3.5">
            <p className="text-[13px] font-semibold text-slate-900">
              Ready to build {pageCount || DEFAULT_PAGES.length} page
              {(pageCount || DEFAULT_PAGES.length) === 1 ? "" : "s"}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {brief.existing_url.trim()
                ? `We'll read ${tidyUrl(brief.existing_url)} and rebuild it here, using your answers wherever the two disagree. `
                : "We'll write each page from your answers and your photographs. "}
              {picked.length > 0
                ? `${picked.length} photograph${picked.length === 1 ? "" : "s"} will be uploaded first. `
                : ""}
              <Badge tone="green">Draft</Badge>{" "}
              <span className="align-middle">
                Nothing is published — you watch it get built and decide when to press Publish.
              </span>
            </p>
          </div>
        </Card>
      )}

      {problem && (
        <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-rose-700">
          {problem}
        </p>
      )}

      {/* ── moving between steps ── */}
      <div className="flex items-center gap-2.5">
        {step > 0 ? (
          <Button variant="secondary" onClick={() => jump(step - 1)} disabled={starting}>
            <ArrowLeft className="h-4 w-4" /> Back
          </Button>
        ) : (
          <Link href="/website">
            <Button variant="secondary">
              <ArrowLeft className="h-4 w-4" /> Website
            </Button>
          </Link>
        )}

        <div className="ml-auto flex items-center gap-2.5">
          {!last && (
            <button
              onClick={() => jump(STEPS.length - 1)}
              className="text-xs font-semibold text-slate-500 transition hover:text-brand-600"
            >
              Skip to the end
            </button>
          )}
          {last ? (
            <Button onClick={() => void build()} disabled={starting}>
              {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {starting
                ? picked.length
                  ? `Uploading ${uploaded + 1} of ${picked.length}…`
                  : "Starting…"
                : "Build my website"}
            </Button>
          ) : (
            <Button onClick={next}>
              Continue <ArrowRight className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── the small pieces ──────────────────────────────────────────────────── */

function Intro({ title, body }: { title: string; body: string }) {
  return (
    <div>
      <p className="text-base font-bold text-slate-900">{title}</p>
      <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-500">{body}</p>
    </div>
  );
}

function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-sm font-semibold text-slate-900">
        {label}
        {required && <span className="ml-1 text-rose-500">*</span>}
      </span>
      {hint && <span className="mt-0.5 block text-xs leading-relaxed text-slate-400">{hint}</span>}
      <span className="mt-2 block">{children}</span>
    </label>
  );
}

const BOX =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none " +
  "placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function Text({
  value,
  onChange,
  ...rest
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  list?: string;
  autoFocus?: boolean;
}) {
  return <input value={value} onChange={(e) => onChange(e.target.value)} className={BOX} {...rest} />;
}

function Area({
  value,
  onChange,
  rows = 3,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
}) {
  return (
    <textarea
      value={value}
      onChange={(e) => onChange(e.target.value)}
      rows={rows}
      placeholder={placeholder}
      className={`${BOX} resize-y leading-relaxed`}
    />
  );
}

function Note({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl bg-slate-50 px-3.5 py-3">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <p className="text-xs leading-relaxed text-slate-600">{children}</p>
    </div>
  );
}

/** "annual-day-2024.jpg" → "annual day 2024": a weak caption, but a real one. */
function nameToCaption(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
}

/** Read a File as a data URL, plus its natural size. */
async function readImage(
  file: File,
): Promise<{ data_b64: string; width: number | null; height: number | null }> {
  const dataUrl: string = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("that file could not be read"));
    r.readAsDataURL(file);
  });
  // Best-effort: an SVG or a corrupt file simply has no intrinsic size, which
  // the backend accepts as null rather than refusing the upload.
  const size = await new Promise<{ width: number | null; height: number | null }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || null, height: img.naturalHeight || null });
    img.onerror = () => resolve({ width: null, height: null });
    img.src = dataUrl;
  });
  return { data_b64: dataUrl, ...size };
}
