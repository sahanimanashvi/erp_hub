"use client";

/**
 * One live class: waits for the teacher to start it, then joins the classroom
 * (board, video, chat, raise hand). After it ends, the recording plays here.
 */

import dynamic from "next/dynamic";
import { useParams, useRouter } from "@student/navigation";
import { Loader2 } from "lucide-react";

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
  return <Classroom classId={id} onLeave={() => router.push("/live-classes")} />;
}
