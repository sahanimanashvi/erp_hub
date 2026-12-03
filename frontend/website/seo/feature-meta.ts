/**
 * Search titles, descriptions and H1s for the feature pages that have been
 * written for search. Slugs not listed here keep the generated defaults.
 *
 * Titles lead with what people type ("school fee management software"), not
 * with the module's internal name; descriptions are 140–158 characters, which
 * is what Google actually renders; the H1 carries the keyword rather than a
 * two-letter module name.
 */
export type FeatureMeta = { seoName: string; title: string; description: string; h1: string };

export const featureMeta: Record<string, FeatureMeta> = {
  "erp-and-sms": {
    seoName: "School ERP & Management Software",
    title: "School ERP & SMS Software for Indian Schools",
    h1: "School ERP & School Management Software",
    description:
      "Run admissions, attendance, fees, timetable and staff from one connected school ERP. Built for CBSE, ICSE and state board schools. Book a live demo.",
  },
  lms: {
    seoName: "School LMS Software",
    title: "School LMS Software for Courses & Grading",
    h1: "School LMS Software",
    description:
      "Publish lessons, set and grade assignments, run quizzes and keep a subject-wise gradebook that feeds report cards automatically. See the LMS in a demo.",
  },
  "ai-tutor": {
    seoName: "AI Tutor for Students",
    title: "AI Tutor for Students — 24/7 Doubt Solving",
    h1: "AI Tutor for Students",
    description:
      "An AI tutor that answers doubts 24/7 from your own syllabus, with voice and photo input. Grounded in what your school teaches, not generic web answers.",
  },
  "smart-board": {
    seoName: "Interactive Smart Board Software",
    title: "Smart Board Software for Classrooms",
    h1: "Interactive Smart Board for Classrooms",
    description:
      "Run interactive lessons, generate quizzes on the spot and publish the lesson to your LMS afterwards. Smart board software built for Indian classrooms.",
  },
  "home-tutor": {
    seoName: "Home Tutor Marketplace",
    title: "Find Vetted Home Tutors Online",
    h1: "Vetted Home Tutors for Every Subject",
    description:
      "A vetted marketplace connecting families with expert home tutors, subject by subject. Book trusted one-to-one tuition through the platform your school uses.",
  },
  "online-admission": {
    seoName: "Online Admission Management Software",
    title: "Online Admission Software for Schools",
    h1: "Online Admission Management Software",
    description:
      "Take admission forms, documents and application fees online. Confirmed applicants convert straight into student records with class, fees and parent logins set.",
  },
  "fees-and-fine-management": {
    seoName: "School Fee & Fine Management Software",
    title: "School Fee Management Software — Fees & Fines",
    h1: "School Fee & Fine Management Software",
    description:
      "Class-wise fee structures, instalments, concessions, automatic fines and online receipts. Send reminders automatically and close collection cycles faster.",
  },
  "online-payment-gateway": {
    seoName: "Online School Fee Payment Gateway",
    title: "Online Fee Payment Gateway for Schools",
    h1: "Online School Fee Payment Gateway",
    description:
      "Let parents pay school fees online by UPI, cards and net banking. Every payment reconciles against the student ledger and issues a receipt instantly.",
  },
  "attendance-management": {
    seoName: "Student Attendance Management Software",
    title: "Student Attendance Management Software",
    h1: "Student & Staff Attendance Management",
    description:
      "Mark student and staff attendance in a few taps or via biometric integration, alert parents about absences the same day, and feed U-DISE+ reporting.",
  },
  "examination-and-report-card": {
    seoName: "Examination & Report Card Software",
    title: "Exam & Report Card Software for Schools",
    h1: "Examination & Report Card Software",
    description:
      "Configure your own grading scheme and report card format for CBSE, ICSE or state board. Marks flow from the gradebook into results with no re-entry.",
  },
  "timetable-management": {
    seoName: "School Timetable Management Software",
    title: "School Timetable Management Software",
    h1: "School Timetable Management Software",
    description:
      "Build a clash-free timetable against real teacher and room availability, arrange substitutions from approved leave, and publish changes to parents instantly.",
  },
  "transport-management": {
    seoName: "School Transport Management Software",
    title: "School Transport Management Software",
    h1: "School Bus & Transport Management",
    description:
      "Manage routes, stops, vehicles, drivers and student allocation, with transport fees billed through the same ledger as tuition. Keep parents informed.",
  },
  "library-management": {
    seoName: "School Library Management Software",
    title: "School Library Management Software",
    h1: "School Library Management Software",
    description:
      "Catalogue books, issue and return against student records, track due dates and overdue fines, and let students check their borrowings from the portal.",
  },
  "hr-management": {
    seoName: "School HR & Staff Management Software",
    title: "School HR & Staff Management Software",
    h1: "School HR & Staff Management",
    description:
      "Employee records, documents, attendance, leave approvals, workload and duty allocation for teaching and non-teaching staff in one connected system.",
  },
  "parent-teacher-interaction": {
    seoName: "Parent-Teacher Communication",
    title: "Parent-Teacher Communication App for Schools",
    h1: "Parent–Teacher Communication",
    description:
      "Move parent communication off personal WhatsApp groups. Messages, PTM scheduling, feedback and service requests logged against the student record.",
  },
};
