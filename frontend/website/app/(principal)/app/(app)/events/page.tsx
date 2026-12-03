"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  {
    "key": "title",
    "label": "Event",
    "required": true
  },
  {
    "key": "date",
    "label": "Date",
    "type": "date",
    "required": true
  },
  {
    "key": "venue",
    "label": "Venue"
  },
  // Which portals get the event: their calendars show it and their bells ring
  // (sheet round 11, BUG-163). An event saved before this has none and still
  // shows on every portal. The words are read by erp-service holidays.event_audience.
  {
    "key": "audience",
    "label": "Show to",
    "type": "checks",
    "options": ["Students", "Teachers & staff", "Parents"],
    "required": true,
    "defaultValue": () => "Students, Teachers & staff, Parents"
  },
  {
    "key": "description",
    "label": "Description",
    "type": "textarea"
  }
];

export default function Page() {
  return (
    <RecordsModule filterKeys={["venue"]} module="events" title="Events" addLabel="Add Event" fields={FIELDS} columns={["title", "date", "venue", "audience"]} cell={(r, key) => (key === "audience" && !r.data.audience ? "Everyone" : undefined)} />
  );
}
