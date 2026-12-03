"use client";

import { use, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "@principal/navigation";
import { School } from "lucide-react";
import { ApiClientError, api, captureVisitorFromUrl } from "@skolar/api";
import { PortalLoginCard, configuredHubUrl, hubUrl, rememberDemoSession, schoolSlugFromHost } from "@skolar/ui";
import { DEMO_EMAIL, DEMO_PASSWORD, useAuth } from "@principal/lib/auth";

// The website's sign-in, told which portal was asked for: an account with no
// role here is refused there with this portal's reason, instead of being
// quietly opened in whichever portal its role belongs to.
const SIGN_IN_PATH = "/login?portal=principal";

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ auto?: string }>;
}) {
  // Read ?auto=1 on the SERVER, not in an effect. Deciding this after
  // hydration meant the first paint was always the form — the demo showed the
  // sign-in gate for a beat before replacing it, which is the flash this whole
  // change exists to remove.
  const arrivedFromHub = use(searchParams).auto === "1";
  const { status, memberships, login, chooseSchool } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState(DEMO_EMAIL);
  const [password, setPassword] = useState(DEMO_PASSWORD);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Per-school subdomain: which school (if any) this portal is being served for.
  const [slug, setSlug] = useState<string | null>(null);
  const [schoolName, setSchoolName] = useState<string>("");

  // The website hands the demo visitor's identity over on the launch URL. Take
  // it before anything else runs, so the very first API call this portal makes
  // is already attributed to the right person.
  useEffect(() => {
    captureVisitorFromUrl();
  }, []);

  useEffect(() => {
    if (status === "authenticated") router.replace("/dashboard");
  }, [status, router]);

  // This portal has no login form any more — sign-in happens once, on the
  // website's card, and opens whichever portal you picked. So the only reasons
  // to still be on this route are the school chooser (which is not a login) and
  // the auto sign-in arriving from the hub. Everything else goes to the hub.
  //
  // Gated on "unauthenticated" specifically, NOT on "not authenticated":
  // status is "loading" while the stored session is being restored, and
  // redirecting then would throw away a perfectly good session on every visit.
  useEffect(() => {
    if (status !== "unauthenticated" || arrivedFromHub) return;
    window.location.replace(hubUrl(SIGN_IN_PATH));
  }, [status, arrivedFromHub]);

  // Resolve the subdomain -> school so the login screen can brand + scope to it.
  useEffect(() => {
    const s = schoolSlugFromHost();
    setSlug(s);
    if (!s) return;
    api
      .schoolBySlug(s)
      .then((school) => setSchoolName(school.name))
      .catch(() => setSchoolName(""));
  }, []);

  // Arrive with ?auto=1 — the website's demo hub does — and sign in without a
  // second click. The hub already named the portal and showed the account, so
  // re-presenting the same pre-filled form is a gate that asks nothing.
  //
  // Guarded, because auto-submitting a login should never be casual: it fires
  // once, only while unauthenticated, and only while the fields still hold the
  // DEMO credentials. Type your own and it leaves them alone.
  // Read straight off the URL rather than useSearchParams(): that hook forces
  // the whole page behind a Suspense boundary at prerender, and this is only
  // ever needed on the client, inside the effect below.
  // True from the moment the hub's auto-login fires until this page navigates
  // away. It stays true through the request so the form never appears behind
  // it — the demo is meant to be one sign-in, not two.
  const [autoSigningIn, setAutoSigningIn] = useState(arrivedFromHub);
  // Seeded with the build-time address so server and first client render agree,
  // then corrected to the host actually being used. See configuredHubUrl.
  // The sign-in screen — the website's, and the only one there is. A demo
  // arrival goes back to /demo instead: that is the door it came through, and
  // the one that can let it back in without a password. `arrivedFromHub` is
  // computed on the server and never changes here, so the effect below runs
  // exactly once despite the dependency.
  const hubPath = arrivedFromHub ? "/demo" : SIGN_IN_PATH;
  const [hub, setHub] = useState(configuredHubUrl(hubPath));
  useEffect(() => setHub(hubUrl(hubPath)), [hubPath]);
  const autoFired = useRef(false);
  useEffect(() => {
    if (!arrivedFromHub || autoFired.current || busy) return;
    if (email !== DEMO_EMAIL || password !== DEMO_PASSWORD) return;
    autoFired.current = true;
    setAutoSigningIn(true);
    // Remember we came from the hub, so signing out returns there.
    try {
      sessionStorage.setItem("skolar.fromHub", "1");
      // and that it is a DEMO, so every screen past this one wears the banner.
      rememberDemoSession();
    } catch {
      /* private mode: sign-out just uses the normal login screen */
    }
    void onSubmit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, email, password]);

  async function onSubmit(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(email, password, slug);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.error.message : err instanceof Error ? err.message : "Login failed");
      // Deliberately NOT falling back to the form here. Dropping to it is the
      // second login screen this whole path exists to avoid, and the usual
      // cause is the login rate limit rather than a wrong credential. The card
      // keeps the signing-in screen, shows why, and offers Try again — or
      // "Sign in manually" for the case that really is a bad credential.
    } finally {
      setBusy(false);
    }
  }

  return (
    <PortalLoginCard
      name="Principal · School ERP"
      role="For School Admins"
      icon={<School className="h-7 w-7" />}
      tile="bg-gradient-to-br from-brand-500 to-brand-600"
      email={email}
      onEmail={(v) => { setEmail(v); setError(""); }}
      password={password}
      onPassword={(v) => { setPassword(v); setError(""); }}
      onSubmit={onSubmit}
      busy={busy}
      autoSigningIn={autoSigningIn && status !== "authenticated"}
      onRetryAuto={() => {
        setError("");
        void onSubmit();
      }}
      onCancelAuto={() => {
        setError("");
        setAutoSigningIn(false);
      }}
      error={error}
      demoEmail={DEMO_EMAIL}
      demoPassword={DEMO_PASSWORD}
      backHref={hub}
      // Always set, which is what removes this portal's own sign-in form.
      // Credentials are typed once, on the website, and the session arrives
      // here already made. What is left on this route is that signpost and
      // the demo's auto-login screen.
      signInAt={hub}
      needsSchool={status === "needs-school"}
      memberships={memberships}
      onChooseSchool={chooseSchool}
      onForgot={async (addr) => (await api.forgotPassword(addr)).message}
      schoolName={schoolName}
    />
  );
}
