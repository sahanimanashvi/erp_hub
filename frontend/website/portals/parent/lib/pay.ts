// Online fee payment: open a gateway order, run checkout, verify the result.
//
// Works in both provider modes with no branching at the call site:
//  * simulated — no Razorpay, the order completes instantly (dev/demo).
//  * razorpay  — loads Razorpay Checkout, opens it, and verifies the signed
//    result the browser returns.
import { api, type PaymentOrder, type PaymentTxn } from "@skolar/api";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

const RZP_SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";

function loadRazorpay(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = RZP_SCRIPT;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Could not load the payment gateway"));
    document.body.appendChild(s);
  });
}

/** `txn` is the recorded transaction, which the caller renders as a receipt. */
export type PayResult = { status: "paid"; txn: PaymentTxn } | { status: "dismissed" };

/**
 * Pay an invoice online. Resolves when the payment is verified and recorded, or
 * with `dismissed` if the payer closes the gateway without paying. Rejects on a
 * real error (order/verify failure).
 */
export async function payInvoiceOnline(
  invoiceId: string,
  payer?: { name?: string | null; email?: string | null; contact?: string | null; method?: string | null },
): Promise<PayResult> {
  const order: PaymentOrder = await api.createPaymentOrder(invoiceId);

  // Simulated provider: no external checkout — record it straight away.
  if (order.provider !== "razorpay" || !order.key_id) {
    const txn = await api.verifyPayment(invoiceId, {
      order_id: order.order_id,
      payment_id: `sim_${order.order_id}`,
    });
    return { status: "paid", txn };
  }

  await loadRazorpay();
  return new Promise<PayResult>((resolve, reject) => {
    const rzp = new window.Razorpay!({
      key: order.key_id,
      amount: order.amount,
      currency: order.currency,
      name: order.name,
      description: order.description,
      order_id: order.order_id,
      prefill: {
        name: payer?.name ?? undefined,
        email: payer?.email ?? undefined,
        contact: payer?.contact ?? undefined,
        // The family's preferred way to pay (Settings) opens first (Parent BUG-121).
        method: payer?.method ?? undefined,
      },
      theme: { color: "#0A55EB" },
      modal: { ondismiss: () => resolve({ status: "dismissed" }) },
      handler: (resp: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }) => {
        api
          .verifyPayment(invoiceId, {
            order_id: resp.razorpay_order_id,
            payment_id: resp.razorpay_payment_id,
            signature: resp.razorpay_signature,
          })
          .then((txn) => resolve({ status: "paid", txn }))
          .catch(reject);
      },
    });
    rzp.open();
  });
}
