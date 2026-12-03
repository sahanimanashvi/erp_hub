"use client";

import Link from "@staff/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ListChecks, Trophy } from "lucide-react";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner } from "@staff/components/ui";

/** The college courses this teacher teaches, batch by batch, with a way into each one's attendance and marks. */
export default function MyCollegeCoursesPage() {
  const q = useQuery({ queryKey: ["college", "teaching", "mine"], queryFn: api.myCollegeTeaching });
  const list = q.data ?? [];
  return (
    <div className="space-y-6">
      <PageHeader title="My College Courses" subtitle="The courses you teach, and to which batch. Record each class's attendance and enter marks from here." />
      {q.isLoading ? <Spinner /> : q.isError ? <ErrorState message="Your courses could not be loaded." /> : list.length === 0 ? (
        <EmptyState title="No courses assigned to you yet" hint="The principal assigns teachers to each course in College → Courses & Credits." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((c) => {
            const qs = `?c=${c.course_id}&b=${c.batch_id}`;
            return (
              <Card key={`${c.course_id}:${c.batch_id}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-semibold text-brand-700">{c.code}</p>
                    <p className="truncate text-base font-bold text-ink-900">{c.title}</p>
                    <p className="text-sm text-slate-500">{c.batch} · semester {c.semester_no} · {c.credits} credits</p>
                  </div>
                  {c.current ? <Badge tone="green">This semester</Badge> : <Badge>Semester {c.semester_no}</Badge>}
                </div>
                <p className="mt-3 text-sm text-slate-600">{c.students} students · {c.classes} classes held</p>
                <div className="mt-4 flex gap-2">
                  <Link href={`/college/attendance${qs}`} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-600 px-3 text-sm font-semibold text-white hover:bg-brand-700"><ListChecks className="h-4 w-4" /> Attendance</Link>
                  <Link href={`/college/marks${qs}`} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-ink-800 hover:border-brand-300"><Trophy className="h-4 w-4" /> Marks</Link>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
