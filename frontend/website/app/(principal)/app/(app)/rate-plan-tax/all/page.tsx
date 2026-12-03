import { redirect } from "@principal/navigation";

/**
 * Rate plans were saved to a store no order, fee or purchase order read. Tax
 * rules, which purchase orders do use, stay.
 */
export default function AllRatePlansRedirect() {
  redirect("/rate-plan-tax/tax-rule");
}
