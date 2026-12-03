import { redirect } from "@principal/navigation";

/**
 * Class Fee Type kept fee-head names in a store invoice generation never read.
 * Fee heads are defined on Fee Structure, which is what bills the class.
 */
export default function ClassFeeTypeRedirect() {
  redirect("/setup/fee-structure");
}
