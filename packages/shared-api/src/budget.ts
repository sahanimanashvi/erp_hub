/** The yearly budget (planned against the ledger's actual figures) and the capital expenditure plan. */

type Totals = { budget: number; actual: number; ytd_budget: number; ytd_actual: number; unbudgeted: number };

export interface BudgetReport {
  fy_start: string;
  fy_label: string;
  /** "Apr 2026" … "Mar 2027" */
  months: string[];
  /** Months of the year that have begun (0–12); the year-to-date figures run through these. */
  elapsed: number;
  budget: { id: string; status: "draft" | "approved"; notes: string | null; approved_at: string | null } | null;
  lines: Array<{
    account_id: string; code: string; name: string; acc_type: "income" | "expense"; group: string; note: string | null;
    months: number[]; annual: number; actual_months: number[]; actual: number; ytd_budget: number; ytd_actual: number;
    /** Positive is good: income above plan, or spending below it. */
    variance: number; ytd_variance: number; used_pct: number | null;
  }>;
  unbudgeted: Array<{ account_id: string; code: string; name: string; acc_type: "income" | "expense"; group: string; actual: number; actual_months: number[] }>;
  income: Totals;
  expense: Totals;
  surplus: { budget: number; actual: number; ytd_budget: number; ytd_actual: number };
  capex: CapexSummary;
  accounts: Array<{ account_id: string; code: string; name: string; acc_type: "income" | "expense"; group: string }>;
}

export interface CapexSummary {
  items: number;
  proposed: number;
  approved: number;
  committed: number;
  spent: number;
}

export type CapexStatus = "proposed" | "approved" | "rejected" | "ordered" | "completed" | "deferred";
export type CapexCategory = "building" | "furniture" | "it" | "lab" | "vehicle" | "sports" | "library" | "equipment" | "other";
export type CapexFunding = "own_funds" | "loan" | "grant" | "donation" | "fee_reserve";

export interface CapexItem {
  id: string;
  fy_start: string;
  title: string;
  category: CapexCategory;
  department: string | null;
  priority: "high" | "medium" | "low";
  est_cost: number;
  /** "YYYY-MM" */
  planned_month: string | null;
  funding: CapexFunding;
  justification: string | null;
  vendor: string | null;
  status: CapexStatus;
  decision_note: string | null;
  decided_at: string | null;
  actual_cost: number | null;
  completed_on: string | null;
  over_by: number | null;
  carried_to?: string | null;
}

export interface CapexInput {
  fy_start: string;
  title: string;
  category: CapexCategory;
  department?: string | null;
  priority: "high" | "medium" | "low";
  est_cost: number;
  planned_month?: string | null;
  funding: CapexFunding;
  justification?: string | null;
}

export interface CapexPlan {
  fy_start: string;
  fy_label: string;
  items: CapexItem[];
  summary: CapexSummary;
  by_category: Array<{ category: CapexCategory; amount: number }>;
}
