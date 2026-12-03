"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { MyTeachersView } from "@skolar/ui";
import { inPortal } from "@/lib/portal-nav";

const PORTAL = "/parent";
import { Card, ErrorState, Spinner } from "@parent/components/ui";
import { useChildren } from "@parent/lib/children";
import { officeContact } from "@parent/lib/office-contact";

/** The selected child's class teacher and who teaches them each subject. */
export default function ChildTeachersPage() {
  const { activeChild, isLoading: childLoading } = useChildren();
  const name = activeChild ? `${activeChild.first_name} ${activeChild.last_name ?? ""}`.trim() : "";
  // My own earlier ratings, so "Rated" is still there after a reload (Student BUG-008).
  const mineQ = useQuery({ queryKey: ["my-teacher-feedback"], queryFn: () => api.myTeacherFeedback() });
  // The school office, for a teacher with no Skolar login: they cannot be
  // messaged, so the parent writes to the office about them instead (Parent
  // BUG-058). The same query key as Messages, so opening it reuses the list.
  const contactsQ = useQuery({ queryKey: ["msg-contacts"], queryFn: () => api.messageContacts() });
  const office = officeContact(contactsQ.data);
  const relayHref = (teacher: string, about: string) => office
    ? inPortal(PORTAL, `/messages?to=${encodeURIComponent(office.user_id)}&text=${encodeURIComponent(
      `Please pass this message to ${teacher} (${about})${name ? `, about ${name}` : ""}: `)}`)
    : null;
  const q = useQuery({
    queryKey: ["child-teachers", activeChild?.id],
    queryFn: () => api.childTeachers(activeChild!.id),
    enabled: !!activeChild,
  });
  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Teachers</h1>
        <p className="mt-1 text-sm text-slate-500">{name ? `${name}'s class teacher and subject teachers.` : "Your child's class teacher and subject teachers."}</p>
      </div>
      {childLoading || q.isLoading ? <Spinner /> : !activeChild ? (
        <Card><p className="text-sm text-slate-500">No child is linked to your account yet.</p></Card>
      ) : q.isError || !q.data ? (
        <ErrorState message="Couldn't load the teachers. Please try again." />
      ) : (
        <MyTeachersView
          data={q.data}
          // Within the portal: a bare "/messages" left it, for the site's 404 (Parent BUG-045).
          messageHref={(uid) => inPortal(PORTAL, `/messages?to=${encodeURIComponent(uid)}`)}
          relayHref={relayHref}
          submitFeedback={(draft) => api.submitTeacherFeedback({ ...draft, submitter_role: "parent" }).then((r) => { void mineQ.refetch(); return r; })}
          myRatings={Object.fromEntries((mineQ.data ?? []).map((m) => [m.teacher_id, m.rating]))}
        />
      )}
    </>
  );
}
