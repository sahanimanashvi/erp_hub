"use client";

import { StudentRecordsModule } from "@principal/components/StudentRecordsModule";

export default function Page() {
  return (
    <StudentRecordsModule
      kind="medical"
      title="Medical Room"
      categories={["First Aid", "Illness", "Injury", "Medication", "Rest"]}
      showPoints={false}
      attachments
      titleLabel="Visit"
      pointsLabel="Points"
    />
  );
}
