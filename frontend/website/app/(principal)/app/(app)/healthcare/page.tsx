"use client";

import { StudentRecordsModule } from "@principal/components/StudentRecordsModule";

export default function Page() {
  return (
    <StudentRecordsModule
      kind="healthcare"
      title="Health Records"
      categories={["Checkup", "Vaccination", "Allergy", "Condition", "Note"]}
      showPoints={false}
      attachments
      titleLabel="Record"
      pointsLabel="Points"
    />
  );
}
