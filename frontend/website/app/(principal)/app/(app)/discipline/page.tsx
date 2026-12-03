"use client";

import { StudentRecordsModule } from "@principal/components/StudentRecordsModule";

export default function Page() {
  return (
    <StudentRecordsModule
      kind="discipline"
      title="Discipline"
      categories={["Minor", "Major", "Repeated", "Resolved"]}
      showPoints={true}
      titleLabel="Incident"
      pointsLabel="Demerits"
    />
  );
}
