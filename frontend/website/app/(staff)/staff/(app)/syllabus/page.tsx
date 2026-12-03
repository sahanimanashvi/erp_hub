"use client";

import { PageHeader } from "@staff/components/ui";
import { LibraryBrowser } from "@/components/content-library/LibraryBrowser";

/**
 * The board's syllabus and notes, for the classes this teacher takes.
 *
 * Not the teacher's own material — that is Lesson Plans, My Notes and
 * Resources, which belong to this school. This comes from the platform's
 * content bank, so the chapter list and the NCERT notes are the same for every
 * school on the board and nobody enters them twice. Teachers additionally see
 * the files marked for teachers (answer keys, solutions); a class never does.
 */
export default function StaffSyllabusPage() {
  return (
    <>
      <PageHeader
        title="Syllabus & Notes"
        subtitle="The published syllabus for your board, chapter by chapter, with the notes and files that go with it."
      />
      <LibraryBrowser />
    </>
  );
}
