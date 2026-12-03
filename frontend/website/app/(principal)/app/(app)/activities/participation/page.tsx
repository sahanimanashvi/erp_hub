"use client";

import { StudentRecordsModule } from "@principal/components/StudentRecordsModule";

/**
 * Who took part in which activity — the per-student half of Co-Curricular.
 *
 * Co-Curricular (/activities) holds the school's clubs, which belong to no
 * student; a child's Portfolio reads per-student `activity` records. Nothing
 * wrote those, so every Portfolio's Activities section said "No activities
 * recorded yet". This is the screen that writes them, the same way Achievements
 * and Behaviour write theirs. Categories match the Co-Curricular list.
 */
export default function Page() {
  return (
    <StudentRecordsModule
      kind="activity"
      title="Activity Participation"
      categories={["Club", "Sports", "Music", "Dance", "Art", "Drama", "Debate", "Other"]}
      titleLabel="Activity"
    />
  );
}
