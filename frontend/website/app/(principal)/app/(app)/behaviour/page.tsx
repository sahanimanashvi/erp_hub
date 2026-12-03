"use client";

import { StudentRecordsModule } from "@principal/components/StudentRecordsModule";

export default function Page() {
  return (
    <StudentRecordsModule
      kind="behaviour"
      title="Behaviour"
      categories={["Positive", "Concern", "Neutral"]}
      showPoints={true}
      titleLabel="Note"
      pointsLabel="Merits"
    />
  );
}
