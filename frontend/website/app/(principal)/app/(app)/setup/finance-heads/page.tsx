"use client";

/**
 * Setup → Income & Expense Heads has become Finance → Income And Expense Head.
 *
 * Both edited the same `fin-head` records. This one surrounded them with an
 * invented chart, KPIs, budgets and activity feed, and categories that were
 * never saved.
 *
 * Kept as a redirect so bookmarks and older links still land somewhere real.
 */

import { useEffect } from "react";
import { useRouter } from "@principal/navigation";

export default function FinanceHeadsMoved() {
  const router = useRouter();
  useEffect(() => { router.replace("/finance/head"); }, [router]);
  return null;
}
