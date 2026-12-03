import { redirect } from "@principal/navigation";

/**
 * Late Fee Fine Rule kept its own rules, applied only in the browser at the
 * counter, so they could disagree with the fee structure's late fee. Late fees
 * are set on the structure and added to invoices by its late-fee run.
 */
export default function LateFeeRuleRedirect() {
  redirect("/setup/fee-structure");
}
