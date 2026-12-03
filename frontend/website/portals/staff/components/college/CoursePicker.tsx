"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type TeachingCourse } from "@skolar/api";

const inp = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/**
 * The course-and-batch a college teacher is working on, chosen from the courses assigned to them. Opened from
 * My College Courses with ?c=<course>&b=<batch>; otherwise the first current one.
 */
export function useMyCourse(): { courses: TeachingCourse[]; isLoading: boolean; isError: boolean; course: TeachingCourse | null; pick: (key: string) => void } {
  const q = useQuery({ queryKey: ["college", "teaching", "mine"], queryFn: api.myCollegeTeaching });
  const [key, setKey] = useState("");
  useEffect(() => {
    if (key || !q.data?.length) return;
    const p = new URLSearchParams(window.location.search);
    const wanted = q.data.find((c) => c.course_id === p.get("c") && c.batch_id === p.get("b"));
    const first = wanted ?? q.data.find((c) => c.current) ?? q.data[0]!;
    setKey(`${first.course_id}:${first.batch_id}`);
  }, [key, q.data]);
  const courses = q.data ?? [];
  return { courses, isLoading: q.isLoading, isError: q.isError, course: courses.find((c) => `${c.course_id}:${c.batch_id}` === key) ?? null, pick: setKey };
}

export function CoursePicker({ courses, course, pick }: { courses: TeachingCourse[]; course: TeachingCourse | null; pick: (key: string) => void }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink-700">Course</span>
      <select value={course ? `${course.course_id}:${course.batch_id}` : ""} onChange={(e) => pick(e.target.value)} className={inp}>
        {courses.map((c) => <option key={`${c.course_id}:${c.batch_id}`} value={`${c.course_id}:${c.batch_id}`}>{c.code} {c.title} · {c.batch}{c.current ? "" : ` (semester ${c.semester_no})`}</option>)}
      </select>
    </label>
  );
}

export const fieldInput = inp;
