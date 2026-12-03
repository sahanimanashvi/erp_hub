/**
 * The arithmetic behind a salary structure template.
 *
 * Shared because three screens have to agree on it: Salary Structure builds the
 * template, Assign Salary Structure copies the resulting figures onto the
 * employee, and Print Payslip has to reconcile against them. Keeping the sum in
 * one place is what makes "net pay = gross − deductions, exactly matching the
 * structure" true rather than a coincidence.
 */

/** How one head contributes: a flat rupee amount, or a percentage of basic. */
export type HeadAmount = { mode: "amount" | "percent"; value: number };

export type StructureData = {
  name: string;
  heads: string[];
  amounts?: Record<string, HeadAmount>;
  date: string;
  enabled: boolean;
};

/** Head labels carry their type, e.g. "PROVIDENT FUND [003] (Deduction)". */
export const isDeduction = (label: string) => /\(deduction\)/i.test(label);

export const inr = (n: number) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");

/**
 * Gross, deductions and net for one template.
 *
 * Percentages are taken on BASIC — the total of the earning heads entered as a
 * flat amount — which is how every payslip in the product is built (basic, then
 * HRA/DA/PF as a share of it). Working it out here rather than at payslip time
 * means the figures the principal approves are the figures that get paid.
 */
export function computeStructure(heads: string[], amounts: Record<string, HeadAmount>) {
  const amountOf = (h: string): HeadAmount => amounts[h] ?? { mode: "amount", value: 0 };
  const basic = heads
    .filter((h) => !isDeduction(h) && amountOf(h).mode === "amount")
    .reduce((sum, h) => sum + (Number(amountOf(h).value) || 0), 0);
  const valueOf = (h: string) => {
    const a = amountOf(h);
    const v = Number(a.value) || 0;
    return a.mode === "percent" ? Math.round((basic * v) / 100) : v;
  };
  const gross = heads.filter((h) => !isDeduction(h)).reduce((s, h) => s + valueOf(h), 0);
  const deductions = heads.filter((h) => isDeduction(h)).reduce((s, h) => s + valueOf(h), 0);
  return { basic, gross, deductions, net: gross - deductions, valueOf };
}

/* ── Statutory heads the Payroll Rules calculate ─────────────────────────────
 *
 * PF, ESI, professional tax and TDS are worked out by Payroll Rules when the
 * school switches them on. A manual "Provident Fund (Deduction)" head in a
 * structure then deducted it twice (sheet round 9, BUG-84): Salary Structure
 * does not offer such a head while its rule is on, and Assign Salary Structure
 * leaves it out of the deductions it copies. Mirrors erp-service
 * app/payroll_engine.py statutory_code / rule_covered_heads: keep them in step.
 */
export type StatutoryCode = "pf" | "esi" | "pt" | "tds";

export const STATUTORY_LABELS: Record<StatutoryCode, string> = {
  pf: "Provident Fund (EPF)",
  esi: "ESI",
  pt: "Professional Tax",
  tds: "Income Tax (TDS)",
};

const STATUTORY_PATTERNS: [StatutoryCode, RegExp][] = [
  ["pf", /\b(e\.?p\.?f|p\.?f|provident\s+fund)\b/i],
  ["esi", /\b(esic?|e\.s\.i\.?|employees?'?\s+state\s+insurance)\b/i],
  ["pt", /\b(professional\s+tax|prof\.?\s*tax|p\.?t)\b/i],
  ["tds", /\b(t\.?d\.?s|income\s+tax)\b/i],
];

/** Which statutory rule a head duplicates, read from its name and code (never its type). */
export function statutoryCodeOf(label: string): StatutoryCode | null {
  const name = label.replace(/\((earning|deduction)\)\s*$/i, "");
  return STATUTORY_PATTERNS.find(([, re]) => re.test(name))?.[0] ?? null;
}

/** The statutory rules a saved payroll_rules document has switched on. */
export function activeStatutory(rules: Partial<Record<StatutoryCode, { enabled?: boolean } | undefined>> | null | undefined): Set<StatutoryCode> {
  return new Set((["pf", "esi", "pt", "tds"] as const).filter((k) => !!rules?.[k]?.enabled));
}

/** The rule a deduction head duplicates while that rule is on, else null. */
export function coveredBy(label: string, active: Set<StatutoryCode>): StatutoryCode | null {
  if (!isDeduction(label)) return null;
  const code = statutoryCodeOf(label);
  return code && active.has(code) ? code : null;
}

/** A salary head's name without its "[code] (Earning)" suffix, lower case. */
const headName = (label: string) => label.replace(/\[[^\]]*\]/g, " ").replace(/\([^)]*\)/g, " ").toLowerCase();

/**
 * Which box a template head lands in, by its NAME and as a whole word (sheet
 * round 9, BUG-99). It was a substring test, so "Standard Allowance" or
 * "Holiday Pay" (both contain "da") went into DA; and every earning entered as a
 * fixed amount went into Basic whatever it was called, so a fixed HRA counted
 * as basic, and payroll's PF (on basic + DA) was taken on it.
 */
export function boxOf(label: string): "basic" | "hra" | "da" | "other" {
  const n = headName(label);
  if (/\bhra\b|house\s*rent/.test(n)) return "hra";
  if (/\bda\b|dearness/.test(n)) return "da";
  if (/\bbasic\b/.test(n)) return "basic";
  return "other";
}

/** Template deduction heads that duplicate a statutory rule that is on (PF twice, and so on). */
export function statutoryClashes(heads: string[], rules: string[]): string[] {
  const test: Array<[string, RegExp]> = [
    ["EPF", /provident|\bepf\b|\bpf\b/],
    ["ESI", /\besi\b|\besic\b|state insurance/],
    ["Professional Tax", /professional\s*tax|\bpt\b/],
    ["TDS", /\btds\b|income\s*tax/],
  ];
  return heads.filter((h) => isDeduction(h) && test.some(([rule, re]) => rules.some((r) => r.startsWith(rule)) && re.test(headName(h))));
}
