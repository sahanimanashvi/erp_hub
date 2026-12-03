"use client";

import { StudentRecordsModule } from "@principal/components/StudentRecordsModule";

export default function Page() {
  return (
    <StudentRecordsModule
      kind="achievement"
      title="Achievements"
      categories={["Academic", "Sports", "Cultural", "Leadership", "Other"]}
      showPoints={true}
      titleLabel="Achievement"
      pointsLabel="Points"
    />
  );
}
