"use client";

import { Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";
import { CollegeAttendanceCard, CollegeGradeCard, CollegeSupplementaryCard } from "@skolar/ui";
import { Card } from "@student/components/ui";

/** The student's attendance this semester, and semester results: grades, SGPA, CGPA and backlogs, once the college publishes them. */
export default function SemesterResultsPage() {
  const q = useQuery({ queryKey: ["college-record", "mine"], queryFn: api.myCollegeRecord, retry: false });
  const att = useQuery({ queryKey: ["college-attendance", "mine"], queryFn: api.myCollegeAttendance, retry: false });
  const supp = useQuery({ queryKey: ["college-supplementary", "mine"], queryFn: api.mySupplementary, retry: false });
  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Semester Results</h1>
        <p className="mt-1 text-sm text-slate-500">Your attendance this semester, and your grades, SGPA and CGPA as the college publishes them.</p>
      </div>
      {q.isLoading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading your results…</p></Card>
      ) : q.isError ? (
        <Card><p className="py-12 text-center text-sm text-slate-500">
          {q.error instanceof ApiClientError && q.error.status === 403 ? "Your sign-in is not linked to a student record yet. Ask the college office to link it." : "Your results could not be loaded. Try again in a moment."}
        </p></Card>
      ) : q.data && (
        <div className="space-y-4">
          {att.data && <CollegeAttendanceCard data={att.data} />}
          {supp.data && <CollegeSupplementaryCard sittings={supp.data} />}
          <CollegeGradeCard record={q.data} />
        </div>
      )}
    </>
  );
}
