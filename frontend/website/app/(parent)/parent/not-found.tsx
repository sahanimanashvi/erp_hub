import Link from "@parent/link";
import { ArrowLeft } from "lucide-react";

/**
 * A parent-portal address that does not exist. It used to fall through to the
 * website's 404, whose only way out was "Back to Home", the marketing site,
 * not the portal the parent was using (Parent BUG-045).
 */
export default function ParentNotFound() {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 px-6">
      <div className="text-center">
        <p className="text-6xl font-black text-brand-600">404</p>
        <h1 className="mt-2 text-xl font-bold text-ink-900">This page could not be found</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-slate-500">The address may be mistyped, or the page has moved.</p>
        <Link href="/dashboard" className="mt-6 inline-flex h-11 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700">
          <ArrowLeft className="h-4 w-4" /> Back to the parent portal
        </Link>
      </div>
    </main>
  );
}
