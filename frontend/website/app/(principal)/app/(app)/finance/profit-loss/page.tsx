import { redirect } from "@principal/navigation";

/**
 * Finance Profit & Loss read only the hand-typed Finance records, so it left out fee receipts,
 * admission payments, refunds and salaries and disagreed with the books.
 * Income & Expenditure is the same report from the ledger, where every money movement posts.
 */
export default function Redirect() {
  redirect("/finance/income-expenditure");
}
