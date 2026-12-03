import { redirect } from "@principal/navigation";

/**
 * Manage Class Fee was a second invoice generator (fee items) beside the fee
 * engine, and nothing stopped a class being billed by both. Fee Structure sets
 * what a class pays, with instalments, tax, concessions and a dry run.
 */
export default function ManageClassFeeRedirect() {
  redirect("/setup/fee-structure");
}
