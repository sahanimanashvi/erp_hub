"use client";

import { useParams } from "@principal/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { InvoiceDocumentView } from "@skolar/ui";
import { Loading } from "@principal/lib/ledger-ui";

/**
 * A fee invoice as a printable document (shared with the student and parent
 * portals, so every copy matches): lines, GST when it applies, and each payment
 * received with its receipt number.
 */
export default function InvoiceDocumentPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ["invoice-document", id], queryFn: () => api.invoiceDocument(id) });
  if (q.isLoading) return <Loading />;
  if (!q.data) return <p className="text-sm text-rose-600">This invoice could not be found.</p>;
  return <InvoiceDocumentView doc={q.data} />;
}
