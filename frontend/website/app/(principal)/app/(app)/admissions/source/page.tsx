"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  { key: "name", label: "Source name", required: true, placeholder: "e.g. Website, Walk-in, Referral, Campaign" },
  { key: "description", label: "Description", type: "textarea" },
  { key: "status", label: "Status", type: "select", options: ["Active", "Inactive"] },
];

export default function Page() {
  return (
    <RecordsModule
      module="enquiry-sources"
      // One name for this list everywhere: menu, heading, Setup > Admission and
      // the enquiry form all say Enquiry Sources (Principal BUG-007).
      title="Enquiry Sources"
      subtitle="Manage the sources an admission enquiry can come from, used for lead tracking."
      uniqueBy="name"
      addLabel="Add Enquiry Source"
      fields={FIELDS}
      columns={["name", "status"]}
    />
  );
}
