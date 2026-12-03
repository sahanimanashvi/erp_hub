/**
 * Salary loan files (sheet round 9, BUG-124): the approval of one loan, to hand
 * to the employee or keep on file, and the approved-loan list. Built from the
 * same rows the loan screens show (GET /hr/loans), with the shared writers.
 */
import type { api } from "@skolar/api";
import { downloadPdf, downloadXlsx, pdfTable, stamp, type Cell } from "@principal/lib/exports";

export type LoanRow = Awaited<ReturnType<typeof api.staffLoans>>[number];

const rs = (n: number | null | undefined) => `Rs. ${Math.round(Number(n ?? 0)).toLocaleString("en-IN")}`;
const day = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "employee";

/** One loan's approval, as a one-page PDF. */
export function loanApprovalPdf(l: LoanRow, school: string) {
  downloadPdf(`salary-loan-approval-${slug(l.employee_no || l.staff_name)}-${(l.approved_at ?? stamp()).slice(0, 10)}.pdf`, [
    { text: school, size: 16, bold: true, gap: 6 },
    { text: "Salary Loan Approval", size: 13, bold: true, gap: 14 },
    { text: `Employee: ${l.staff_name}${l.employee_no ? ` (${l.employee_no})` : ""}` },
    { text: `Loan amount: ${rs(l.amount)}` },
    { text: `Repayment: ${rs(l.monthly_emi)} a month for ${l.installments} instalment${l.installments === 1 ? "" : "s"}, deducted from salary` },
    { text: `Reason: ${l.reason || "-"}` },
    { text: `Requested on: ${day(l.requested_at)}` },
    { text: `Approved on: ${day(l.approved_at)}`, gap: 12 },
    { text: "Recovery starts with the salary for the month of approval; the last instalment is only what is still owed.", size: 9, gap: 40 },
    { text: "Authorised signatory                                        Employee", size: 10 },
  ]);
}

const HEAD = ["Employee", "Employee No", "Amount (Rs.)", "EMI (Rs.)", "Instalments", "Recovered (Rs.)", "Outstanding (Rs.)", "Reason", "Requested", "Approved"];
const row = (l: LoanRow): Cell[] => [
  l.staff_name, l.employee_no ?? "", Math.round(Number(l.amount)), Math.round(Number(l.monthly_emi)), l.installments,
  Math.round(Number(l.recovered ?? 0)), l.outstanding == null ? "" : Math.round(Number(l.outstanding)), l.reason ?? "", day(l.requested_at), day(l.approved_at),
];

/** The approved loans list, as Excel or PDF. */
export function exportLoans(kind: "pdf" | "xlsx", loans: LoanRow[], school: string) {
  const title = "Approved salary loans";
  if (kind === "xlsx") {
    downloadXlsx(`approved-salary-loans-${stamp()}.xlsx`, [[school], [title], [`Exported ${stamp()}`], [], HEAD, ...loans.map(row)], "Loans");
    return;
  }
  downloadPdf(`approved-salary-loans-${stamp()}.pdf`, [
    { text: school, size: 16, bold: true, gap: 6 },
    { text: title, size: 12, bold: true, gap: 4 },
    { text: `Exported ${stamp()}`, size: 9, gap: 12 },
    ...pdfTable(HEAD.slice(0, 7), loans.map((l) => row(l).slice(0, 7)), [20, 10, 11, 9, 10, 13, 14]),
    { text: "", gap: 8 },
    { text: `Total lent: Rs. ${Math.round(loans.reduce((t, l) => t + Number(l.amount || 0), 0)).toLocaleString("en-IN")}`, bold: true },
  ]);
}
