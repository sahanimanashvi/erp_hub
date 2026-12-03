"use client";

/**
 * A live class, from the teacher's side: the classroom with the board tools
 * (open a note, explain, make notes) in the board's toolbar.
 *
 * The classroom needs a browser (LiveKit, the board), so it loads client-only.
 */

import dynamic from "next/dynamic";
import { useParams, useRouter } from "@staff/navigation";
import { Loader2 } from "lucide-react";
import { BoardTools } from "@staff/components/board-tools";

const Classroom = dynamic(() => import("@skolar/classroom").then((m) => m.Classroom), {
  ssr: false,
  loading: () => (
    <div className="grid min-h-[60vh] place-items-center">
      <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
    </div>
  ),
});

export default function LiveClassPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  return (
    <Classroom
      classId={id}
      onLeave={() => router.push("/online-class/schedule")}
      boardTools={(board, cls) => <BoardTools board={board} sectionId={cls.section_id} subjectId={cls.subject_id} />}
    />
  );
}
