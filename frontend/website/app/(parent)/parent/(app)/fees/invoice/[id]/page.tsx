"use client";

import Link from "@parent/link";
import { useParams } from "@parent/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { api } from "@skolar/api";
import { InvoiceDocumentView } from "@skolar/ui";
import { ErrorState, Spinner } from "@parent/components/ui";
import { inPortal } from "@/lib/portal-nav";

/**
 * One of the child's fee invoices with every payment and its receipt number —
 * the receipt a parent prints or saves as a PDF. The same document the school
 * office prints; the server answers only for the parent's own children.
 */
export default function ParentInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ["invoice-document", id], queryFn: () => api.invoiceDocument(id), enabled: !!id });
  return (
    <div className="space-y-4">
      <Link href="/fees" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-ink-800 print:hidden">
        <ArrowLeft className="h-4 w-4" /> Fees
      </Link>
      {q.isLoading ? <Spinner /> : q.isError || !q.data ? <ErrorState message="This invoice could not be opened." /> : <InvoiceDocumentView doc={q.data} receiptHref={(id) => inPortal("/parent", `/fees/receipt/${id}`)} />}
    </div>
  );
}
