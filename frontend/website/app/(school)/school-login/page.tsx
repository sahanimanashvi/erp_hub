import { RealLogin } from "@/components/RealLogin";

/**
 * /login on a school's own address (green-valley.skolarbot.com/login) and on
 * the administrators' — middleware.ts rewrites it here. RealLogin reads which
 * address it is on and signs in for that school only; the backend ties the
 * session to it (skolar_common/sites.py).
 */
export default function SchoolLoginPage() {
  return (
    <main className="min-h-screen bg-haze px-4 py-14 sm:py-20">
      <RealLogin />
      <p className="mt-3 text-center text-xs text-slate-500">Updated 4 Dec 2026</p>
    </main>
  );
}
