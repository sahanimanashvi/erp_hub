import { Blocks } from "lucide-react";

/**
 * Shown in place of a page whose ERP module the school's plan leaves out
 * (see @skolar/api modules.ts). The school's server refuses the module's
 * requests too, so this replaces a page that could only show errors.
 */
export function NotInPlan({ homeHref = "/dashboard", audience = "principal" }: {
  homeHref?: string;
  /** Who can get the plan changed, as the reader would say it. */
  audience?: "principal" | "school";
}) {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-500">
        <Blocks className="h-6 w-6" />
      </div>
      <h1 className="mt-5 text-lg font-bold text-slate-900">This isn&apos;t in your school&apos;s plan</h1>
      <p className="mt-2 text-sm text-slate-500">
        {audience === "principal"
          ? "Your school's subscription decides which modules are available. Contact Skolar to add this one to your plan."
          : "Your school's subscription decides which modules are available. Ask your school to add this one."}
      </p>
      <a
        href={homeHref}
        className="mt-6 inline-flex items-center rounded-xl bg-[#0A55EB] px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95"
      >
        Back to Dashboard
      </a>
    </div>
  );
}
