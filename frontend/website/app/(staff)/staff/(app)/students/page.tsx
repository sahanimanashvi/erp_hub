"use client";

import { Fragment, useMemo, useRef, useState } from "react";
import Link from "@staff/link";
import { GraduationCap, Loader2, Users, UserRound } from "lucide-react";
import { FilterBar, FilterSearch, FilterSelect, FilterTile, type FilterChip } from "@skolar/ui";
import { Card } from "@staff/components/ui";
import { useMyClasses, useMyStudents } from "@staff/lib/my-classes";

/** One predicate per tile, so a tile's number and the rows it reveals can never
 *  disagree — the count is this run over the roster, the filter is the same run
 *  over the roster again.
 *
 *  Gender is stored free-text, so it is matched on its first letter rather than
 *  compared to a fixed word: "Male", "male" and "M" are all the same student. A
 *  student with no gender recorded is in neither tile, and the two therefore do
 *  not have to add up to the total — which is the truth, not a rounding error. */
type Tile = "all" | "boys" | "girls";
const TILE_MATCHES: Record<Tile, (g: string) => boolean> = {
  all: () => true,
  boys: (g) => g.startsWith("m"),
  girls: (g) => g.startsWith("f"),
};
/** What each tile is called — on the tile, in the Gender select, and on its chip. */
const TILE_LABEL: Record<Tile, string> = { all: "My Students", boys: "Boys", girls: "Girls" };

const AV = ["bg-brand-100 text-brand-700", "bg-emerald-100 text-emerald-700", "bg-amber-100 text-amber-700", "bg-brand-100 text-brand-700", "bg-rose-100 text-rose-700", "bg-blue-100 text-blue-700"];
const initials = (n: string) => n.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase();

/** Which of the teacher's sections the list shows: their own class, or the others they teach. */
type View = "mine" | "teach";

export default function StudentsPage() {
  const { options, sectionIds: allMySections, classTeacherSectionIds: ownSections, notLinked, isLoading: classesLoading } = useMyClasses();

  /*  Their own class first (Teacher TEST 2 BUG-006).
   *
   *  The list was every section the teacher teaches, so a Class 3 class
   *  teacher who also takes a Class 10 subject found Class 10's pupils mixed
   *  into "My Students". It now opens on the section(s) they are class teacher
   *  of; "Classes I teach" holds the other sections they teach, grouped by
   *  section, so those pupils stay one click away. A teacher who is not a class
   *  teacher has only the classes they teach, and opens there.  */
  const otherSections = useMemo(
    () => new Set([...allMySections].filter((id) => !ownSections.has(id))),
    [allMySections, ownSections],
  );
  const hasOwn = ownSections.size > 0;
  const [viewPick, setViewPick] = useState<View | null>(null);
  const view: View = viewPick ?? (hasOwn ? "mine" : "teach");
  const mySections = view === "mine" ? ownSections : hasOwn ? otherSections : allMySections;
  const showSwitch = hasOwn && otherSections.size > 0;
  const scoped = useMemo(() => options.filter((o) => mySections.has(o.sectionId)), [options, mySections]);
  const classes = useMemo(() => {
    const seen = new Map<string, { id: string; name: string }>();
    for (const o of scoped) if (!seen.has(o.classId)) seen.set(o.classId, { id: o.classId, name: o.className });
    return [...seen.values()];
  }, [scoped]);
  const sectionsOf = (classId: string) => scoped.filter((o) => o.classId === classId);

  /*  Fetched per section, server-side, instead of one `/students?limit=100`
   *  filtered in the browser. The API caps a page at 100 rows, so in a
   *  391-pupil school the old call saw only the first 100: this teacher's 160
   *  students showed as 48, eight whole sections rendered empty, and searching
   *  for a pupil whose register the same teacher marks every morning found
   *  nothing. The section rosters are each well inside the cap, so this is
   *  complete whatever the school's size.  */
  const studentsQ = useMyStudents(mySections);

  const sectionLabel = useMemo(
    () => Object.fromEntries(options.map((o) => [o.sectionId, o.label])),
    [options],
  );

  const roster = studentsQ.data ?? [];

  const [query, setQuery] = useState("");
  const [cls, setCls] = useState("");
  const [sec, setSec] = useState("");
  const [tile, setTile] = useState<Tile>("all");
  const classRef = useRef<HTMLDivElement>(null);
  // Class → Section, both from the teacher's own sections only.
  const pickClass = (v: string) => { setCls(v); setSec(""); };
  const classOfSection = useMemo(() => new Map(options.map((o) => [o.sectionId, o.classId] as const)), [options]);

  const filteredRows = roster.filter((s) => {
    const name = `${s.first_name} ${s.last_name ?? ""}`.toLowerCase();
    return (!query.trim() || name.includes(query.toLowerCase()) || (s.roll_no ?? "").toLowerCase().includes(query.toLowerCase()) || (s.admission_no ?? "").toLowerCase().includes(query.toLowerCase()))
      && (!cls || (!!s.section_id && classOfSection.get(s.section_id) === cls))
      && (!sec || s.section_id === sec)
      && TILE_MATCHES[tile]((s.gender ?? "").toLowerCase());
  });
  // Grouped by section, in class order, whenever the list spans more than one.
  const sectionRank = useMemo(() => new Map(scoped.map((o, i) => [o.sectionId, i] as const)), [scoped]);
  const grouped = scoped.length > 1;
  const filtered = grouped
    ? [...filteredRows].sort((a, b) => (sectionRank.get(a.section_id ?? "") ?? 1e9) - (sectionRank.get(b.section_id ?? "") ?? 1e9))
    : filteredRows;
  const perSection = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of filteredRows) m.set(s.section_id ?? "", (m.get(s.section_id ?? "") ?? 0) + 1);
    return m;
  }, [filteredRows]);
  const pickView = (v: View) => { setViewPick(v); setQuery(""); setCls(""); setSec(""); setTile("all"); };

  const kpis = useMemo(() => {
    const g = (t: Tile) => roster.filter((s) => TILE_MATCHES[t]((s.gender ?? "").toLowerCase())).length;
    return { total: roster.length, classes: mySections.size, boys: g("boys"), girls: g("girls") };
  }, [roster, mySections]);

  const mySectionList = scoped.map((o) => ({ id: o.sectionId, classId: o.classId, label: o.label }));

  /** Clicking the tile that is already on clears it, so a tile is its own
   *  undo and the row never traps you on a filter with no way back. */
  const pickTile = (t: Tile) => setTile((cur) => (cur === t && t !== "all" ? "all" : t));

  /** The Classes tile counts *sections*, not students, so it cannot filter the
   *  list the way the other three do. It drives the control it actually
   *  corresponds to instead: pick a class, or clear the one that is set. With a
   *  single class there is no choice to offer, so it just selects it. */
  const pickClasses = () => {
    if (cls || sec) return pickClass("");
    if (mySectionList.length === 1) { setCls(mySectionList[0]!.classId); setSec(mySectionList[0]!.id); return; }
    classRef.current?.querySelector("select")?.focus();
  };

  const anyFilter = tile !== "all" || !!cls || !!sec || !!query.trim();
  const activeFilters = [query.trim(), cls, sec, tile !== "all" ? tile : ""].filter(Boolean).length;

  /*  One chip per filter that is on, each clearing only itself.
   *
   *  "Clear filters" is all-or-nothing, so a teacher who had picked a class
   *  and then Girls could only drop both at once, and nothing on the bar said
   *  which filters were on — the lit tiles above were the only clue.
   *
   *  The labels are the words already on screen: the same "Boys"/"Girls" as
   *  the tiles and the Gender select, and the class's and section's own names,
   *  so a chip never introduces a name for something the page calls
   *  differently. Clearing Class clears Section with it, exactly as picking a
   *  class does, because a section on its own belongs to no chosen class.  */
  const filterChips = useMemo(() => {
    const chips: FilterChip[] = [];
    if (query.trim()) chips.push({ key: "search", label: `"${query.trim()}"`, onClear: () => setQuery("") });
    if (cls) chips.push({ key: "class", label: classes.find((c) => c.id === cls)?.name ?? "Class", onClear: () => pickClass("") });
    if (sec) chips.push({ key: "section", label: sectionLabel[sec] ?? "Section", onClear: () => setSec("") });
    if (tile !== "all") chips.push({ key: "gender", label: TILE_LABEL[tile], onClear: () => setTile("all") });
    return chips;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, cls, sec, tile, classes, sectionLabel]);
  const loading = classesLoading || studentsQ.isLoading;

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">My Students</h1>
        <p className="mt-1 text-sm text-slate-500">
          {view === "mine"
            ? `Students in ${ownSections.size === 1 ? "your class" : "your classes"}, the section${ownSections.size === 1 ? "" : "s"} you are class teacher of.`
            : hasOwn ? "Students in the other classes you teach, by section." : "Students in the classes you teach, by section."}
        </p>
      </div>

      {showSwitch && !notLinked && (
        <div role="tablist" aria-label="Which students" className="mb-6 inline-flex rounded-xl border border-slate-200 bg-white p-1">
          {([["mine", ownSections.size === 1 ? "My class" : "My classes"], ["teach", "Classes I teach"]] as const).map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => pickView(v)}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${view === v ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
              {label}
            </button>
          ))}
        </div>
      )}

      {notLinked ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">Your login isn&apos;t linked to a staff record yet, so we can&apos;t load your students.</p></Card>
      ) : studentsQ.isError ? (
        /*  A failed load says so. With the API down this page rendered an empty
         *  main area and a spinner that never resolved — no error, no retry,
         *  nothing to tell a teacher whether to wait or to go and do something
         *  else.  */
        <Card>
          <div className="flex flex-col items-center gap-3 py-14 text-center">
            <p className="text-sm font-semibold text-slate-700">We couldn&apos;t load your students</p>
            <p className="max-w-sm text-sm text-slate-500">
              The server didn&apos;t answer. Your classes are safe — this is a connection problem.
            </p>
            <button
              type="button"
              onClick={() => studentsQ.refetch()}
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-slate-50"
            >
              Try again
            </button>
          </div>
        </Card>
      ) : loading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading your students…</p></Card>
      ) : (
        <>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <FilterTile value="all" active={tile} onPick={pickTile} count={kpis.total} label="My Students"
              tile="bg-brand-50 text-brand-600" ring="ring-brand-400" icon={<Users className="h-6 w-6" />} />
            {/* Its own `active`, driven by the section filter rather than by
                `tile`: this one selects a class, not a kind of student, so it
                lights up when a class is chosen and the other three stay free
                to combine with it. */}
            <FilterTile value="classes" active={cls || sec ? "classes" : ""} onPick={pickClasses} count={kpis.classes} label="Classes"
              hint={cls || sec ? "Clear the class filter" : "Filter by one of your classes"}
              tile="bg-brand-50 text-brand-600" ring="ring-brand-400" icon={<GraduationCap className="h-6 w-6" />} />
            <FilterTile value="boys" active={tile} onPick={pickTile} count={kpis.boys} label="Boys"
              tile="bg-blue-50 text-blue-600" ring="ring-blue-400" icon={<UserRound className="h-6 w-6" />} />
            <FilterTile value="girls" active={tile} onPick={pickTile} count={kpis.girls} label="Girls"
              tile="bg-rose-50 text-rose-600" ring="ring-rose-400" icon={<UserRound className="h-6 w-6" />} />
          </div>

          <Card className="mt-6 p-0">
            <div className="border-b border-slate-100 p-4">
              <FilterBar active={activeFilters} chips={filterChips} onClear={() => { setQuery(""); pickClass(""); setTile("all"); }}>
                <FilterSearch value={query} onChange={setQuery} placeholder="Search by name, roll or admission no" />
                <div ref={classRef} className="contents">
                  <FilterSelect label="Class" value={cls} onChange={pickClass} options={classes.map((c) => ({ value: c.id, label: c.name }))} allLabel="All my classes" />
                </div>
                <FilterSelect label="Section" value={sec} onChange={setSec} options={sectionsOf(cls).map((o) => ({ value: o.sectionId, label: o.sectionName }))} dependsOn={{ label: "Class", value: cls }} />
                {/* The same filter as the Boys / Girls tiles above. */}
                <FilterSelect label="Gender" value={tile === "all" ? "" : tile} onChange={(v) => setTile((v || "all") as Tile)} options={[{ value: "boys", label: "Boys" }, { value: "girls", label: "Girls" }]} />
              </FilterBar>
            </div>

            {filtered.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Users className="h-6 w-6" /></span>
                <p className="text-sm font-semibold text-slate-700">{roster.length === 0 ? "No students in your classes yet" : "Nothing matches"}</p>
                <p className="max-w-sm text-sm text-slate-500">
                  {roster.length === 0
                    ? "Once students are enrolled in the sections you teach, they'll appear here."
                    : anyFilter
                      ? "No student matches the filters you have on. Clear one to see more."
                      : "Try a different name or roll number."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead><tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3 font-medium">Student</th><th className="px-4 py-3 font-medium">Roll No</th><th className="px-4 py-3 font-medium">Admission No</th><th className="px-4 py-3 font-medium">Class</th><th className="px-4 py-3 font-medium">Gender</th>
                  </tr></thead>
                  <tbody>
                    {filtered.map((s, i) => {
                      const name = `${s.first_name} ${s.last_name ?? ""}`.trim() || "Student";
                      const newGroup = grouped && (i === 0 || filtered[i - 1]!.section_id !== s.section_id);
                      const n = perSection.get(s.section_id ?? "") ?? 0;
                      return (
                        <Fragment key={s.id}>
                        {newGroup && (
                          <tr className="border-b border-slate-100 bg-slate-50/80">
                            <td colSpan={5} className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                              {(s.section_id ? sectionLabel[s.section_id] : null) ?? "No section"} · {n} student{n === 1 ? "" : "s"}
                            </td>
                          </tr>
                        )}
                        <tr className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                          <td className="px-4 py-3">
                            {/* The row is a link now. It carried no link, no button
                                and no click handler, and /students/<id> 404'd — a
                                teacher could see a child existed and nothing else. */}
                            <Link href={`/students/${s.id}`} className="flex items-center gap-3 group">
                              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold ${AV[i % AV.length]}`}>{initials(name)}</span>
                              <span className="font-medium text-ink-800 group-hover:text-brand-600 group-hover:underline">{name}</span>
                            </Link>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-500">{s.roll_no || "—"}</td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-500">{s.admission_no || "—"}</td>
                          <td className="px-4 py-3 text-ink-700">{s.section_id ? sectionLabel[s.section_id] ?? "—" : "—"}</td>
                          <td className="px-4 py-3 capitalize text-ink-700">{s.gender || "—"}</td>
                        </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-400">Showing {filtered.length} of {roster.length} students.</p>
          </Card>
        </>
      )}
    </>
  );
}
