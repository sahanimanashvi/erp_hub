"use client";

import { Messages } from "@/components/messages/Messages";

/**
 * A student's direct conversations with their teachers: the same shared screen
 * as the parent and staff portals (components/messages/Messages.tsx). My
 * Teachers opens it with ?to=<teacher's user id>.
 */
export default function MessagesPage() {
  return (
    <Messages
      subtitle="Direct 1:1 conversations. New messages show on the notification bell."
      peopleFilters={[{ key: "teachers", label: "Teachers", kind: "staff" }]}
    />
  );
}
