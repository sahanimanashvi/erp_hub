"use client";

import { Messages } from "@/components/messages/Messages";

/**
 * A teacher's direct conversations with parents, students and colleagues.
 *
 * This was a copy of the parent's page from before it gained ticks, archive,
 * delete, search, dates and unread badges (Teacher TEST 2 BUG-001, BUG-021,
 * BUG-022); it is now the same shared screen (components/messages/Messages.tsx).
 */
export default function MessagesPage() {
  return (
    <Messages
      // No emoji in UI text (the brand rule), and naming where the bell is
      // tells a teacher more than the picture of one did (TCH-099).
      subtitle="Direct 1:1 conversations. New messages ring the bell in the top bar."
      peopleFilters={[
        { key: "parents", label: "Parents", kind: "parent" },
        { key: "students", label: "Students", kind: "student" },
        { key: "staff", label: "Staff", kind: "staff" },
      ]}
    />
  );
}
