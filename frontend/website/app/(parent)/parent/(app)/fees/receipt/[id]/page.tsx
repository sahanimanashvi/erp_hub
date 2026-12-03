"use client";

import Link from "@parent/link";
import { useParams } from "@parent/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { api } from "@skolar/api";
import { ReceiptDocumentView } from "@skolar/ui";
import { ErrorState, Spinner } from "@parent/components/ui";

/**
 * One payment's receipt, to print or save: the proof of payment, apart from the
 * invoice it paid (Parent BUG-051). The server answers only for the family's own.
 */
export default function ParentReceiptPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ["receipt-document", id], queryFn: () => api.receiptDocument(id), enabled: !!id });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4 print:hidden">
        <Link href="/fees" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-ink-800">
          <ArrowLeft className="h-4 w-4" /> Fees
        </Link>
        {q.data && <Link href={`/fees/invoice/${q.data.invoice.id}`} className="text-sm font-medium text-brand-600 hover:text-brand-700">Open the invoice</Link>}
      </div>
      {q.isLoading ? <Spinner /> : q.isError || !q.data ? <ErrorState message="This receipt could not be opened." /> : <ReceiptDocumentView doc={q.data} />}
    </div>
  );
}
