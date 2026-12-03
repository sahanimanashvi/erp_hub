"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "@super-admin/navigation";
import { ShieldCheck } from "lucide-react";
import { ApiClientError, captureVisitorFromUrl } from "@skolar/api";
import { PortalLoginCard } from "@skolar/ui";
import { useAuth } from "@super-admin/lib/auth";

// The website is this same app.
const WEBSITE = "/";

export default function LoginPage() {
  const { status, memberships, login, chooseSchool } = useAuth();
  const router = useRouter();
  // The platform operator's door: never pre-filled, never a demo. A credential
  // printed here works on every school on the platform.
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // The website hands the demo visitor's identity over on the launch URL. Take
  // it before anything else runs, so the very first API call this portal makes
  // is already attributed to the right person.
  useEffect(() => {
    captureVisitorFromUrl();
  }, []);

  useEffect(() => {
    if (status === "authenticated") router.replace("/dashboard");
  }, [status, router]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(email, password);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.error.message : err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  // Choosing a school can fail (the tenant was suspended, the membership
  // removed) and used to fail silently: the list stayed and nothing was said.
  async function onChooseSchool(schoolId: string) {
    setBusy(true);
    setError("");
    try {
      await chooseSchool(schoolId);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.error.message : err instanceof Error ? err.message : "Could not open that school");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PortalLoginCard
      name="Super Admin"
      role="Platform Control Plane"
      icon={<ShieldCheck className="h-7 w-7" />}
      tile="bg-gradient-to-br from-brand-500 to-brand-600"
      email={email}
      onEmail={(v) => { setEmail(v); setError(""); }}
      password={password}
      onPassword={(v) => { setPassword(v); setError(""); }}
      onSubmit={onSubmit}
      busy={busy}
      error={error}
      demo={false}
      demoEmail=""
      demoPassword=""
      backHref={WEBSITE}
      needsSchool={status === "needs-school"}
      memberships={memberships}
      onChooseSchool={(id) => void onChooseSchool(id)}
    />
  );
}
