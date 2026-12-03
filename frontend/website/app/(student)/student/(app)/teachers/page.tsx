"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { MyTeachersView } from "@skolar/ui";
import { inPortal } from "@/lib/portal-nav";

const PORTAL = "/student";
import { ErrorState, PageHeader, Spinner } from "@student/components/ui";

/** My Teachers: the class teacher and who teaches each subject (teaching assignments). */
export default function MyTeachersPage() {
  // My own earlier ratings, so "Rated" is still there after a reload (Student BUG-008).
  const mineQ = useQuery({ queryKey: ["my-teacher-feedback"], queryFn: () => api.myTeacherFeedback() });
  const q = useQuery({ queryKey: ["my-teachers"], queryFn: () => api.myTeachers() });
  return (
    <>
      <PageHeader title="My Teachers" subtitle="Your class teacher and who teaches you each subject." />
      {q.isLoading ? <Spinner /> : q.isError || !q.data ? (
        <ErrorState message="Couldn't load your teachers. Please try again." />
      ) : (
        <MyTeachersView
          data={q.data}
          // Within the portal: a bare "/messages" left it, for the site's 404 (Parent BUG-045).
          messageHref={(uid) => inPortal(PORTAL, `/messages?to=${encodeURIComponent(uid)}`)}
          submitFeedback={(draft) => api.submitTeacherFeedback({ ...draft, submitter_role: "student" }).then((r) => { void mineQ.refetch(); return r; })}
          myRatings={Object.fromEntries((mineQ.data ?? []).map((m) => [m.teacher_id, m.rating]))}
        />
      )}
    </>
  );
}
