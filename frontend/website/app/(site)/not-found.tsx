import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";

export default function NotFound() {
  return (
    <section className="relative flex min-h-[80vh] items-center justify-center overflow-hidden px-6 pt-20">
      {/* Soft brand glow, matching the hero background */}
      <div className="pointer-events-none absolute -top-10 left-1/2 h-[30rem] w-[30rem] -translate-x-1/2 rounded-full bg-brand-200/30 blur-3xl" />
      <div className="relative z-10 text-center">
        <p className="text-gradient text-[7rem] font-black leading-none sm:text-[9rem]">404</p>
        <h1 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">This page could not be found</h1>
        <p className="mx-auto mt-3 max-w-md text-slate-500">
          The page you’re looking for doesn’t exist or may have moved. Let’s get you back on track.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="inline-flex h-12 items-center gap-2 rounded-2xl bg-brand-600 px-6 text-base font-semibold text-white shadow-soft transition-all hover:bg-brand-700"
          >
            <ArrowLeft className="h-5 w-5" /> Back to Home
          </Link>
          <Link
            href="/demo"
            className="inline-flex h-12 items-center gap-2 rounded-2xl border border-brand-100 bg-brand-50 px-6 text-base font-semibold text-brand-600 transition-colors hover:bg-brand-100"
          >
            <Compass className="h-5 w-5" /> Explore the Demo
          </Link>
        </div>
      </div>
    </section>
  );
}
