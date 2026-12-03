"use client";

/**
 * Setup → Certificate Templates has become Setup → Document Templates.
 *
 * The old screen kept its wording in a settings document, with its own
 * `{placeholder}` syntax, and nothing it held reached the certificates the school
 * actually issued. The real builder covers certificates and every other document
 * — invoices, receipts, report cards, salary slips — with versions, a controlled
 * variable schema and a live preview.
 *
 * Kept as a redirect rather than deleted: this path is in sidebars people have
 * bookmarked and in the routes manifest, and a bookmark that 404s reads as the
 * feature having been taken away.
 */

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

export default function CertificateTemplatesMoved() {
  const router = useRouter();
  useEffect(() => { router.replace("/setup/document-templates"); }, [router]);
  return null;
}
