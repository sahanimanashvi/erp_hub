"use client";

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

export default function SetupIndex() {
  const router = useRouter();
  useEffect(() => { router.replace("/setup/general"); }, [router]);
  return null;
}
