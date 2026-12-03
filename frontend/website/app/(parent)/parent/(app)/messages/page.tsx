"use client";

import { Messages } from "@/components/messages/Messages";
import { useDates } from "@parent/lib/preferences";
import { officeContact } from "@parent/lib/office-contact";

/**
 * Direct conversations with the school (Parent BUG-057 to BUG-068).
 *
 * The screen is shared with the staff and student portals
 * (components/messages/Messages.tsx); the parent's copy writes dates in the
 * format chosen on their Settings page.
 */
export default function MessagesPage() {
  const dates = useDates();
  return (
    <Messages
      subtitle="Direct 1:1 conversations. New messages show on the notification bell."
      dates={dates}
      peopleFilters={[{ key: "teachers", label: "Teachers", kind: "staff" }]}
      noContacts="No contacts found. A teacher who is not on Skolar yet cannot be messaged here: ask the school office to pass your message on."
      // The office, one click away, rather than a dead end (Parent BUG-058).
      askInstead={officeContact}
    />
  );
}
