import { redirect } from "@principal/navigation";

/**
 * "Accounting" was a free list of income and expense rows that never reached
 * the books: the Trial Balance, Income & Expenditure and Balance Sheet did not
 * include them. Vouchers record the same thing and post to the ledger.
 */
export default function AccountingRedirect() {
  redirect("/finance/vouchers");
}
