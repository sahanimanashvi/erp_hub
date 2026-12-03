"use client";

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";
import { Loader2 } from "lucide-react";
import { useAuth } from "@principal/lib/auth";

export default function Home() {
  const { status } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (status === "authenticated") router.replace("/dashboard");
    else if (status === "unauthenticated" || status === "needs-school") router.replace("/login");
  }, [status, router]);
  return (
    <div className="grid min-h-screen place-items-center">
      <Loader2 className="h-8 w-8 animate-spin text-brand-600" />
    </div>
  );
}
