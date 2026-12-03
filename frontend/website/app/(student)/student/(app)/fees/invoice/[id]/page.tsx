"use client";

import Link from "@student/link";
import { useParams } from "@student/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { api } from "@skolar/api";
import { InvoiceDocumentView } from "@skolar/ui";
import { ErrorState, Spinner } from "@student/components/ui";

/**
 * One fee invoice with every payment against it and its receipt number — the
 * student's receipt, printable or saved as a PDF. The same document the school
 * office prints. The server answers only for the caller's own invoices.
 */
export default function StudentInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ["invoice-document", id], queryFn: () => api.invoiceDocument(id), enabled: !!id });
  return (
    <div className="space-y-4">
      <Link href="/fees" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-ink-800 print:hidden">
        <ArrowLeft className="h-4 w-4" /> Fees
      </Link>
      {q.isLoading ? <Spinner /> : q.isError || !q.data ? <ErrorState message="This invoice could not be opened." /> : <InvoiceDocumentView doc={q.data} />}
    </div>
  );
}
