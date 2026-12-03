"use client";

import { useEffect, useMemo, useState } from "react";
import { GraduationCap, Info, Loader2, Save } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ExamKind, type Subject } from "@skolar/api";
import { Card } from "@staff/components/ui";
import { Toast, useToast } from "@staff/components/actions";
import { useMyClasses } from "@staff/lib/my-classes";

type ExamType = "unit" | "midterm" | "final" | "quiz";

const EXAM_TYPES: { value: ExamType; label: string }[] = [
  { value: "unit", label: "Unit Test" },
  { value: "midterm", label: "Mid Term" },
  { value: "final", label: "Final" },
  { value: "quiz", label: "Quiz" },
];

/** The gradebook type a formal exam's kind corresponds to, where there is one. */
const TYPE_OF_KIND: Partial<Record<ExamKind, ExamType>> = {
  unit_test: "unit",
  mid_term: "midterm",
  half_yearly: "midterm",
  final: "final",
  pre_board: "final",
};

/** The exam-title option that opens a free-text title. */
const OTHER_TITLE = "__other__";

const inp =
  "rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const gradeTone: Record<string, string> = {
  "A+": "bg-emerald-100 text-emerald-700",
  A: "bg-emerald-100 text-emerald-700",
  B: "bg-blue-100 text-blue-700",
  C: "bg-amber-100 text-amber-700",
  D: "bg-orange-100 text-orange-700",
  F: "bg-rose-100 text-rose-700",
};

// Letter grade from a percentage.
const grade = (pct: number) =>
  pct >= 90 ? "A+" : pct >= 80 ? "A" : pct >= 70 ? "B" : pct >= 60 ? "C" : pct >= 40 ? "D" : "F";

export default function GradebookPage() {
  const [toast, notify] = useToast();

  // Class → Section pickers (mirrors the attendance page).
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");

  /*  Which sheet is being worked on. "" is a new one; an id loads a saved sheet
   *  and its marks.
   *
   *  The screen had no sheet picker at all, so every save created a brand-new
   *  exam: a register entered halfway could not be finished, and a mark typed
   *  wrongly could only be duplicated under a second sheet with the same name.
   *  Reopening the same class and subject showed a blank grid, because nothing
   *  ever read the marks back.  */
  const [examId, setExamId] = useState("");

  // Exam details.
  const [title, setTitle] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [examType, setExamType] = useState<ExamType>("unit");
  const [examDate, setExamDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [maxMarks, setMaxMarks] = useState("100");

  // Marks keyed by student id (kept as strings so inputs stay controlled).
  const [marks, setMarks] = useState<Record<string, string>>({});

  /*  Who sat nothing.
   *
   *  Its own state rather than a sentinel in `marks`, because "absent" is not a
   *  score: there was no absent control at all, so a missed paper could only be
   *  left blank — and a blank row is skipped on save, which stores an absence
   *  and an unentered mark identically, meaning not at all. A zero would have
   *  been worse: scoring a child nothing for a paper they never sat says
   *  something quite different about them.  */
  const [absent, setAbsent] = useState<Set<string>>(new Set());
  const toggleAbsent = (id: string) =>
    setAbsent((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else {
        next.add(id);
        // An absentee cannot also have a mark; clearing it keeps the grid
        // honest and stops the API refusing the pair.
        setMarks((m) => ({ ...m, [id]: "" }));
      }
      return next;
    });

  //  Only the classes this teacher teaches. The two dropdowns were built from
  //  the school's whole list — all 20 classes, including LKG and Class 11 —
  //  and picking one loaded its roster with editable boxes and a live Save.
  const { classes, sectionsOf, notLinked } = useMyClasses();
  const subjQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });

  const sectionsForClass = sectionsOf(classId);

  /*  Subjects belong to a class. This listed all 21 in the school regardless of
   *  the class chosen — two "Accountancy" entries among them — and the control
   *  never showed the "Pick class first" state its own placeholder defined.
   *  A subject with no class is school-wide and stays offered.
   *
   *  Once each, by name (Teacher TEST 2 BUG-007). A school that keeps a
   *  school-wide "Science" and also gives the class its own "Science" showed
   *  both, with nothing to tell them apart. The class's own row is kept — it is
   *  the id the class's timetable, teaching assignments and datesheets use —
   *  unless a saved sheet being reopened was written under the other one, so
   *  reopening it never blanks its subject. The student's merged results
   *  (skolar_common.results) read gradebook marks by subject name, so marks
   *  already saved under either id still land on the same subject.  */
  const subjects = useMemo(() => {
    const all = subjQ.data?.items ?? [];
    if (!classId) return [];
    const rank = (s: Subject) => (s.id === subjectId ? 2 : s.class_id === classId ? 1 : 0);
    const byName = new Map<string, Subject>();
    for (const s of all) {
      if (s.class_id && s.class_id !== classId) continue;
      const key = s.name.trim().toLowerCase();
      const kept = byName.get(key);
      if (!kept || rank(s) > rank(kept)) byName.set(key, s);
    }
    const keep = new Set([...byName.values()].map((s) => s.id));
    return all.filter((s) => keep.has(s.id));
  }, [subjQ.data, classId, subjectId]);

  const studentsQ = useQuery({
    queryKey: ["students", sectionId],
    queryFn: () => api.students(sectionId),
    enabled: !!sectionId,
  });
  const students = studentsQ.data?.items ?? [];

  //  Sheets already written for this class, so one can be reopened.
  const sheetsQ = useQuery({
    queryKey: ["my-exams", sectionId],
    queryFn: () => api.exams(sectionId),
    enabled: !!sectionId,
  });
  const sheets = sheetsQ.data?.items ?? [];

  /*  The exams the school has set for this class (Teacher TEST 2 BUG-008).
   *  The title was free text, so one class's register read "Unit test 1",
   *  "UT-1" and "Unit Test I" for the same exam. It is now picked from the
   *  class's exams — the section's own and its whole class's, as Exams & Report
   *  Cards lists them; same query key as Marks Entry. A gradebook sheet is the
   *  teacher's own record (lms exams, a free-text title), which is why "Other"
   *  stays for a class test the office never scheduled.  */
  const formalQ = useQuery({
    queryKey: ["formal-exams", "section", sectionId],
    queryFn: () => api.formalExams({ section_id: sectionId }),
    enabled: !!sectionId,
  });
  const classExams = useMemo(() => {
    const seen = new Map<string, ExamKind>();
    for (const e of formalQ.data?.items ?? []) {
      if (e.is_enabled === false) continue;
      const name = e.name.trim();
      if (name && !seen.has(name)) seen.set(name, e.exam_type);
    }
    return [...seen.entries()].map(([name, kind]) => ({ name, kind }));
  }, [formalQ.data]);
  //  Chose "Other": the title is typed. A saved title that is not one of the
  //  class's exams opens in the same state, so it can still be read and edited.
  const [customTitle, setCustomTitle] = useState(false);
  const titleIsExam = classExams.some((e) => e.name === title);
  const titleChoice = customTitle || (title && !titleIsExam) ? OTHER_TITLE : title;
  const pickTitle = (v: string) => {
    if (v === OTHER_TITLE) {
      setCustomTitle(true);
      if (titleIsExam) setTitle("");
      return;
    }
    setCustomTitle(false);
    setTitle(v);
    const kind = classExams.find((e) => e.name === v)?.kind;
    const t = kind ? TYPE_OF_KIND[kind] : undefined;
    if (t) setExamType(t);
  };

  //  The chosen sheet's saved marks, which pre-fill the grid.
  const savedQ = useQuery({
    queryKey: ["exam-results", examId],
    queryFn: () => api.examResults(examId),
    enabled: !!examId,
  });

  /*  Loading a sheet replaces the form with what was saved. Keyed on examId so
   *  it runs when the selection changes and not on every keystroke afterwards —
   *  the teacher's own edits must survive.  */
  useEffect(() => {
    if (!examId) return;
    const sheet = sheets.find((e) => e.id === examId);
    if (!sheet) return;
    setTitle(sheet.title);
    setSubjectId(sheet.subject_id ?? "");
    setExamType((sheet.exam_type as ExamType) ?? "unit");
    setExamDate(sheet.exam_date ?? "");
    setMaxMarks(String(sheet.max_marks ?? 100));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId, sheetsQ.data]);

  useEffect(() => {
    if (!examId) return;
    const rows = savedQ.data?.items ?? [];
    setMarks(Object.fromEntries(
      rows.filter((r) => !r.is_absent).map((r) => [r.student_id, String(r.marks_obtained ?? "")]),
    ));
    setAbsent(new Set(rows.filter((r) => r.is_absent).map((r) => r.student_id)));
  }, [examId, savedQ.data]);

  const maxMarksNum = Number(maxMarks) > 0 ? Number(maxMarks) : 100;
  const setMark = (id: string, v: string) => setMarks((p) => ({ ...p, [id]: v }));

  //  An absence is an entry. It is a recorded fact about that student's paper,
  //  and a register of 8 marks and 2 absences is complete, not two short.
  const enteredCount = students.filter(
    (s) => (marks[s.id] ?? "").trim() !== "" || absent.has(s.id),
  ).length;

  const className = classes.find((c) => c.id === classId)?.name ?? "";
  const sectionName = sectionsForClass.find((s) => s.sectionId === sectionId)?.sectionName ?? "";

  /** Start a fresh sheet without leaving the class you are on. */
  const newSheet = () => {
    setExamId("");
    setTitle("");
    setCustomTitle(false);
    setSubjectId("");
    setExamType("unit");
    setExamDate(new Date().toISOString().slice(0, 10));
    setMaxMarks("100");
    setMarks({});
    setAbsent(new Set());
  };

  const qc = useQueryClient();

  const saveMut = useMutation({
    mutationFn: async () => {
      /*  The sheet carries its class now. Without a section on it there is
       *  nothing to check a result's student against, which is how a mark for a
       *  pupil in a class this teacher does not teach came to be accepted.  */
      const payload = {
        title: title.trim(),
        subject_id: subjectId || undefined,
        exam_type: examType,
        exam_date: examDate || undefined,
        max_marks: maxMarksNum,
        section_id: sectionId,
        class_id: classId,
      };
      //  Reuse the sheet being edited instead of making another one.
      const exam = examId ? await api.updateExam(examId, payload) : await api.createExam(payload);

      const graded = students.filter(
        (s) => (marks[s.id] ?? "").trim() !== "" || absent.has(s.id),
      );
      for (const s of graded) {
        if (absent.has(s.id)) {
          await api.recordResult(exam.id, { student_id: s.id, is_absent: true });
          continue;
        }
        const obtained = Number(marks[s.id] ?? "");
        const pct = (obtained / maxMarksNum) * 100;
        await api.recordResult(exam.id, {
          student_id: s.id,
          marks_obtained: obtained,
          grade_letter: grade(pct),
        });
      }
      return { examId: exam.id, count: graded.length };
    },
    onSuccess: ({ examId: savedId, count }) => {
      //  Stay on the sheet just saved, so a partial entry can be finished and a
      //  wrong mark corrected in place.
      setExamId(savedId);
      qc.invalidateQueries({ queryKey: ["my-exams", sectionId] });
      qc.invalidateQueries({ queryKey: ["exam-results", savedId] });
      notify(`Saved ${count} mark${count === 1 ? "" : "s"} to “${title.trim()}” ✓`);
    },
    onError: (err) =>
      notify(err instanceof Error && err.message ? err.message : "Couldn't save marks — please try again."),
  });

  /*  Field-level problems, so the form can point at what is wrong instead of
   *  firing a toast and forgetting. A mark of 150 out of 100 used to show
   *  "150% A+", leave Save enabled, and persist as 150.00; -5 showed "-5% F"
   *  and made the API answer 500.  */
  const badMarks = useMemo(
    () =>
      students.filter((s) => {
        const v = (marks[s.id] ?? "").trim();
        if (v === "") return false;
        const n = Number(v);
        return Number.isNaN(n) || n < 0 || n > maxMarksNum;
      }),
    [students, marks, maxMarksNum],
  );

  const problem =
    !classId || !sectionId
      ? "Pick the class and section first."
      : !title.trim()
        ? "Give the exam a title."
        : enteredCount === 0
          ? "Enter at least one student's marks."
          : badMarks.length
            ? `${badMarks.length} mark${badMarks.length === 1 ? " is" : "s are"} outside 0–${maxMarksNum}.`
            : null;

  const save = () => {
    if (problem) return notify(problem);
    saveMut.mutate();
  };

  // One save bar for every state, the empty one included: with no class
  // picked it still shows Save Marks (disabled) and says what is missing,
  // exactly as it does for a missing title or marks.
  const saveBar = (
    <div className="flex flex-col-reverse items-center gap-3 border-t border-slate-100 p-4 sm:flex-row sm:justify-between">
      <p className={`flex items-center gap-1.5 text-xs ${problem ? "font-medium text-rose-600" : "text-slate-400"}`}>
        <Info className="h-3.5 w-3.5" />
        {problem ?? `Enter marks out of ${maxMarksNum}, or tick Absent. Blank rows are skipped when saving.`}
      </p>
      <button
        type="button"
        onClick={save}
        disabled={saveMut.isPending || !!problem}
        className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60 sm:w-auto"
      >
        {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        {saveMut.isPending ? "Saving…" : "Save Marks"}
      </button>
    </div>
  );

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Gradebook</h1>
        <p className="mt-1 text-sm text-slate-500">Pick a class, set the exam details, enter marks, then save.</p>
      </div>

      {notLinked && (
        <Card className="mb-6">
          <p className="py-6 text-center text-sm text-slate-500">
            Your login isn&apos;t linked to a staff record yet, so we can&apos;t tell which classes are yours.
          </p>
        </Card>
      )}

      {/* Class / Section + exam details */}
      <Card className="mb-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Class</label>
            <select
              value={classId}
              onChange={(e) => {
                setClassId(e.target.value);
                setSectionId("");
                setSubjectId("");
                setExamId("");
                setMarks({});
              }}
              className={inp}
            >
              <option value="">{classes.length ? "Select class…" : "No classes assigned to you"}</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Section</label>
            <select
              value={sectionId}
              onChange={(e) => {
                setSectionId(e.target.value);
                setExamId("");
                setMarks({});
              }}
              disabled={!classId}
              className={`${inp} disabled:bg-slate-50`}
            >
              <option value="">{!classId ? "Pick class first" : sectionsForClass.length ? "Select section…" : "No sections"}</option>
              {sectionsForClass.map((o) => (
                <option key={o.sectionId} value={o.sectionId}>{o.sectionName}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Exam title</label>
            {classExams.length === 0 && !formalQ.isLoading ? (
              //  No exams set for this class (or no class picked yet): the
              //  title can only be the teacher's own.
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={sectionId ? "No exams set for this class — type a title" : "e.g. Unit Test 1"}
                className={inp}
              />
            ) : (
              <>
                <select value={titleChoice} onChange={(e) => pickTitle(e.target.value)} disabled={!sectionId} className={`${inp} disabled:bg-slate-50`}>
                  <option value="">{formalQ.isLoading ? "Loading exams…" : "Select exam…"}</option>
                  {classExams.map((e) => (
                    <option key={e.name} value={e.name}>{e.name}</option>
                  ))}
                  <option value={OTHER_TITLE}>Other (class test)…</option>
                </select>
                {titleChoice === OTHER_TITLE && (
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Class test — Chapter 3"
                    aria-label="Exam title"
                    className={inp}
                    autoFocus={customTitle}
                  />
                )}
              </>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Subject</label>
            <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} disabled={!classId} className={`${inp} disabled:bg-slate-50`}>
              <option value="">
                {!classId ? "Pick class first" : subjects.length ? "No subject" : "No subjects for this class"}
              </option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Type</label>
            <select value={examType} onChange={(e) => setExamType(e.target.value as ExamType)} className={inp}>
              {EXAM_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-slate-500">Exam date</label>
              <input type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} className={inp} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-slate-500">Max marks</label>
              <input
                type="number"
                min={1}
                value={maxMarks}
                onChange={(e) => setMaxMarks(e.target.value)}
                className={inp}
              />
            </div>
          </div>
        </div>
      </Card>

      {/* Which sheet — a saved one to continue, or a new one.
          Without this every save minted another exam, so a half-entered
          register was unfinishable and a wrong mark could only be duplicated. */}
      {sectionId && (
        <Card className="mb-6">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-[240px] flex-1 flex-col gap-1.5">
              <label className="text-xs font-semibold text-slate-500">Mark sheet</label>
              <select value={examId} onChange={(e) => setExamId(e.target.value)} className={inp}>
                <option value="">New mark sheet</option>
                {sheets.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                    {e.exam_date ? ` · ${e.exam_date}` : ""} · out of {e.max_marks}
                  </option>
                ))}
              </select>
            </div>
            {examId && (
              <button
                type="button"
                onClick={newSheet}
                className="inline-flex h-11 items-center rounded-xl border border-slate-200 px-4 text-sm font-semibold text-ink-700 transition hover:bg-slate-50"
              >
                Start a new sheet
              </button>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-400">
            {examId
              ? savedQ.isLoading
                ? "Loading the saved marks…"
                : "Editing a saved sheet — changes update it rather than creating another."
              : sheets.length
                ? `${sheets.length} saved sheet${sheets.length === 1 ? "" : "s"} for this class. Pick one to continue it.`
                : "No sheets saved for this class yet."}
          </p>
        </Card>
      )}

      {/* Marks entry */}
      {!sectionId ? (
        <Card className="p-0">
          <p className="flex items-center justify-center gap-2 py-14 text-sm text-slate-400">
            <GraduationCap className="h-5 w-5" /> The class&apos;s students load here once you pick a class and section.
          </p>
          {saveBar}
        </Card>
      ) : studentsQ.isLoading ? (
        <Card>
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading students…
          </p>
        </Card>
      ) : students.length === 0 ? (
        <Card>
          <p className="py-14 text-center text-sm text-slate-500">
            No students found in {className} {sectionName}. Add students to this section from the principal portal.
          </p>
        </Card>
      ) : (
        <Card className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
            <p className="text-sm font-semibold text-ink-800">
              {className} {sectionName} · {students.length} students
            </p>
            <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
              {enteredCount} entered
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[660px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs text-slate-400">
                  <th className="py-2.5 pl-4 pr-3 font-medium">#</th>
                  <th className="py-2.5 pr-3 font-medium">Student</th>
                  <th className="py-2.5 pr-3 font-medium">
                    Marks<span className="block text-[10px] font-normal text-slate-300">/ {maxMarksNum}</span>
                  </th>
                  <th className="py-2.5 pr-3 font-medium">Absent</th>
                  <th className="py-2.5 pr-3 font-medium">%</th>
                  <th className="py-2.5 pr-4 font-medium">Grade</th>
                </tr>
              </thead>
              <tbody>
                {students.map((st, i) => {
                  const name = `${st.first_name} ${st.last_name ?? ""}`.trim();
                  const away = absent.has(st.id);
                  const raw = marks[st.id] ?? "";
                  const num = Number(raw);
                  const has = !away && raw.trim() !== "" && !Number.isNaN(num);
                  const over = has && (num > maxMarksNum || num < 0);
                  const pct = has ? (num / maxMarksNum) * 100 : null;
                  const g = pct === null ? null : grade(pct);
                  return (
                    <tr key={st.id} className="border-b border-slate-50 last:border-0">
                      <td className="py-3 pl-4 pr-3 text-slate-400">{i + 1}</td>
                      <td className="py-3 pr-3">
                        <p className="font-medium text-ink-800">{name}</p>
                        <p className="text-xs text-slate-400">{st.roll_no ? `Roll ${st.roll_no}` : st.admission_no}</p>
                      </td>
                      <td className="py-3 pr-3">
                        <input
                          type="number"
                          min={0}
                          max={maxMarksNum}
                          value={raw}
                          disabled={away}
                          onChange={(e) => setMark(st.id, e.target.value)}
                          placeholder={away ? "absent" : "—"}
                          className={`h-9 w-20 rounded-lg border px-2.5 text-sm text-ink-800 outline-none focus:ring-2 disabled:bg-slate-50 disabled:text-slate-400 ${
                            over
                              ? "border-rose-300 focus:border-rose-400 focus:ring-rose-100"
                              : "border-slate-200 focus:border-brand-500 focus:ring-brand-100"
                          }`}
                        />
                      </td>
                      <td className="py-3 pr-3">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-600">
                          <input
                            type="checkbox"
                            checked={away}
                            onChange={() => toggleAbsent(st.id)}
                            aria-label={`Mark ${name} absent`}
                            className="h-4 w-4 rounded border-slate-300 text-brand-600"
                          />
                          {away && <span className="text-amber-600">Absent</span>}
                        </label>
                      </td>
                      <td className="py-3 pr-3 font-medium text-ink-700">
                        {away ? <span className="text-amber-600">—</span>
                          : pct === null ? <span className="text-slate-300">—</span>
                          : `${Math.round(pct)}%`}
                      </td>
                      <td className="py-3 pr-4">
                        {away ? (
                          <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700">Absent</span>
                        ) : g === null ? (
                          <span className="text-slate-300">—</span>
                        ) : (
                          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${gradeTone[g] ?? "bg-slate-100 text-ink-700"}`}>
                            {g}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {saveBar}
        </Card>
      )}

      <Toast message={toast} />
    </>
  );
}
