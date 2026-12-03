"use client";

import { Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { CollegeAttendanceCard, CollegeGradeCard, CollegeSupplementaryCard } from "@skolar/ui";
import { Card } from "@parent/components/ui";
import { useChildren } from "@parent/lib/children";

/** A child's attendance this semester, and semester results: grades, SGPA, CGPA and backlogs, once the college publishes them. */
export default function ChildSemesterResultsPage() {
  const { activeChild, isLoading: childLoading } = useChildren();
  const q = useQuery({ queryKey: ["college-record", activeChild?.id], queryFn: () => api.childCollegeRecord(activeChild!.id), enabled: !!activeChild, retry: false });
  const att = useQuery({ queryKey: ["college-attendance", activeChild?.id], queryFn: () => api.childCollegeAttendance(activeChild!.id), enabled: !!activeChild, retry: false });
  const supp = useQuery({ queryKey: ["college-supplementary", activeChild?.id], queryFn: () => api.childSupplementary(activeChild!.id), enabled: !!activeChild, retry: false });
  const loading = childLoading || (!!activeChild && q.isLoading);
  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Semester Results</h1>
        <p className="mt-1 text-sm text-slate-500">Attendance this semester, and grades, SGPA and CGPA as the college publishes them.</p>
      </div>
      {loading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading results…</p></Card>
      ) : !activeChild ? (
        <Card><p className="py-12 text-center text-sm text-slate-500">No child is linked to your account yet.</p></Card>
      ) : q.isError ? (
        <Card><p className="py-12 text-center text-sm text-slate-500">The results could not be loaded. Try again in a moment.</p></Card>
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
