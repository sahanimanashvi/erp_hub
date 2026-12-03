/**
 * Invoice payment.
 *
 * The backend exposes a provider seam (backend/payment-service/app/gateway.py):
 * PAYMENT_PROVIDER is "simulated" (the current default) or "razorpay". The
 * create-order response tells us which is live, so the client branches on data
 * rather than on its own build config.
 *
 *   simulated → key_id is "", there is no checkout UI, and /verify accepts the
 *               order_id alone. Fully exercisable without any credentials.
 *   razorpay  → needs the native checkout SDK. Deliberately NOT wired yet:
 *               react-native-razorpay requires a config plugin and a dev build,
 *               and the server has no live keys configured. The seam below is
 *               where it goes.
 */
import { endpoints } from "../api/endpoints";

export type CheckoutOutcome =
  | { status: "paid" }
  | { status: "unsupported"; provider: string; message: string };

export async function payInvoice(invoiceId: string): Promise<CheckoutOutcome> {
  const order = await endpoints.createPaymentOrder(invoiceId);

  if (order.provider === "simulated") {
    // No gateway round-trip: the server marks it paid on verify.
    await endpoints.verifyPayment(invoiceId, { order_id: order.order_id });
    return { status: "paid" };
  }

  // Razorpay path. Implementation note for whoever wires this up:
  //
  //   import RazorpayCheckout from "react-native-razorpay";
  //   const r = await RazorpayCheckout.open({
  //     key: order.key_id, order_id: order.order_id,
  //     amount: order.amount,          // already in paise
  //     currency: order.currency, name: order.name, description: order.description,
  //   });
  //   await endpoints.verifyPayment(invoiceId, {
  //     order_id: r.razorpay_order_id,
  //     payment_id: r.razorpay_payment_id,
  //     signature: r.razorpay_signature,
  //   });
  //
  // Requires: pnpm add react-native-razorpay, a config plugin entry in app.json,
  // and an EAS dev build — it cannot run in Expo Go.
  return {
    status: "unsupported",
    provider: order.provider,
    message:
      "Card and UPI payments are not available in this build yet. Please pay through the school portal.",
  };
}
