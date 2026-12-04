import { RealLogin } from "@/components/RealLogin";

/**
 * /login on a school's own address (green-valley.skolarbot.com/login) and on
 * the administrators' — middleware.ts rewrites it here. RealLogin reads which
 * address it is on and signs in for that school only; the backend ties the
 * session to it (skolar_common/sites.py).
 */
export default function SchoolLoginPage() {
  return (
    // RealLogin lays out the page: the brand panel and the card beside it.
    <main className="min-h-screen bg-haze">
      <RealLogin />
    </main>
  );
}
