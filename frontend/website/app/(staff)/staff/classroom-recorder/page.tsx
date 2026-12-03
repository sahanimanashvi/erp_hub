"use client";

/**
 * The page a class recording is made from. LiveKit's recorder opens it with its
 * own listen-only token (?url=&token=), so it sits outside the signed-in app:
 * the token is the permission, and it only lets the recorder watch one room.
 */

import dynamic from "next/dynamic";
import { useSearchParams } from "@staff/navigation";
import { Suspense } from "react";

const Recorder = dynamic(() => import("@skolar/classroom").then((m) => m.Recorder), { ssr: false });

function RecorderPage() {
  const sp = useSearchParams();
  const url = sp.get("url");
  const token = sp.get("token");
  if (!url || !token) return <p className="p-8 text-sm text-slate-500">Nothing to record.</p>;
  return <Recorder url={url} token={token} />;
}

export default function Page() {
  return (
    <Suspense>
      <RecorderPage />
    </Suspense>
  );
}
