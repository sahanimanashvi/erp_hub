"use client";

import { useMemo } from "react";
import { Toast, useToast } from "@staff/components/actions";
import { useMyClasses } from "@staff/lib/my-classes";
import { DiaryWriter, type DiaryClassOption } from "@/components/diary/DiaryWriter";

/**
 * Daily Diary for a teacher's own classes (sheet round 11, BUG-159): the classes
 * they teach, by the same rule the server holds them to, and the entries of
 * those classes. A teacher edits or deletes the ones they wrote; the
 * principal's and colleagues' are shown read-only.
 */
export default function StaffDiaryPage() {
  const [toast, notify] = useToast();
  const mine = useMyClasses();
  const classes = useMemo<DiaryClassOption[]>(
    () => mine.classes.map((c) => ({
      id: c.id,
      name: c.name,
      sections: mine.sectionsOf(c.id).map((o) => ({ id: o.sectionId, name: o.sectionName })),
    })),
    // sectionsOf is rebuilt with options; options is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mine.classes, mine.options],
  );

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Daily Diary</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">
          What your class did today and what to bring tomorrow. It reaches the class&apos;s students and their parents on their portals.
        </p>
      </div>
      <div className="space-y-6">
        <DiaryWriter
          classes={classes}
          loadingClasses={mine.isLoading}
          emptyClassesNote={mine.notLinked
            ? "Your login is not linked to an employee record, so there are no classes to write for. Ask the school office to link it."
            : "You have no classes yet. Once the school assigns you a class, it appears here."}
          notify={notify}
        />
      </div>
      <Toast message={toast} />
    </>
  );
}
