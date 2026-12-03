"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  {
    "key": "name",
    "label": "Name",
    "required": true
  },
  {
    "key": "event",
    "label": "Event"
  },
  {
    "key": "contact",
    "label": "Contact"
  },
  {
    "key": "rsvp",
    "label": "RSVP",
    "type": "select",
    "options": [
      "Invited",
      "Confirmed",
      "Declined"
    ]
  }
];

export default function Page() {
  return (
    // Under Communication beside Events now, with the guest list as a PDF, Excel or picture (sheet round 9,
    // BUG-60, BUG-61). "Invitees" is the right spelling and QA case ADM-142 reads it, so the name is kept.
    <RecordsModule
      filterKeys={["event"]}
      module="invitees"
      title="Event Invitations"
      subtitle="Manage event invitees and guest lists."
      addLabel="Add Invitee"
      fields={FIELDS}
      columns={["name", "event", "contact", "rsvp"]}
      downloads
    />
  );
}
