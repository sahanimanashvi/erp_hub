"use client";

import { useChildren } from "@parent/lib/children";
import { DiaryFeed } from "@/components/diary/DiaryFeed";

/** The Daily Diary of the class of the child picked in the top bar (sheet round 11, BUG-159). */
export default function ParentDiaryPage() {
  const { activeChild } = useChildren();
  return <DiaryFeed forParent studentId={activeChild?.id} />;
}
