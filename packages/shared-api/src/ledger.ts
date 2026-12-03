/** The double-entry ledger (/api/erp/ledger). Amounts are rupees; a balance is positive on the debit side. */

export type LedgerAccountType = "asset" | "liability" | "equity" | "income" | "expense";
export type VoucherType = "receipt" | "payment" | "journal" | "contra";

export interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  acc_type: LedgerAccountType;
  group_name: string;
  is_cash_bank: boolean;
  opening_debit: number;
  opening_credit: number;
  opening_date: string | null;
  /** Used by the automatic postings: renamable, never disabled. */
  system: boolean;
  /** Made from a Finance screen record; its opening balance is set there. */
  from_finance: boolean;
  /** The Finance-screen account this is, lower-cased ("cash" for cash in hand). */
  finance_key: string | null;
  active: boolean;
  debit: number;
  credit: number;
  balance: number;
  balance_side: "Dr" | "Cr" | "";
}

export interface LedgerAccountInput {
  code: string;
  name: string;
  acc_type: LedgerAccountType;
  group_name?: string;
  is_cash_bank?: boolean;
  opening_debit?: number;
  opening_credit?: number;
  opening_date?: string | null;
}

export interface JournalLine {
  id: string;
  account_id: string;
  account_code: string;
  account_name: string;
  debit: number;
  credit: number;
  memo: string | null;
  cleared_on: string | null;
  bank_ref: string | null;
}

export interface JournalEntry {
  id: string;
  entry_no: number;
  entry_date: string;
  voucher_type: VoucherType;
  narration: string;
  reference: string | null;
  source_type: string | null;
  /** Where an automatic entry comes from ("Fee payment", "Payslip", …); null for a voucher. */
  source_label: string | null;
  automatic: boolean;
  reverses_id: string | null;
  reversed: boolean;
  amount: number;
  lines: JournalLine[];
}

export interface JournalEntryInput {
  voucher_type: VoucherType;
  entry_date: string;
  narration?: string;
  reference?: string | null;
  lines: Array<{ account_id: string; debit?: number; credit?: number; memo?: string | null }>;
}

export interface LedgerStatementRow {
  entry_id: string;
  entry_no: number;
  entry_date: string;
  voucher_type: VoucherType;
  particulars: string;
  narration: string;
  reference: string | null;
  source_label: string | null;
  debit: number;
  credit: number;
  memo: string | null;
  balance: number;
}

export interface LedgerStatement {
  account: LedgerAccount;
  opening: number;
  rows: LedgerStatementRow[];
  total_debit: number;
  total_credit: number;
  closing: number;
}

export interface TrialBalance {
  as_of: string;
  rows: Array<LedgerAccount & { closing_debit: number; closing_credit: number }>;
  total_debit: number;
  total_credit: number;
  balanced: boolean;
  opening_difference: number;
}

export interface BalanceSheetGroup {
  group: string;
  total: number;
  accounts: Array<{ id: string; code: string; name: string; amount: number }>;
}

export interface BalanceSheet {
  as_of: string;
  assets: BalanceSheetGroup[];
  liabilities: BalanceSheetGroup[];
  equity: BalanceSheetGroup[];
  surplus: number;
  total_assets: number;
  total_liabilities: number;
  total_equity: number;
  total_liabilities_equity: number;
  balanced: boolean;
}

export interface IncomeExpenditure {
  from: string | null;
  to: string | null;
  income: Array<{ id: string; code: string; name: string; group: string; amount: number }>;
  expenditure: Array<{ id: string; code: string; name: string; group: string; amount: number }>;
  total_income: number;
  total_expenditure: number;
  surplus: number;
}

export interface DayBook {
  from: string;
  to: string;
  entries: JournalEntry[];
  cash_bank: Array<{ id: string; code: string; name: string; opening: number; money_in: number; money_out: number; closing: number }>;
  by_voucher_type: Partial<Record<VoucherType, number>>;
}

export interface Reconciliation {
  account: LedgerAccount;
  as_of: string;
  opening: number;
  book_balance: number;
  uncleared_in: number;
  uncleared_out: number;
  /** What the bank statement should show: the books less what has not reached the bank. */
  bank_balance: number;
  lines: Array<{
    id: string;
    entry_no: number;
    entry_date: string;
    voucher_type: VoucherType;
    narration: string;
    reference: string | null;
    debit: number;
    credit: number;
    cleared_on: string | null;
    bank_ref: string | null;
  }>;
}

export interface TallyImportResult {
  accounts_to_create: Array<{ name: string; tally_group: string | null; acc_type: LedgerAccountType | null; guessed: boolean; is_cash_bank: boolean; opening: number }>;
  /** Ledgers whose Tally group does not say what type of account they are. */
  needs_type: string[];
  vouchers_found: number;
  vouchers_to_import: number;
  already_imported: number;
  problems: string[];
  problem_count: number;
  from: string | null;
  to: string | null;
  total: number;
  committed: boolean;
  by_type: Record<VoucherType, number>;
}

export interface OwnerDashboard {
  from: string;
  to: string;
  cash_flow: {
    opening: number;
    money_in: number;
    money_out: number;
    closing: number;
    accounts: number;
    months: Array<{ month: string; money_in: number; money_out: number; net: number; closing: number }>;
  };
  collections: {
    invoices: number;
    billed: number;
    collected: number;
    outstanding: number;
    overdue: number;
    collection_rate: number | null;
    /** Payments with a record of when they were made; the timing figures come from these. */
    payments_counted: number;
    avg_days_to_pay: number | null;
    paid_on_time_pct: number | null;
  };
  expenditure: number;
  /** Expenditure shared equally over the active students with a class. */
  per_student_cost: number | null;
  active_students: number;
  classes: Array<{ class_id: string; class_name: string; students: number; billed: number; collected: number; cost_share: number; margin: number; fee_per_student: number | null }>;
  admissions: {
    enquiries: number;
    converted: number;
    enrolled: number;
    conversion_rate: number | null;
    marketing_spend: number;
    cost_per_enquiry: number | null;
    cost_per_admission: number | null;
    /** A year's fees billed, per student. */
    value_per_admission: number | null;
    value_to_cost: number | null;
  };
}

export interface OwnerClassStudents {
  from: string;
  to: string;
  cost_per_student: number;
  students: Array<{ id: string; name: string; admission_no: string | null; billed: number; paid: number; outstanding: number; margin: number }>;
}
