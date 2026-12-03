/** Fee office books and counter tools: day book, GST report, cheque register, advance discount, imprest. */

export type PayMethod = "cash" | "upi" | "card" | "bank" | "cheque" | "online";

export interface FeeDayBook {
  from: string;
  to: string;
  days: Array<{
    date: string;
    receipts: Array<{ id: string; receipt_no: string | null; student: string | null; for: string; invoice_no: string | null; method: PayMethod; reference: string | null; amount: number; source: "fee" | "admission" | "imprest" }>;
    refunds: Array<{ id: string; refund_no: string | null; student: string | null; reason: string | null; method: string | null; reference: string | null; amount: number }>;
    by_method: Record<PayMethod, number>;
    collected: number;
    refunded: number;
    net: number;
    /** Cash taken less cash refunded: what the cash box should hold from the day. */
    cash_in_hand: number;
  }>;
  by_method: Record<PayMethod, number>;
  collected: number;
  refunded: number;
  net: number;
  cash_in_hand: number;
  receipt_count: number;
}

export interface GstReport {
  from: string;
  to: string;
  lines: Array<{ invoice_no: string | null; date: string; student: string | null; item: string; hsn_sac: string | null; rate: number; taxable_value: number; cgst: number; sgst: number; total: number }>;
  by_rate: Array<{ key: string; rate: number; taxable_value: number; cgst: number; sgst: number; total: number; lines: number }>;
  by_hsn: Array<{ key: string; rate: number; taxable_value: number; cgst: number; sgst: number; total: number; lines: number }>;
  total: { taxable_value: number; cgst: number; sgst: number; total: number };
  missing_hsn: number;
}

export type ChequeStatus = "received" | "deposited" | "cleared" | "bounced" | "returned";
export interface FeeCheque {
  id: string;
  invoice_id: string | null;
  student_id: string | null;
  student_name: string | null;
  cheque_no: string;
  bank_name: string;
  branch: string | null;
  amount: number;
  cheque_date: string;
  received_on: string;
  status: ChequeStatus;
  deposited_on: string | null;
  deposit_account: string | null;
  cleared_on: string | null;
  payment_id: string | null;
  receipt_no: string | null;
  bounced_on: string | null;
  bounce_reason: string | null;
  bounce_charge: number;
  bounce_invoice_id: string | null;
  notes: string | null;
  invoice_title: string | null;
  invoice_no: string | null;
}
export interface ChequeRegister {
  items: FeeCheque[];
  summary: {
    to_bank_now: { count: number; amount: number };
    due_this_week: { count: number; amount: number };
    waiting_to_clear: { count: number; amount: number };
    held: { count: number; amount: number };
    bounced: number;
  };
}

export interface AdvanceDiscountOffer {
  offered: boolean;
  reason: string;
  percent?: number;
  last_date?: string | null;
  invoices: Array<{ id: string; invoice_no: string | null; title: string; due_date: string | null; amount: number; discount: number }>;
  total: number;
  discount: number;
  pay_now: number;
}

export interface ImprestAccount {
  student_id: string;
  name: string;
  admission_no: string | null;
  balance: number;
  last_entry: string | null;
}
export interface ImprestStatement {
  student_id: string;
  name: string;
  admission_no: string | null;
  balance: number;
  entries: Array<{ id: string; kind: "deposit" | "charge" | "refund"; amount: number; method: string | null; reference: string | null; description: string | null; entry_date: string; receipt_no: string | null; status: "posted" | "cancelled"; cancelled_reason: string | null; balance: number }>;
}

export interface InvoiceDocument {
  id: string;
  invoice_no: string | null;
  title: string;
  student_name: string | null;
  issued_on: string | null;
  due_date: string | null;
  status: string;
  period_label: string | null;
  notes: string | null;
  terms: string | null;
  subtotal: number;
  discount: number;
  fine: number;
  tax_total: number;
  amount: number;
  amount_paid: number;
  balance: number;
  lines: Array<{ description: string; hsn_sac: string | null; quantity: number; rate: number; discount: number; taxable_value: number; tax_rate: number; cgst: number; sgst: number; amount: number; due_date: string | null }>;
  /** `reference` is the transaction as a family should read it; `days_late` after the due date. */
  payments: Array<{ id?: string; receipt_no: string | null; amount: number; method: string; reference: string | null; date: string; days_late?: number }>;
  /** GST is on for the school and a line is taxed: print as a tax invoice. */
  tax_invoice: boolean;
  school: { name: string; address: string; gstin: string | null; legal_name: string | null; state: string | null; state_code: string | null };
}

/** One payment as its own receipt (GET /api/payments/receipts/{id}/document). */
export interface ReceiptDocument {
  id: string;
  receipt_no: string | null;
  date: string;
  amount: number;
  method: string;
  transaction: string | null;
  status: string;
  collected_by: string | null;
  invoice: { id: string; invoice_no: string | null; title: string; student_name: string | null; due_date: string | null; amount: number; fine: number };
  paid_to_date: number;
  balance_after: number;
  days_late: number;
  school: { name: string; address: string };
}
