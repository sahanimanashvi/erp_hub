"use client";

import { AiLabFrame } from "@skolar/ui";

/** Skolar AI Labs, the virtual STEM lab, opened as a student. */
export default function AiLabPage() {
  return <AiLabFrame configured={process.env.NEXT_PUBLIC_AI_LAB_URL ?? ""} role="student" />;
}
