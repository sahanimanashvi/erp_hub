"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "@principal/link";
import { usePathname, useRouter } from "@principal/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart3,
  BookOpen,
  Building2,
  DoorOpen,
  Library,
  Sparkles,
  Briefcase,
  Bus,
  CalendarCheck,
  ChevronDown,
  ClipboardList,
  ListChecks,
  CreditCard,
  Globe,
  GraduationCap,
  Landmark,
  Layers,
  LayoutDashboard,
  School,
  Megaphone,
  Package,
  ScrollText,
  Search,
  Settings,
  UserCog,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import { cn, shellAside, shellNavActive, shellNavIdle } from "@skolar/ui";
import { api, pageForInstitution, pageInPlan } from "@skolar/api";
import { usePermissions } from "@principal/lib/permissions";
import { useOfficeAccess } from "@principal/lib/office-access";
import { useInstitutionType, usePlanModules } from "@principal/lib/plan-modules";
import { useSchools } from "@principal/lib/schools";
import { useSchoolLogo } from "@principal/lib/school-branding";

// Maps a nav href to its RBAC module key. An item is hidden when the module is
// disabled for the school or the user lacks its ".view" permission. Items with no
// mapping are always shown (roadmap/utility pages without a governed module).
const MODULE_BY_HREF: Record<string, string> = {
  "/students": "students",
  "/students/documents": "students",
  "/students/apaar": "students",
  "/staff": "staff",
  "/staff/add": "staff",
  "/staff/designation": "staff",
  "/staff/department": "staff",
  "/staff/upload": "staff",
  "/staff/id-print": "staff",
  "/staff/transfers": "staff",
  "/staff/exits": "staff",
  "/parents": "parents",
  "/hr": "payroll",
  "/admissions": "admissions",
  "/enquiries": "enquiries",
  "/certificates": "certificates",
  "/udise": "udise",
  "/academics": "academics",
  "/timetable": "timetable",
  "/courses": "homework",
  "/exams": "exams",
  "/activities": "activities",
  "/activities/participation": "activities",
  "/achievements": "achievements",
  "/attendance": "attendance",
  "/attendance/periods": "attendance",
  "/attendance/subject-wise": "attendance",
  "/leave": "leave",
  "/discipline": "discipline",
  "/behaviour": "behaviour",
  "/library": "library",
  "/transport": "transport",
  "/transport/drivers": "transport",
  "/transport-setup": "transport",
  "/hostel": "hostel",
  "/hostel/rooms": "hostel",
  "/hostel/registrations": "hostel",
  "/hostel/passes": "hostel",
  "/hostel/mess": "hostel",
  "/hostel/complaints": "hostel",
  "/hostel/billing": "hostel",
  "/inventory": "inventory",
  "/visitors": "visitors",
  "/billing": "fees",
  "/accounting": "accounting",
  "/finance/chart-of-accounts": "accounting",
  "/finance/vouchers": "accounting",
  "/finance/budget": "accounting",
  "/finance/capex": "accounting",
  "/finance/ledger": "accounting",
  "/finance/day-book": "accounting",
  "/finance/bank-reconciliation": "accounting",
  "/finance/trial-balance": "accounting",
  "/finance/income-expenditure": "accounting",
  "/finance/balance-sheet": "accounting",
  "/finance/tally-import": "accounting",
  "/finance/tally-export": "accounting",
  "/finance/owner-dashboard": "accounting",
  "/finance/group": "accounting",
  "/notices": "notices",
  "/events": "events",
  "/gallery": "gallery",
  "/analytics": "reports",
  "/members": "users",
};

// The complete School ERP navigation as collapsible top-level modules (each opens
// its own sub-pages), ordered like the reference school-ERP structure. Every extra
// module the ERP already had is preserved — folded into the closest module or kept
// as its own. `href` = a direct link; `children` = a module that expands.
/** A page of a module; `stage` is the step of the module's work it belongs to, in order (it groups the sidebar). */
type NavChild = { href: string; label: string; stage?: string };
type NavModule = { label: string; icon: typeof Users; href?: string; children?: NavChild[] };

/**
 * Pages whose screen exists but has nothing behind it — no `api.*` call and no
 * data hook. Listed as EXACT hrefs, not route prefixes: badging by prefix marked
 * whole modules "Soon" when most of their pages worked. Fees, for instance, has
 * five working sub-pages and was wrongly greyed out in its entirety.
 *
 * Regenerate by checking each sidebar href's page.tsx for `api.*` or an import
 * from @/lib/(records|academics|hooks). Current count: 97 of 208 pages.
 * Delete an entry the moment its page is wired.
 */
/**
 * Pages that genuinely are not connected yet.
 *
 * This list had drifted badly: 93 hrefs carried the amber "Soon" pill while
 * only 31 of them were unbuilt. Sixty-one working pages were telling people not
 * to bother with them — every one of the twelve certificate pages, which render
 * a real CertificateForm and POST /api/erp/certificates; /students/add, which
 * re-exports the Start Admission form; /notices, /events, /gallery, /hostel,
 * /discipline, /healthcare and fifty more. A badge that is wrong two times in
 * three is worse than no badge, because the pages it hides are the ones people
 * then never find.
 *
 * What stays is a page whose component tree makes NO API call at all — a filter
 * bar over hard-coded options and a button that fetches nothing, which is the
 * more misleading failure: it looks finished until you press it.
 *
 * Checked, not guessed: each entry's page and the components it imports were
 * read for `api.*` calls, and the endpoints behind the ones removed were run
 * against the backend. Re-check with tool/audit_soon.py before editing by hand.
 */
const SOON = new Set<string>([
  // Empty: every page in the sidebar is wired. tool/audit_soon.py re-checks this,
  // following lib/ hooks as well as components/ (it used to follow components/
  // only, which is how twenty wired pages came to be badged).
]);

/** True when this exact page is not wired up yet. */
const isSoon = (href?: string) => !!href && SOON.has(href);

/** Every child of this module is unbuilt — badge the parent instead of each row. */
const allSoon = (kids?: { href: string }[]) => !!kids?.length && kids.every((k) => isSoon(k.href));

function SoonPill({ className = "" }: { className?: string }) {
  return (
    <span
      title="Coming soon — this page is not connected yet"
      className={`shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-700 ${className}`}
    >
      Soon
    </span>
  );
}

// The school ERP as one module per area of work: every step of an area lives in its module (all of admission
// under Admissions, all of transport and tracking under Transport & Tracking, and so on), in the order the work
// is done. Only the grouping is decided here: every page keeps its address, so links, bookmarks and notification
// targets still work, and plan gating and permissions still apply page by page (useNavVisible). Reports and
// Setup follow as their own modules below.

/** Pages that are a tab of a merged page, and the menu entry that lights for them. */
const NAV_TAB_OF: Record<string, string> = {
  "/staff/upload": "/hr", // Upload Employees is a button on HR now, not a menu item (sheet round 9, BUG-18)
  "/online-class/all": "/online-class/add", // one Online Classes page: schedule + every class (sheet round 9, BUG-29)
  "/study-documents/create": "/study-documents/view", // Create is a pop-up on View Study Document (sheet round 9, BUG-25)
  "/homework/download-report": "/homework/update-report", // its downloads are on Update Homework Report (sheet round 9, BUG-33)
  "/homework/create": "/homework/manage", // Create Homework / Assignment open from Homework & Assignments (sheet round 9, BUG-23)
  "/payments/monthly-fee": "/payments/student-fee", // Fee Payment's Monthly Fees tab (sheet round 9, BUG-40)
  "/fees/concessions": "/setup/fee-structure", // menu entry removed; awards open from the Concessions tab (sheet round 9, BUG-45)
  "/reports/receipt-details": "/reports/receipt-pdf", // receipts PDF and Excel are one page (sheet round 9, BUG-47)
  "/reports/due-payment-detail": "/reports/due-payment", // Due Detail tab (sheet round 9, BUG-48)
  "/communication/student-app": "/communication/student", // its "Bell / App only" sends the same (sheet round 9, BUG-49)
  "/configuration/sms-balance": "/communication/student", // Communication Reports removed (sheet round 9, BUG-52)
  "/configuration/whatsapp-balance": "/communication/whatsapp", // Communication Reports removed (sheet round 9, BUG-52)
  "/admissions/upload-enquiry": "/enquiries", // Upload Enquiry is a button on the Enquiry Board (sheet round 9, BUG-57)
  "/reports/new-admission": "/admissions/analytics", // New Admission Report left the menu (sheet round 9, BUG-70)
  "/employee-leave/leave-assign": "/leave", // Assign Leave button on Leave (sheet round 9, BUG-92)
  "/employee-leave/add-leave": "/leave", // Add Employee Leave button on Leave (sheet round 9, BUG-97)
  "/website/settings": "/website/templates", // Design (BUG-143)
  "/staff/id-print": "/students/id-print", // ID Card Print (BUG-144)
  "/mobile-app/create-parent-login": "/mobile-app/parent-login-manage", // Parent Logins (BUG-013)
  "/product-inventory/category": "/setup/inventory", // one category master in Inventory Setup (sheet round 11, BUG-141)
};

export const NAV: NavModule[] = [
  { label: "Dashboard", icon: LayoutDashboard, children: [
    { href: "/dashboard", label: "Dashboard" },
    { href: "/early-warning", label: "At-Risk Students" },
    { href: "/audit", label: "Activity Log" },
  ] },
  // College only (pageForInstitution hides /college for schools): the structure the college ERP works from.
  { label: "College", icon: School, children: [
    { href: "/college", label: "College Overview", stage: "Overview" },
    { href: "/college/departments", label: "Departments", stage: "Structure" },
    { href: "/college/programmes", label: "Programmes & Branches", stage: "Structure" },
    { href: "/college/batches", label: "Batches & Semesters", stage: "Batches" },
    { href: "/college/courses", label: "Courses & Credits", stage: "Courses" },
    { href: "/college/registration", label: "Course Registration", stage: "Courses" },
    { href: "/college/attendance", label: "Class Attendance", stage: "Attendance" },
    { href: "/college/eligibility", label: "Attendance & Eligibility", stage: "Attendance" },
    { href: "/college/fees", label: "Semester Fees", stage: "Fees" },
    { href: "/college/fee-billing", label: "Semester Fee Billing", stage: "Fees" },
    { href: "/college/examiners", label: "Examiners", stage: "Results" },
    { href: "/college/marks", label: "Marks Entry", stage: "Results" },
    { href: "/college/results", label: "Results & SGPA / CGPA", stage: "Results" },
    { href: "/college/supplementary", label: "Supplementary Exams", stage: "Results" },
    { href: "/college/progression", label: "Progression (ATKT)", stage: "Results" },
    { href: "/college/outcomes", label: "Programme Outcomes", stage: "Outcomes" },
    { href: "/college/course-outcomes", label: "Course Outcomes & Mapping", stage: "Outcomes" },
    { href: "/college/attainment", label: "Outcome Attainment", stage: "Outcomes" },
    { href: "/college/placement", label: "Placement Drives", stage: "Placement" },
    { href: "/college/placement/companies", label: "Recruiting Companies", stage: "Placement" },
    { href: "/college/placement/report", label: "Placement Report", stage: "Placement" },
    { href: "/college/grievances", label: "Student Grievances", stage: "Welfare" },
    { href: "/college/alumni", label: "Alumni", stage: "Welfare" },
    { href: "/college/naac", label: "NAAC Data", stage: "Quality" },
    { href: "/college/iqac", label: "IQAC Meetings", stage: "Quality" },
    { href: "/college/aishe", label: "AISHE", stage: "Quality" },
  ] },
  { label: "Admissions", icon: ClipboardList, children: [
    { href: "/setup/admission", label: "Admission Settings", stage: "Set up" },
    { href: "/admissions/source", label: "Enquiry Sources", stage: "Set up" },
    { href: "/admissions/campaigns", label: "Admission Campaigns", stage: "Set up" },
    { href: "/admissions/enquiry", label: "New Enquiry", stage: "Enquiry" },
    { href: "/enquiries", label: "Enquiries", stage: "Enquiry" },
    { href: "/admissions/fee-estimator", label: "Fee Calculator", stage: "Enquiry" },
    { href: "/admissions", label: "Applications", stage: "Pipeline" },
    { href: "/admissions/start", label: "New Admission", stage: "Admit" },
    { href: "/admissions/analytics", label: "Admission Reports", stage: "Reports" },
    { href: "/admissions/catchment", label: "Area-wise Admissions", stage: "Reports" },
    { href: "/admissions/enquiry-report", label: "Enquiry Report", stage: "Reports" },
    { href: "/admissions/payments", label: "Application Fees", stage: "Reports" },
  ] },
  { label: "Students", icon: UsersRound, children: [
    { href: "/students", label: "All Students", stage: "Records" },
    { href: "/migration", label: "Import Students", stage: "Records" },
    { href: "/students/bulk-update", label: "Bulk Edit", stage: "Records" },
    { href: "/students/elective-mapping", label: "Elective Subjects", stage: "Records" },
    { href: "/students/documents", label: "Student Documents", stage: "Records" },
    { href: "/students/apaar", label: "APAAR IDs", stage: "Records" },
    { href: "/parents", label: "Parents", stage: "Parents" },
    // One screen for creating and managing parent logins (BUG-013); the old
    // /mobile-app/create-parent-login address still opens it (NAV_TAB_OF).
    { href: "/mobile-app/parent-login-manage", label: "Parent App Logins", stage: "Parents" },
    { href: "/activities", label: "Activities", stage: "Activities" },
    { href: "/activities/participation", label: "Activity Participation", stage: "Activities" },
    { href: "/achievements", label: "Achievements", stage: "Activities" },
    { href: "/discipline", label: "Discipline", stage: "Conduct & health" },
    { href: "/behaviour", label: "Behaviour", stage: "Conduct & health" },
    { href: "/healthcare", label: "Health Records", stage: "Conduct & health" },
    { href: "/medical-room", label: "Medical Room", stage: "Conduct & health" },
    { href: "/students/promote", label: "Promote Students", stage: "Promotion" },
  ] },
  { label: "Staff", icon: UserCog, children: [
    // Steps like every other module (27 Nov). "HR Overview", not "HR", so it is
    // not mistaken for the HR & Payroll module below; the page title matches.
    { href: "/hr", label: "HR Overview", stage: "Records" },
    { href: "/staff", label: "All Staff", stage: "Records" },
    { href: "/staff/add", label: "Add Staff", stage: "Records" },
    { href: "/employee-salary/payroll-details", label: "Bank & Pay Details", stage: "Pay details" },
    { href: "/staff/transfers", label: "Staff Transfers", stage: "Moves" },
  ] },
  { label: "Academics", icon: Layers, children: [
    { href: "/academics", label: "Classes & Subjects", stage: "Session & classes" },
    { href: "/academics/session", label: "Academic Sessions", stage: "Session & classes" },
    // Add Class has no entry of its own: Classes & Subjects opens it (Principal
    // BUG-026), and /academics/class still works for links and bookmarks.
    { href: "/academics/class-details", label: "Classes & Sections", stage: "Session & classes" },
    { href: "/academics/subject", label: "Subjects", stage: "Subjects" },
    { href: "/academics/non-subject", label: "Co-Scholastic Areas", stage: "Subjects" },
    { href: "/academics/subject-mapping", label: "Subjects & Teachers", stage: "Subjects" },
    // Two modules: the Calendar (holidays and events together, with Add Event,
    // Add Holiday and Add Exam) and the Planner (the year's closed and working
    // days). Holiday Calendar was the Calendar again with the events left out;
    // its address now opens the Calendar.
    { href: "/academic-calendar", label: "Academic Calendar", stage: "Calendar" },
    { href: "/holiday/add", label: "Holidays", stage: "Calendar" },
    { href: "/planner", label: "Planner", stage: "Calendar" },
    { href: "/timetable", label: "Timetable", stage: "Timetable" },
    { href: "/academics/syllabus-bank", label: "Syllabus Bank", stage: "Syllabus" },
    { href: "/academics/syllabus", label: "Add Syllabus", stage: "Syllabus" },
    { href: "/academics/manage-syllabus", label: "Manage Syllabus", stage: "Syllabus" },
    { href: "/lecture-topics", label: "Topics Taught", stage: "Syllabus" },
  ] },
  { label: "Learning", icon: BookOpen, children: [
    { href: "/courses", label: "Courses", stage: "Courses & material" },
    { href: "/study-documents/view", label: "Study Material", stage: "Courses & material" },
    { href: "/online-class/add", label: "Online Classes", stage: "Online classes" },
    { href: "/virtual-classroom", label: "Virtual Classroom", stage: "Online classes" },
    { href: "/smart-board", label: "Smart Board", stage: "Online classes" },
    { href: "/homework/manage", label: "Homework", stage: "Homework" },
    { href: "/homework/update-report", label: "Homework Status", stage: "Homework" },
  ] },
  { label: "Attendance", icon: CalendarCheck, children: [
    { href: "/attendance/settings", label: "Attendance Rules", stage: "Set up" },
    { href: "/attendance/notifications", label: "Absence Alerts", stage: "Set up" },
    { href: "/biometric", label: "Biometric Devices", stage: "Set up" },
    { href: "/attendance/student", label: "Mark Attendance", stage: "Mark" },
    { href: "/attendance/student-daily", label: "Daily Register", stage: "Mark" },
    { href: "/attendance/periods", label: "Period Attendance", stage: "Mark" },
    { href: "/attendance/employee", label: "Staff Attendance", stage: "Mark" },
    { href: "/attendance/smart-card", label: "RFID Card Attendance", stage: "Mark" },
    { href: "/attendance/late-early", label: "Late Arrivals & Early Leaves", stage: "Mark" },
    { href: "/attendance", label: "Attendance Overview", stage: "Review" },
    { href: "/attendance/calendar", label: "Attendance Calendar", stage: "Review" },
    { href: "/attendance/subject-wise", label: "Subject-wise Attendance", stage: "Review" },
    { href: "/attendance/correction", label: "Attendance Correction", stage: "Review" },
    { href: "/attendance/devices/logs", label: "Biometric Logs", stage: "Review" },
    // One entry for employees' attendance; its page opens All employees (BUG-75).
    { href: "/attendance/employee-view", label: "Staff Attendance Report", stage: "Review" },
    // Download Student Attendance, the Monthly Report and the Class (all classes)
    // Report open from Attendance Overview's buttons rather than three more menu
    // entries beside it (Principal BUG-74, BUG-76); their addresses still work.
  ] },
  { label: "Exams & Results", icon: GraduationCap, children: [
    { href: "/exam-management/grading-setup", label: "Grading System", stage: "Set up" },
    { href: "/exam-management/manage-exam", label: "Exams", stage: "Set up" },
    { href: "/exam-management/manage-schedule", label: "Date Sheet", stage: "Schedule" },
    // View Exam Schedule and Publish Exam Schedule are buttons on each exam's
    // row in Manage Exam now, not menu entries of their own (Principal
    // BUG-82); their addresses open Manage Exam.
    { href: "/exam-management/hall-detail", label: "Exam Rooms", stage: "Halls & tickets" },
    // Exam Hall Plan is a panel of Exam Sitting Plan now (BUG-88); its address opens it.
    { href: "/exam-management/sitting-plan", label: "Seating Plan", stage: "Halls & tickets" },
    { href: "/exam-management/hall-ticket", label: "Admit Cards", stage: "Halls & tickets" },
    // Beside Student Exam Attendance, the register it prints for (Principal BUG-97).
    { href: "/exam-management/attendance-card", label: "Exam Attendance Sheet", stage: "Conduct" },
    { href: "/exam-management/student-exam-attendance", label: "Student Exam Attendance", stage: "Conduct" },
    // View Exam Attendance is Student Exam Attendance read-only now (BUG-98); its address redirects.
    { href: "/online-exams", label: "Online Exam / Quiz", stage: "Conduct" },
    // Add Exam Result was the same sheet as Manage Exam Result; marks are entered
    // and corrected there now (Principal BUG-103). Its address still works.
    // The one marks page: all subjects or one, and Excel upload (BUG-104, BUG-107).
    // Manage Exam Result and Upload Marks from Excel redirect to it.
    { href: "/result-management/manage-all-exam-result", label: "Enter Marks", stage: "Marks" },
    { href: "/result-management/view-all-exam-result", label: "Results", stage: "Marks" },
    { href: "/result-management/manage-nonsubject-result", label: "Co-Scholastic Grades", stage: "Marks" },
    // View NonSubject Result is Manage NonSubject Result view-only now (BUG-108); its address redirects.
    { href: "/behaviour/assessment", label: "Student Assessment", stage: "Marks" },
    { href: "/result-management/publish-exam-result", label: "Publish Results", stage: "Publish" },
    // Report Card Remarks is Step 2 of Report Cards now (BUG-110); its address opens that step.
    { href: "/result-management/generate-report-card", label: "Report Cards", stage: "Publish" },
    // Merit list and performance on one page, two tabs (BUG-114); Performance
    // Analysis's address opens its tab.
    { href: "/result-management/merit-list", label: "Result Analysis", stage: "Analysis" },
  ] },
  { label: "Fees", icon: CreditCard, children: [
    { href: "/fees/class-fee-structure", label: "Fee Structure", stage: "Set up" },
    { href: "/setup/fees", label: "Instalment Plans", stage: "Set up" },
    { href: "/setup/fee-structure", label: "Concessions", stage: "Set up" },
    { href: "/fees/settings", label: "Fee Settings", stage: "Set up" },
    { href: "/billing", label: "Fee Invoices", stage: "Collect" },
    { href: "/payments/student-fee", label: "Collect Fee", stage: "Collect" },
    { href: "/payments/add-fee", label: "Record Payment", stage: "Collect" },
    { href: "/payments/demand-receipt", label: "Fee Demand Slip", stage: "Collect" },
    { href: "/fees/cheques", label: "Cheque Register", stage: "Collect" },
    { href: "/fees/imprest", label: "Advance Balances", stage: "Collect" },
    { href: "/fees/refunds", label: "Fee Refunds", stage: "Adjust" },
    { href: "/payments/bulk-discount", label: "Bulk Concession", stage: "Adjust" },
    { href: "/payments/bulk-extra-fee", label: "Add Extra Fee", stage: "Adjust" },
    { href: "/fees/day-book", label: "Daily Collection", stage: "Reports" },
    { href: "/payments/receipts", label: "Payment Receipts", stage: "Reports" },
    { href: "/reports/receipt-pdf", label: "Download Receipts", stage: "Reports" },
    { href: "/reports/due-payment", label: "Fee Defaulters", stage: "Reports" },
    { href: "/reports/receipt-revert", label: "Cancelled Receipts", stage: "Reports" },
    { href: "/fees/gst-report", label: "GST Report", stage: "Reports" },
  ] },
  { label: "Accounts", icon: Landmark, children: [
    { href: "/finance/chart-of-accounts", label: "Chart of Accounts", stage: "Set up" },
    { href: "/finance/account", label: "Bank & Cash Accounts", stage: "Set up" },
    { href: "/finance/head", label: "Income & Expense Heads", stage: "Set up" },
    { href: "/finance/tally-import", label: "Import from Tally", stage: "Set up" },
    { href: "/finance/tally-export", label: "Export to Tally", stage: "Set up" },
    { href: "/finance/vouchers", label: "Vouchers", stage: "Record" },
    { href: "/finance/income", label: "Record Income", stage: "Record" },
    { href: "/finance/expense", label: "Record Expense", stage: "Record" },
    { href: "/finance/transfer", label: "Fund Transfer", stage: "Record" },
    { href: "/finance/ledger", label: "Ledger", stage: "Books" },
    { href: "/finance/day-book", label: "Day Book", stage: "Books" },
    { href: "/finance/bank-reconciliation", label: "Bank Reconciliation", stage: "Books" },
    { href: "/finance/budget", label: "Budget", stage: "Plan" },
    { href: "/finance/capex", label: "Capital Expense Plan", stage: "Plan" },
    { href: "/finance/owner-dashboard", label: "Management Dashboard", stage: "Reports" },
    { href: "/finance/group", label: "Group Fee Analytics", stage: "Reports" },
    { href: "/finance/trial-balance", label: "Trial Balance", stage: "Reports" },
    { href: "/finance/income-expenditure", label: "Income & Expenditure", stage: "Reports" },
    { href: "/finance/balance-sheet", label: "Balance Sheet", stage: "Reports" },
  ] },
  { label: "HR & Payroll", icon: Briefcase, children: [
    { href: "/staff/department", label: "Departments", stage: "Set up" },
    { href: "/staff/designation", label: "Designations & Access", stage: "Set up" },
    { href: "/employee-leave/leave-type", label: "Leave Types", stage: "Set up" },
    { href: "/employee-salary/salary-head", label: "Salary Components", stage: "Set up" },
    { href: "/employee-salary/salary-structure", label: "Salary Structure", stage: "Set up" },
    { href: "/employee-salary/payroll-rules", label: "Payroll Rules", stage: "Set up" },
    { href: "/employee-salary/pay-scales", label: "Pay Scales", stage: "Set up" },
    { href: "/work-allocation", label: "Duty Allocation", stage: "Work" },
    { href: "/duty-monitoring", label: "Duty Monitoring", stage: "Work" },
    { href: "/leave", label: "Leave", stage: "Leave" },
    { href: "/employee-leave/apply-leave", label: "Apply Leave", stage: "Leave" },
    { href: "/employee-leave/approve-leave", label: "Leave Approvals", stage: "Leave" },
    { href: "/employee-salary/assign-structure", label: "Assign Salary Structure", stage: "Pay" },
    { href: "/employee-salary/revisions", label: "Salary Revisions & Increments", stage: "Pay" },
    { href: "/employee-salary/create-payment", label: "Run Payroll", stage: "Pay" },
    { href: "/employee-salary/payment-process", label: "Pay Salaries", stage: "Pay" },
    { href: "/employee-salary/delete-pending", label: "Cancel Pending Payroll", stage: "Pay" },
    { href: "/employee-salary/print-payslip", label: "Payslips", stage: "Pay" },
    { href: "/employee-salary/register", label: "Salary Register & Files", stage: "Pay" },
    { href: "/employee-salary/create-loan", label: "New Staff Loan", stage: "Loans" },
    { href: "/employee-salary/approve-loan", label: "Loan Approvals", stage: "Loans" },
    { href: "/employee-salary/approved-loan", label: "Active Loans", stage: "Loans" },
    { href: "/staff/exits", label: "Staff Exits", stage: "Exit" },
  ] },
  { label: "Transport", icon: Bus, children: [
    { href: "/transport-setup", label: "Transport Setup", stage: "Set up" },
    { href: "/fees/transport-fee-type", label: "Transport Fee Slabs", stage: "Set up" },
    { href: "/transport/vehicle", label: "Vehicles", stage: "Fleet" },
    { href: "/transport/driver", label: "Drivers", stage: "Fleet" },
    { href: "/transport/drivers", label: "Driver Alerts", stage: "Fleet" },
    { href: "/transport/stoppage", label: "Bus Stops", stage: "Routes" },
    { href: "/transport/route", label: "Routes", stage: "Routes" },
    { href: "/transport/assign-stoppage", label: "Route Stops", stage: "Routes" },
    { href: "/transport", label: "Transport Overview", stage: "Students" },
    { href: "/transport/assign-student", label: "Assign Students", stage: "Students" },
    { href: "/transport/requests", label: "Transport Requests", stage: "Students" },
    { href: "/fees/transport-fee-manage", label: "Transport Fees", stage: "Students" },
    { href: "/students/pickup-id", label: "Pickup Cards", stage: "Students" },
    { href: "/tracking", label: "Live Bus Tracking", stage: "Track" },
    { href: "/transport/student-report", label: "Student Transport Report", stage: "Reports" },
  ] },
  { label: "Library", icon: Library, children: [
    { href: "/setup/library", label: "Library Setup", stage: "Set up" },
    { href: "/library/catalog", label: "Books", stage: "Catalogue" },
    { href: "/library", label: "Issue & Return", stage: "Issue & return" },
    { href: "/library/issue", label: "Quick Issue (Scan)", stage: "Issue & return" },
  ] },
  { label: "Hostel", icon: Building2, children: [
    { href: "/setup/hostel", label: "Hostel Setup", stage: "Set up" },
    { href: "/hostel/registrations", label: "Hostel Registration", stage: "Rooms & residents" },
    { href: "/hostel/rooms", label: "Rooms & Beds", stage: "Rooms & residents" },
    { href: "/hostel", label: "Residents", stage: "Rooms & residents" },
    { href: "/hostel/passes", label: "Gate Passes & Leave", stage: "Daily" },
    { href: "/hostel/mess", label: "Mess", stage: "Daily" },
    { href: "/hostel/complaints", label: "Hostel Complaints", stage: "Daily" },
    { href: "/hostel/billing", label: "Hostel Fees", stage: "Billing" },
    { href: "/students/hostel-report", label: "Hostel Student Report", stage: "Reports" },
  ] },
  { label: "Inventory", icon: Package, children: [
    { href: "/setup/inventory", label: "Inventory Setup", stage: "Set up" },
    // Product Category left the menu: Inventory Setup → Categories is the one
    // category master (sheet round 11, BUG-141). Its old address still opens (NAV_TAB_OF).
    { href: "/product-inventory/product", label: "Items", stage: "Set up" },
    { href: "/product-inventory/additional-fields", label: "Item Custom Fields", stage: "Set up" },
    { href: "/rate-plan-tax/tax-rule", label: "Tax Rules", stage: "Pricing & tax" },
    { href: "/procurement", label: "Purchase Orders", stage: "Orders" },
    { href: "/inventory", label: "Stock Overview", stage: "Stock" },
    { href: "/product-inventory/stock-in", label: "Stock In", stage: "Stock" },
    { href: "/product-inventory/stock-out", label: "Stock Out", stage: "Stock" },
    { href: "/product-inventory/stock", label: "Stock Levels", stage: "Stock" },
    // The Student Store: its own products and stock, apart from School Inventory (sheet round 11, BUG-152).
    { href: "/orders/products", label: "Store Products", stage: "Student Store" },
    { href: "/orders/stock-in", label: "Store Inventory In", stage: "Student Store" },
    { href: "/orders/stock", label: "Store Stock", stage: "Student Store" },
    { href: "/orders/add", label: "New Store Order", stage: "Student Store" },
    { href: "/orders/my", label: "Order Fulfilment", stage: "Student Store" },
    { href: "/orders/all", label: "All Store Orders", stage: "Student Store" },
    { href: "/orders/stock-out", label: "Store Inventory Out", stage: "Student Store" },
  ] },
  { label: "Communication", icon: Megaphone, children: [
    { href: "/configuration/email-template", label: "Email Templates", stage: "Set up" },
    { href: "/configuration/sms-template", label: "SMS Templates", stage: "Set up" },
    { href: "/configuration/system-sms-template", label: "System SMS Templates", stage: "Set up" },
    // One page writes, publishes, prints and keeps templates of notices; the
    // old /notices and /communication/notice-print redirect to it (BUG-356).
    { href: "/communication/notice-board", label: "Notices", stage: "Notices" },
    { href: "/communication/student", label: "Message Students", stage: "Messages" },
    { href: "/communication/whatsapp", label: "WhatsApp Messages", stage: "Messages" },
    { href: "/communication/employee", label: "Message Staff", stage: "Messages" },
    { href: "/communication/daily-diary", label: "Daily Diary", stage: "Messages" },
    { href: "/communication/newsletter", label: "Newsletter", stage: "Messages" },
    // Event guest lists sit with Events, not Admissions (sheet round 9, BUG-61).
    { href: "/invitees", label: "Event Invitations", stage: "Events" },
    { href: "/events", label: "Events", stage: "Events" },
    { href: "/gallery", label: "Gallery", stage: "Events" },
    { href: "/ptm-feedback", label: "PTM Feedback", stage: "Feedback" },
    { href: "/teacher-feedback", label: "Teacher Feedback", stage: "Feedback" },
    // Reports from Messages (Report / Block, App Store guideline 1.2).
    { href: "/message-reports", label: "Message Reports", stage: "Feedback" },
  ] },
  { label: "Front Office", icon: DoorOpen, children: [
    { href: "/visitors", label: "Visitors", stage: "Visitors" },
    // Requests and Scheduled services are two tabs of Maintenance (BUG-120);
    // /scheduled-services opens its tab.
    { href: "/service-requests", label: "Maintenance Requests", stage: "Requests" },
  ] },
  { label: "Certificates & ID Cards", icon: ScrollText, children: [
    { href: "/setup/document-templates", label: "Document Templates", stage: "Set up" },
    { href: "/setup/id-cards", label: "ID Card Templates", stage: "Set up" },
    { href: "/certificates", label: "Certificates", stage: "Certificates" },
    { href: "/certificate/bonafide", label: "Bonafide Certificate", stage: "Certificates" },
    { href: "/certificate/study", label: "Study Certificate", stage: "Certificates" },
    { href: "/certificate/character", label: "Character Certificate", stage: "Certificates" },
    { href: "/certificate/conduct", label: "Conduct Certificate", stage: "Certificates" },
    { href: "/certificate/attendance", label: "Attendance Certificate", stage: "Certificates" },
    { href: "/certificate/no-dues", label: "No Dues Certificate", stage: "Certificates" },
    { href: "/certificate/provisional", label: "Provisional Certificate", stage: "Certificates" },
    { href: "/certificate/school-leaving", label: "Transfer Certificate (TC)", stage: "Certificates" },
    { href: "/certificate/migration", label: "Migration Certificate", stage: "Certificates" },
    { href: "/certificate/experience", label: "Experience Certificate", stage: "Certificates" },
    { href: "/certificate/salary", label: "Salary Certificate", stage: "Certificates" },
    { href: "/certificate/insurance", label: "Insurance Certificate", stage: "Certificates" },
    // One entry; the page switches ID Type: Student / Staff (BUG-144).
    { href: "/students/id-print", label: "Print ID Cards", stage: "ID cards" },
  ] },
  { label: "Website", icon: Globe, children: [
    // Template and Site Settings are two tabs of Design (BUG-143); both addresses open their tab.
    { href: "/website/templates", label: "Theme", stage: "Set up" },
    // Pages first: Edit Website shows the pages, so it has nothing until one exists (BUG-138).
    { href: "/website/pages", label: "Pages", stage: "Build" },
    { href: "/website/edit", label: "Edit Website", stage: "Build" },
    // Writing news is building content, so it sits with Pages (BUG-154).
    { href: "/website/flash-news", label: "Flash News", stage: "Build" },
    // The one place the site is published (BUG-155).
    { href: "/website", label: "Publish", stage: "Publish" },
  ] },
  { label: "AI Usage", icon: Sparkles, children: [
    { href: "/ai-tutor", label: "AI Usage" },
  ] },
];

// Reports module categories — navigable from the sidebar (like Setup). Each opens
// /analytics/<key>, where that category's report types + generator live.
export const reportCategories: { key: string; label: string }[] = [
  { key: "overview", label: "Overview Dashboard" },
  { key: "academic", label: "Academic Reports" },
  { key: "attendance", label: "Attendance Reports" },
  { key: "fees", label: "Fees & Billing Reports" },
  { key: "admission", label: "Admission Reports" },
  { key: "staff_hr", label: "Staff / HR Reports" },
  { key: "homework", label: "Homework & Assignments" },
  { key: "communication", label: "Communication Reports" },
  { key: "library", label: "Library Reports" },
  { key: "transport", label: "Transport Reports" },
  { key: "hostel", label: "Hostel Reports" },
  { key: "inventory", label: "Inventory Reports" },
  { key: "certificate", label: "Certificate Reports" },
  { key: "custom", label: "Custom Reports" },
];

// General report pages; each module's own report downloads (fee receipts, dues, new admissions) sit in that
// module.
export const reportPages: { href: string; label: string }[] = [
  { href: "/reports", label: "Reports & Exports" },
  { href: "/udise", label: "U-DISE Reports" },
];

// Setup = the school-wide settings that belong to no one module: the school's profile, houses,
// numbering, print header, notifications, the dashboard, custom fields and who can sign in. Each module's own
// settings (sessions and classes, departments, fee structures, grading, attendance rules, library, hostel...) are the
// first step of that module, and School Setup walks a new school through the required ones in order.
export const setupItems: { href: string; label: string }[] = [
  // Setup Checklist was School Setup again; /setup/checklist now opens School Setup (BUG-291).
  { href: "/setup/general", label: "School Profile & Branding" },
  { href: "/setup/houses", label: "Houses" },
  // Documents
  { href: "/setup/numbering", label: "Number Series" },
  { href: "/setup/print", label: "Letterhead" },
  // Communication
  { href: "/setup/notifications", label: "Notification Templates" },
  { href: "/configuration/notification", label: "Notification Channels" },
  { href: "/configuration/dashboard", label: "Dashboard Layout" },
  // Data and access
  { href: "/setup/custom-fields", label: "Custom Fields" },
  { href: "/members", label: "Users & Roles" },
];

/**
 * Whether a nav href is open to this user: the school's plan includes its module
 * and, when the href maps to an RBAC module, the user can view it. Unmapped hrefs
 * stay visible. Shared with School Setup, which links into the same screens.
 */
export function useNavVisible() {
  const { can, moduleEnabled } = usePermissions();
  const planModules = usePlanModules();
  const institution = useInstitutionType();
  // An employee here sees only the office modules their designation gives them.
  const office = useOfficeAccess();
  const officeAllows = office.allows;
  return useCallback(
    (href: string) => {
      if (!officeAllows(href)) return false;
      if (!pageForInstitution("principal", href, institution)) return false;
      if (!pageInPlan("principal", href, planModules)) return false;
      const mod = MODULE_BY_HREF[href];
      if (!mod) return true;
      return moduleEnabled(mod) && can(`${mod}.view`);
    },
    [can, moduleEnabled, planModules, institution, officeAllows],
  );
}

/** True on any screen the Setup list links to (a module's own /setup/... page lights up its module instead). */
const inSetup = (pathname: string) => setupItems.some((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));

/* ---- Menu search (Principal BUG-019) ---- */
/** A page the menu shows, with the section it sits in. */
type NavHit = { href: string; label: string; section: string };
const navWords = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
/**
 * The pages whose name or section holds every word typed, each page once:
 * names that start with the query first, then names with a word starting with
 * it, then the rest, each in menu order.
 */
function searchNav(entries: NavHit[], query: string): NavHit[] {
  const q = navWords(query);
  if (!q) return [];
  const words = q.split(" ");
  const seen = new Set<string>();
  const hits: { hit: NavHit; rank: number; i: number }[] = [];
  entries.forEach((hit, i) => {
    if (seen.has(hit.href)) return;
    const name = navWords(hit.label);
    if (!words.every((w) => `${name} ${navWords(hit.section)}`.includes(w))) return;
    seen.add(hit.href);
    const rank = name.startsWith(q) ? 0 : ` ${name}`.includes(` ${words[0]}`) ? 1 : 2;
    hits.push({ hit, rank, i });
  });
  return hits.sort((a, b) => a.rank - b.rank || a.i - b.i).map((h) => h.hit);
}
/* ---- end menu search ---- */

/** lg+ — the only place the rail exists. Below it the sidebar is a drawer. */
function useIsDesktop() {
  const [is, setIs] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIs(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return is;
}

/**
 * One icon in the collapsed rail, and the flyout that gives it back its name
 * and its sub-pages.
 *
 * The flyout is rendered through a portal rather than inside the rail. It has to
 * escape two things to be visible at all: the nav is an `overflow-y-auto` scroll
 * container, and the aside carries a transform at lg (`lg:translate-x-0`), which
 * makes it the containing block for any fixed-position descendant. Positioning
 * it from the body sidesteps both.
 *
 * Opening is on hover *and* focus, and a parent also opens on click: hover alone
 * would leave the rail unusable by keyboard, and unreachable on a touch screen.
 */
function RailItem({
  icon: Icon,
  label,
  href,
  items,
  active,
  activeHref,
}: {
  icon: typeof Users;
  label: string;
  href?: string;
  items?: NavChild[];
  active: boolean;
  activeHref?: string;
}) {
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Enough room below the icon to be worth opening downwards from it. */
  const ROOM = 260;

  const show = () => {
    if (timer.current) clearTimeout(timer.current);
    const r = anchor.current?.getBoundingClientRect();
    if (r) {
      // Modules near the foot of the rail — Website, Setup — have almost no
      // room beneath them, and a panel pinned to the icon's own top would be
      // squeezed into a scrolling sliver. Those hang from the bottom of the
      // viewport instead and grow upwards.
      const below = window.innerHeight - r.top;
      setBox(
        below >= ROOM
          ? { left: r.right + 8, top: r.top }
          : { left: r.right + 8, bottom: 12 },
      );
    }
    setOpen(true);
  };
  // A grace period, so the pointer can cross the gap between icon and panel
  // without the panel disappearing out from under it.
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 120);
  };

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    // The panel is placed from a box measured once, so any scroll would leave it
    // floating beside nothing.
    const onScroll = () => setOpen(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  const face = cn(
    "grid h-10 w-10 place-items-center rounded-xl transition",
    active ? "bg-brand-50 text-brand-700" : "text-slate-500 hover:bg-slate-50 hover:text-slate-900",
  );

  return (
    <div
      ref={anchor}
      className="relative flex justify-center"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {href ? (
        <Link href={href} aria-label={label} className={face}>
          <Icon className="h-5 w-5" />
        </Link>
      ) : (
        <button
          type="button"
          aria-label={label}
          aria-expanded={open}
          onClick={() => (open ? setOpen(false) : show())}
          className={face}
        >
          <Icon className="h-5 w-5" />
        </button>
      )}

      {open &&
        box &&
        createPortal(
          <div
            role="group"
            aria-label={label}
            onMouseEnter={show}
            onMouseLeave={hide}
            style={{
              position: "fixed",
              left: box.left,
              top: box.top,
              bottom: box.bottom,
              // Never taller than the space it was given, so a long module list
              // scrolls inside the panel instead of running off the screen.
              maxHeight:
                box.top === undefined
                  ? "calc(100vh - 24px)"
                  : `calc(100vh - ${box.top}px - 12px)`,
            }}
            className="z-[60] w-60 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg shadow-slate-900/5"
          >
            {href ? (
              <Link
                href={href}
                onClick={() => setOpen(false)}
                className={cn(
                  "block rounded-lg px-2.5 py-1.5 text-sm font-semibold transition",
                  active ? "text-brand-700" : "text-slate-900 hover:bg-slate-50",
                )}
              >
                {label}
              </Link>
            ) : (
              <p className="px-2.5 py-1.5 text-sm font-semibold text-slate-900">{label}</p>
            )}
            {!!items?.length && (
              <div className="mt-0.5 space-y-0.5 border-t border-slate-100 pt-1">
                {items.map((c) => {
                  const on = c.href === activeHref;
                  return (
                    <Link
                      key={c.href + c.label}
                      href={c.href}
                      onClick={() => setOpen(false)}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition",
                        on
                          ? "font-semibold text-brand-700"
                          : "text-slate-500 hover:bg-slate-50 hover:text-slate-800",
                      )}
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          on ? "bg-brand-600" : "bg-slate-300",
                        )}
                      />
                      <span className="flex-1 truncate">{c.label}</span>
                      {isSoon(c.href) && <SoonPill />}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function Sidebar({
  open = false,
  onClose,
  collapsed = false,
}: {
  /** Mobile drawer state. On lg+ the sidebar is always visible and these are unused. */
  open?: boolean;
  onClose?: () => void;
  /**
   * Rail mode. Owned by the layout, not here: the layout reserves the sidebar's
   * width with its own padding, so the two would drift apart if each kept its
   * own copy, and toggled from the top bar's menu button. Ignored below lg,
   * where the sidebar is a drawer.
   */
  collapsed?: boolean;
} = {}) {
  const pathname = usePathname();
  const [setupOpen, setSetupOpen] = useState(inSetup(pathname));
  const [reportsOpen, setReportsOpen] = useState(pathname.startsWith("/analytics") || pathname.startsWith("/reports"));
  // Which collapsible module is open, by label. Only ONE at a time: opening a
  // second used to leave the first expanded and still wearing the filled pill,
  // so several modules looked selected and the click you just made did not
  // stand out. `null` means the user has not opened anything yet, and the
  // module holding the current page opens itself.
  const [openLabel, setOpenLabel] = useState<string | null>(null);
  const { can } = usePermissions();
  const visible = useNavVisible();
  const institution = useInstitutionType();
  const kindLabel = institution === "college" ? "College" : "School";
  // The brand is the school's own: its name, and its logo once one is saved
  // on Setup → General.
  const { active } = useSchools();
  const logo = useSchoolLogo();
  const isDesktop = useIsDesktop();
  // Collapsing is a desktop affordance only. On a phone the same sidebar is an
  // off-canvas drawer that is either fully open or gone, and an icon rail there
  // would be a third state with nothing to show for it.
  const rail = collapsed && isDesktop;
  // The School Setup button pulses until every required item is done. Same
  // query key as the page, so opening it costs no second request.
  // An employee using their office modules here has no School Setup to run.
  const office = useOfficeAccess().office;
  const setup = useQuery({ queryKey: ["setup-completeness"], queryFn: () => api.setupCompleteness(), enabled: !office });
  const setupPending = !!setup.data && !setup.data.ready;
  const setupActive = pathname === "/school-setup";
  // Only the Reports categories that hold a report that is built: Transport,
  // Hostel, Certificate and Custom Reports opened on tiles that each said "not
  // built yet", tabs with nothing behind them (Principal BUG-009). Same query
  // key as the Reports page; until it answers, every category is listed.
  const reportCatalog = useQuery({ queryKey: ["reports", "catalog"], queryFn: () => api.reportsCatalog(), enabled: can("reports.view") });
  // The School Overview Dashboard is not offered under Reports: the testers
  // asked for it to go, as the Dashboard already gives the school at a glance
  // (Principal TEST 2 BUG-026). Its address still opens it; Reports opens on
  // Academic Reports.
  const menuReportCategories = reportCategories.filter((c) => c.key !== "overview");
  const builtReportCategories = reportCatalog.data
    ? menuReportCategories.filter((c) => reportCatalog.data.categories.some((k) => k.key === c.key && k.reports.some((r) => r.live)))
    : menuReportCategories;
  // Setup pages the user may open (an employee may hold Configuration or Members only).
  const shownSetupItems = setupItems.filter((i) => visible(i.href));
  // Drop children the user can't see; drop a module whose children are all hidden.
  const nav = NAV
    .map((m) => (m.children ? { ...m, children: m.children.filter((c) => visible(c.href)) } : m))
    .filter((m) => (m.children ? m.children.length > 0 : visible(m.href!)));

  // The active child is the one whose href is the longest prefix of the path, so
  // "/staff/add" highlights "Add Employee" and not the shorter "/staff" search item.
  // Search over the menu as this user sees it (Principal BUG-019): the modules
  // after the plan / role / institution filter above, Reports when they may see
  // it, and Setup. While a query is typed the results replace the menu;
  // clearing it, or opening a result, brings the menu back.
  const router = useRouter();
  const searchId = useId();
  const [navQuery, setNavQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const searching = !rail && navQuery.trim() !== "";
  const navEntries: NavHit[] = [
    ...(office ? [] : [{ href: "/school-setup", label: `${kindLabel} Setup`, section: "Settings" }]),
    ...nav.flatMap((m) => (m.children ? m.children.map((c) => ({ href: c.href, label: c.label, section: m.label })) : [{ href: m.href!, label: m.label, section: "" }])),
    ...(can("reports.view")
      ? [...reportPages, ...builtReportCategories.map((c) => ({ href: `/analytics/${c.key}`, label: c.label }))].map((p) => ({ ...p, section: "Reports" }))
      : []),
    ...setupItems.map((s) => ({ ...s, section: "Settings" })).filter((h) => visible(h.href)),
  ];
  const hits = searching ? searchNav(navEntries, navQuery) : [];
  const pick = Math.min(cursor, Math.max(0, hits.length - 1));
  const clearSearch = () => { setNavQuery(""); setCursor(0); };
  const openHit = (hit: NavHit) => {
    clearSearch();
    onClose?.();
    router.push(hit.href);
  };
  useEffect(() => {
    if (searching) document.getElementById(`${searchId}-hit-${pick}`)?.scrollIntoView({ block: "nearest" });
  }, [searching, pick, searchId]);
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && hits.length) { e.preventDefault(); setCursor((pick + 1) % hits.length); }
    else if (e.key === "ArrowUp" && hits.length) { e.preventDefault(); setCursor((pick - 1 + hits.length) % hits.length); }
    else if (e.key === "Enter" && hits[pick]) { e.preventDefault(); openHit(hits[pick]!); }
    else if (e.key === "Escape" && navQuery) { e.preventDefault(); clearSearch(); }
  };

  const activeChildHref = (children: NavChild[]) => {
    let best = "";
    // A tab of a merged page has its own address but no menu entry of its own.
    const here = NAV_TAB_OF[pathname] ?? pathname;
    for (const c of children) {
      if ((here === c.href || here.startsWith(c.href + "/")) && c.href.length > best.length) best = c.href;
    }
    return best;
  };

  return (
    <>
      {/* Backdrop — mobile only. Tapping it dismisses the drawer. */}
      <div
        onClick={onClose}
        aria-hidden
        className={cn(
          "fixed inset-0 z-40 bg-slate-900/40 transition-opacity lg:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        // While it is open as a drawer it IS a modal dialog: it covers the page
        // behind a backdrop, and the shell's ModalKeyboard then moves focus in,
        // keeps Tab inside it and closes it on Escape. From lg it is never
        // "open" — it is the static rail — so it stays a plain navigation
        // landmark there.
        role={open ? "dialog" : "navigation"}
        aria-modal={open ? true : undefined}
        aria-label={open ? "Navigation menu" : "Main"}
        className={cn(
          // Below lg this is an off-canvas drawer; from lg it is the static rail
          // the layout already reserves space for with `lg:pl-64`. The drawer is
          // capped at 85vw so it never covers the whole screen on a small phone.
          `fixed inset-y-0 left-0 z-50 flex w-[85vw] max-w-xs flex-col ${shellAside}`,
          rail ? "lg:w-16" : "lg:w-64",
          // `visibility` is in the transition so the drawer still slides out
          // before it disappears, rather than blinking away.
          "transition-[transform,visibility] duration-200 lg:translate-x-0 lg:transition-none",
          // Translated off-canvas is not hidden: a closed drawer kept all forty
          // of its links in the tab order, so on a phone the first twenty-five
          // Tab presses went to nav items nobody could see. visibility:hidden
          // takes them out of it, and only below lg, where the drawer exists.
          open ? "visible translate-x-0" : "-translate-x-full max-lg:invisible",
        )}
      >
      <div
        className={cn(
          "flex h-16 shrink-0 items-center gap-2.5",
          rail ? "justify-center px-0" : "px-4 sm:px-6",
        )}
      >
        {/* alt="": the school's name is spelled out right beside it. */}
        <img src={logo?.url ?? "/skolarbot-mark-portal.png"} alt="" loading="eager" className="h-9 w-9 shrink-0 rounded-lg object-contain" />
        {!rail && (
          <div className="min-w-0 leading-tight">
            <span className="line-clamp-2 text-sm font-bold leading-tight text-ink-900" title={active.name}>{active.name}</span>
            <span className="block truncate text-xs font-medium text-brand-500">Principal · {kindLabel} ERP</span>
          </div>
        )}
        {/* Backdrop-tap works, but a visible target is the discoverable way out. */}
        <button
          onClick={onClose}
          aria-label="Close navigation"
          className="-mr-1 ml-auto grid h-10 w-10 shrink-0 place-items-center rounded-xl text-slate-400 transition hover:bg-slate-100 hover:text-ink-800 lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      {/* overscroll-contain stops a flick at the end of the nav from scrolling
          the page underneath the drawer. */}
      <nav
        className={cn(
          "flex-1 space-y-4 overflow-y-auto overscroll-contain py-4 pb-[max(1rem,env(safe-area-inset-bottom))]",
          rail ? "px-2" : "px-3",
        )}
      >
        {/* School Setup — first thing in the nav, green, and gently pulsing
            until the school has every required item in place. */}
        {!office && (
        <Link
          href="/school-setup"
          onClick={onClose}
          title={rail ? `${kindLabel} Setup` : undefined}
          aria-label={rail ? `${kindLabel} Setup` : undefined}
          aria-current={setupActive ? "page" : undefined}
          className={cn(
            "relative flex items-center gap-3 rounded-xl bg-emerald-500 py-2 text-sm font-semibold text-white shadow-sm shadow-emerald-500/30 transition hover:bg-emerald-600",
            rail ? "justify-center px-0" : "px-3",
            setupActive && "bg-emerald-600 ring-2 ring-emerald-200",
            setupPending && "setup-blink",
          )}
        >
          <ListChecks className="h-5 w-5 shrink-0" />
          {!rail && <span className="flex-1 truncate text-left">{kindLabel} Setup</span>}
          {!rail && setup.data && !setup.data.ready && (
            <span className="shrink-0 rounded-full bg-white/20 px-1.5 py-0.5 text-[11px] font-semibold">
              {setup.data.percent}%
            </span>
          )}
        </Link>
        )}

        {/* Search the menu by page or module name (Principal BUG-019). Arrow keys
            move through the results, Enter opens one, Escape clears. */}
        {!rail && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              role="combobox"
              aria-label="Search the menu"
              aria-autocomplete="list"
              aria-expanded={searching}
              aria-controls={`${searchId}-hits`}
              aria-activedescendant={searching && hits.length ? `${searchId}-hit-${pick}` : undefined}
              value={navQuery}
              onChange={(e) => { setNavQuery(e.target.value); setCursor(0); }}
              onKeyDown={onSearchKey}
              placeholder="Search menu…"
              maxLength={60}
              autoComplete="off"
              className="h-9 w-full rounded-xl border border-slate-200 bg-white pl-9 pr-9 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            />
            {navQuery && (
              <button
                type="button"
                onClick={clearSearch}
                aria-label="Clear menu search"
                className="absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-ink-800"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
        {searching && (
          <div>
            <ul id={`${searchId}-hits`} role="listbox" aria-label="Menu search results" className="space-y-0.5">
              {hits.map((h, i) => (
                <li key={h.href} id={`${searchId}-hit-${i}`} role="option" aria-selected={i === pick}>
                  <Link
                    href={h.href}
                    onClick={() => { clearSearch(); onClose?.(); }}
                    onMouseEnter={() => setCursor(i)}
                    className={cn(
                      "block rounded-lg px-3 py-1.5 transition",
                      i === pick ? "bg-brand-50 text-brand-700" : "text-ink-800 hover:bg-brand-50 hover:text-brand-700",
                    )}
                  >
                    <span className="block truncate text-[13px] font-medium">{h.label}</span>
                    {h.section && <span className="block truncate text-[11px] text-slate-400">{h.section}</span>}
                  </Link>
                </li>
              ))}
            </ul>
            {hits.length === 0 && (
              <p className="px-3 py-2 text-[13px] text-slate-500">No menu page matches “{navQuery.trim()}”.</p>
            )}
          </div>
        )}

        <div className={cn("space-y-0.5", searching && "hidden")}>
          {nav.map((m) => {
            // Collapsed: the icon alone, with everything it hides moved into a
            // flyout. Same items, same active rules — only the shape differs.
            if (rail) {
              const activeHref = m.children ? activeChildHref(m.children) : "";
              return (
                <RailItem
                  key={m.label}
                  icon={m.icon}
                  label={m.label}
                  href={m.href}
                  items={m.children}
                  active={
                    m.children
                      ? !!activeHref
                      : pathname === m.href || pathname.startsWith(m.href! + "/")
                  }
                  activeHref={activeHref}
                />
              );
            }
            // Direct-link module (no sub-pages) — e.g. Home, Time Table, Homework.
            if (!m.children) {
              const active = pathname === m.href || pathname.startsWith(m.href! + "/");
              return (
                <Link
                  key={m.label}
                  href={m.href!}
                  onClick={onClose}
                  className={cn(
                    "flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition",
                    active ? shellNavActive : shellNavIdle,
                  )}
                >
                  <m.icon className="h-5 w-5 shrink-0" />
                  <span className="flex-1 truncate text-left">{m.label}</span>
                  {isSoon(m.href) && <SoonPill />}
                </Link>
              );
            }
            // Collapsible module — expands to its sub-pages.
            // `active` = the page you are on lives under this module.
            // `isOpen`  = the module is expanded, whether or not you have navigated
            // into it yet. Both get the filled pill: opening a module is a
            // deliberate act, and leaving it looking untouched made the click feel
            // like it had not registered.
            const active = activeChildHref(m.children);
            const isOpen = openLabel === null ? !!active : openLabel === m.label;
            const lit = active || isOpen;
            return (
              <div key={m.label} className="space-y-0.5">
                <button
                  onClick={() => setOpenLabel(isOpen ? "" : m.label)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition",
                    lit ? shellNavActive : shellNavIdle,
                  )}
                >
                  <m.icon className="h-5 w-5 shrink-0" />
                  <span className="flex-1 truncate text-left">{m.label}</span>
                  {allSoon(m.children) && <SoonPill />}
                  <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", lit ? "text-white/80" : "text-slate-400", isOpen && "rotate-180")} />
                </button>
                {isOpen && (() => {
                  const page = (c: NavChild) => {
                    const on = c.href === active;
                    return (
                      <Link
                        key={c.href + c.label}
                        href={c.href}
                        onClick={onClose}
                        className={cn(
                          "flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13px] transition",
                          on ? "font-semibold text-brand-700" : "text-slate-500 hover:bg-brand-50 hover:text-brand-700",
                        )}
                      >
                        <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", on ? "bg-brand-600" : "bg-slate-300")} />
                        <span className="flex-1 truncate">{c.label}</span>
                        {isSoon(c.href) && <SoonPill />}
                      </Link>
                    );
                  };
                  // A module worked in steps lists its pages under each step, numbered in order, as the path
                  // along the top of its pages does. Pages with no step come after them.
                  const steps = [...new Set(m.children.filter((c) => c.stage).map((c) => c.stage!))];
                  if (steps.length < 2) return <div className="mt-0.5 space-y-0.5 border-l border-brand-100 pl-3">{m.children.map(page)}</div>;
                  const loose = m.children.filter((c) => !c.stage);
                  return (
                    <div className="mt-1 space-y-2 pl-1">
                      {steps.map((st, i) => {
                        const items = m.children!.filter((c) => c.stage === st);
                        const here = items.some((c) => c.href === active);
                        return (
                          <div key={st}>
                            <p className={cn("flex items-center gap-2 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider", here ? "text-brand-700" : "text-slate-400")}>
                              <span className={cn("grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full text-[10px]", here ? "bg-brand-600 text-white" : "border border-slate-300 bg-white text-slate-500")}>
                                {i + 1}
                              </span>
                              {st}
                            </p>
                            <div className="ml-[17px] space-y-0.5 border-l border-brand-100 pl-2">{items.map(page)}</div>
                          </div>
                        );
                      })}
                      {loose.length > 0 && <div className="ml-[17px] space-y-0.5 border-l border-brand-100 pl-2">{loose.map(page)}</div>}
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>

        {/* Reports — collapsible module; categories open /analytics/<key> */}
        {can("reports.view") && rail && (
          <RailItem
            icon={BarChart3}
            label="Reports"
            items={[
              ...reportPages,
              ...builtReportCategories.map((c) => ({ href: `/analytics/${c.key}`, label: c.label })),
            ]}
            active={pathname.startsWith("/analytics") || pathname.startsWith("/reports")}
            // "/analytics" with no category opens Academic Reports, the one
            // href the list does not contain verbatim.
            activeHref={pathname === "/analytics" ? "/analytics/academic" : pathname}
          />
        )}
        {can("reports.view") && !rail && !searching && (
          <div className="space-y-1">
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Insights</p>
            <button
              onClick={() => setReportsOpen((v) => !v)}
              className={cn(
                "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition",
                pathname.startsWith("/analytics") || pathname.startsWith("/reports") ? shellNavActive : shellNavIdle,
              )}
            >
              <BarChart3 className="h-5 w-5" />
              <span className="flex-1 text-left">Reports</span>
              <ChevronDown className={cn("h-4 w-4 text-slate-400 transition-transform", reportsOpen && "rotate-180")} />
            </button>
            {reportsOpen && (
              <div className="mt-1 space-y-0.5 border-l border-brand-100 pl-3">
                {reportPages.map((p) => {
                  const active = pathname === p.href;
                  return (
                    <Link
                      key={p.href}
                      href={p.href}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13px] transition",
                        active ? "font-semibold text-brand-700" : "text-slate-500 hover:bg-brand-50 hover:text-brand-700",
                      )}
                    >
                      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", active ? "bg-brand-600" : "bg-slate-300")} />
                      {p.label}
                    </Link>
                  );
                })}
                <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Analytics</p>
                {builtReportCategories.map((cat) => {
                  const href = `/analytics/${cat.key}`;
                  const active = pathname === href || (cat.key === "academic" && pathname === "/analytics");
                  return (
                    <Link
                      key={cat.key}
                      href={href}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13px] transition",
                        active ? "font-semibold text-brand-700" : "text-slate-500 hover:bg-brand-50 hover:text-brand-700",
                      )}
                    >
                      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", active ? "bg-brand-600" : "bg-slate-300")} />
                      {cat.label}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Setup — collapsible control panel of school configuration */}
        {rail && shownSetupItems.length > 0 && (
          <RailItem
            icon={Settings}
            label="Settings"
            items={shownSetupItems}
            active={inSetup(pathname)}
            activeHref={pathname}
          />
        )}
        {shownSetupItems.length > 0 && (
        <div className={cn("space-y-1", (rail || searching) && "hidden")}>
          <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Configuration</p>
          <button
            onClick={() => setSetupOpen((v) => !v)}
            className={cn(
              "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition",
              inSetup(pathname) ? shellNavActive : shellNavIdle,
            )}
          >
            <Settings className="h-5 w-5" />
            <span className="flex-1 text-left">Settings</span>
            <ChevronDown className={cn("h-4 w-4 text-slate-400 transition-transform", setupOpen && "rotate-180")} />
          </button>
          {setupOpen && (
            <div className="mt-1 space-y-0.5 border-l border-brand-100 pl-3">
              {shownSetupItems.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13px] transition",
                      active ? "font-semibold text-brand-700" : "text-slate-500 hover:bg-brand-50 hover:text-brand-700",
                    )}
                  >
                    <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", active ? "bg-brand-600" : "bg-slate-300")} />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          )}
        </div>
        )}
      </nav>
      </aside>
    </>
  );
}
