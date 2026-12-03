"use client";

import Link from "@principal/link";
import { useParams } from "@principal/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { StudentPortfolioView } from "@skolar/ui";
import { ArrowLeft, Printer } from "lucide-react";
import { btnGhost, Failed, Loading } from "@principal/lib/ledger-ui";

/** A student's portfolio, ready to print or save as PDF for a parent meeting or an application. */
export default function StudentPortfolioPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ["student-portfolio", id], queryFn: () => api.studentPortfolio(id), enabled: !!id });
  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/students/${id}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-ink-800">
          <ArrowLeft className="h-4 w-4" /> Back to the student
        </Link>
        <button type="button" onClick={() => window.print()} className={btnGhost}>
          <Printer className="h-4 w-4" /> Print / save as PDF
        </button>
      </div>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : q.data && <StudentPortfolioView data={q.data} />}
    </div>
  );
}
