"use client";

/**
 * One of your child's live classes: you watch and listen (you cannot be heard
 * or seen), read the chat, and after it ends the recording plays here.
 */

import dynamic from "next/dynamic";
import { useParams, useRouter } from "@parent/navigation";
import { Loader2 } from "lucide-react";

const Classroom = dynamic(() => import("@skolar/classroom").then((m) => m.Classroom), {
  ssr: false,
  loading: () => (
    <div className="grid min-h-[60vh] place-items-center">
      <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
    </div>
  ),
});

export default function ParentLiveClassPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  return <Classroom classId={id} onLeave={() => router.push("/live-classes")} />;
}
