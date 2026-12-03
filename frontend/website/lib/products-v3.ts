import {
  BrainCircuit,
  FlaskConical,
  MonitorPlay,
  School,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

/**
 * The five products of the Skolar AI ecosystem, and the content of each one's
 * page.
 *
 * SOURCE OF TRUTH: the approved one-pagers in `one.pdf/` — Skolar AI ERP,
 * Master, Kids Tutor, Labs and Tutor. Every line below is taken from them, in
 * their order and their wording. When a one-pager is revised, this file is
 * where the page catches up; nothing here should be invented to fill a gap.
 */
export type Cell = { title: string; body: string };

export type ProductPage = {
  slug: string;
  /** As the one-pager's header band prints it. */
  name: string;
  /** The band's subtitle, e.g. "AI-POWERED SCHOOL MANAGEMENT". */
  kicker: string;
  /** The promise strip: the one line, then the paragraph under it. */
  promise: string;
  summary: string;
  /** Short enough for a card on the homepage. */
  cardBlurb: string;
  colour: string;
  tint: string;
  Icon: LucideIcon;
  problem: Cell[];
  provides: Cell[];
  adopt: Cell[];
  value: { who: string; gets: string[] }[];
  /**
   * The strip across the foot of the one-pager, drawn on the page as the
   * chevron path the principal portal's school-setup wizard uses: the step,
   * who is doing it, and what happens there.
   */
  flow: { step: string; who: string; what: string }[];
  quote: string;
  art?: { src: string; srcSet: string; width: number; height: number };
};

export const productPages: ProductPage[] = [
  {
    slug: "erp",
    name: "Skolar AI ERP",
    kicker: "AI-Powered School Management",
    promise: "Every school runs on data. This is where it lives.",
    summary:
      "Five role-based portals over one shared school record. What a teacher enters once can flow to the report card, parent and principal — without duplicate entry or conflicting records.",
    cardBlurb: "Complete school management for operations, administration and automation, with a built-in AI assistant.",
    colour: "#1D6FE8",
    tint: "#E3EDFD",
    Icon: School,
    problem: [
      { title: "The same fact gets typed again and again.", body: "Attendance, marks, fees and parent communication often live in separate registers, spreadsheets and systems. Every copy can drift, creating extra work and uncertainty about which record is correct." },
      { title: "Nobody can see the school at once.", body: "When management needs answers about fees, attendance, academic performance or sections, information can be spread across people and departments instead of being available in one connected view." },
    ],
    provides: [
      { title: "Admissions & Enrolment", body: "Enquiry management, online admission, student records, ID cards, transfers and certificates." },
      { title: "Academics & Timetable", body: "Academic management, timetable generation, homework, assignments and lesson planning." },
      { title: "Examinations & Results", body: "Exams, datesheets, report cards, result analysis, online exams and quizzes." },
      { title: "Attendance & Discipline", body: "Attendance, biometric integration, leave management, discipline and behaviour records." },
      { title: "Fees & Accounting", body: "Fee structures, fines, online payments, receipts and a centralized ledger." },
      { title: "Communication", body: "Parent–teacher interaction, alerts, news, events, PTM and teacher feedback." },
      { title: "Operations & Facilities", body: "Transport, library, inventory, visitor management and healthcare/medical records." },
      { title: "HR, Staff & Reports", body: "Employee and HR management, work allocation, duty monitoring and graphical reports." },
    ],
    adopt: [
      { title: "One Record, Five Portals", body: "Principal, teacher, student, parent and super admin work from role-based access to the same underlying school data." },
      { title: "Enter Once, Use Everywhere", body: "Reduce duplicate data entry by allowing information entered in one workflow to support reports, communication and other school processes." },
      { title: "See the School Without Asking", body: "Bring enrolment, attendance, fees and academic information into a management view for faster decisions." },
      { title: "Improve Fee Collection", body: "Support online payments, reminders, receipts and centralized fee records to reduce manual follow-up." },
      { title: "Faster Digital Transformation", body: "Move from scattered registers and spreadsheets toward connected digital workflows across departments." },
      { title: "Built-In AI Assistance", body: "Give management a natural-language way to ask questions and surface information instead of manually building every report." },
    ],
    value: [
      { who: "Teachers", gets: ["Their classes in one place", "Attendance, homework and marks without duplicate entry", "Parent communication", "Less re-typing"] },
      { who: "Students", gets: ["Timetable, homework, exams and results in one login", "Clear view of what is due and what is achieved"] },
      { who: "Parents", gets: ["Attendance, results, fees and relevant updates in one place", "Online payments", "Better visibility into the child's school journey"] },
      { who: "School", gets: ["Academics, people, finance and operations connected", "Shared records", "Management visibility", "Faster decisions"] },
    ],
    flow: [
      { step: "Admit", who: "Office", what: "Enquiry through to enrolled, with the record made once" },
      { step: "Teach", who: "Teacher", what: "Timetable, lesson plans, homework and assignments" },
      { step: "Assess", who: "Teacher", what: "Exams, marks, report cards and result analysis" },
      { step: "Collect", who: "Office", what: "Fee structures, online payment, receipts and reminders" },
      { step: "Communicate", who: "School", what: "Alerts, news, events and parent–teacher interaction" },
      { step: "Report", who: "Principal", what: "Enrolment, attendance, fees and academics in one view" },
    ],
    quote: "Five portals. They differ in permission, never in data.",
  },
  {
    slug: "master",
    name: "Skolar AI Master",
    kicker: "AI-Powered Smart Classroom",
    promise: "Teach smarter. Engage better. Reduce workload.",
    summary:
      "Skolar AI Master transforms the Smart Board into an intelligent classroom assistant — supporting teaching, attendance, assignments, evaluation, student engagement and parent transparency in one connected experience.",
    cardBlurb: "An intelligent classroom assistant built around the Smart Board — teaching, attendance, assignments and evaluation in one place.",
    colour: "#12B01E",
    tint: "#E3F7E6",
    Icon: MonitorPlay,
    problem: [
      { title: "Teachers spend too much time on repetitive work.", body: "Attendance, assignment creation, checking, content preparation and follow-ups take time away from teaching and student interaction." },
      { title: "Schools need better visibility and parents need transparency.", body: "Classroom activity and academic updates can remain fragmented across registers, spreadsheets and separate communication channels." },
    ],
    provides: [
      { title: "AI Teaching Assistance", body: "Support lesson delivery with explanations, examples, questions, activities and on-demand classroom help." },
      { title: "Interactive Smart Board", body: "Turn the classroom display into an intelligent interface for visual and interactive learning." },
      { title: "Smart Assignment Generation", body: "Create class-, subject- and topic-specific assignments, worksheets and activities in seconds." },
      { title: "AI-Assisted Checking", body: "Reduce manual checking effort with evaluation support, feedback and performance insights." },
      { title: "Smart Attendance", body: "Make attendance faster and keep centralized, accessible classroom records." },
      { title: "Student Engagement", body: "Use interactive activities, questions and visual explanations to increase classroom participation." },
      { title: "Parent Transparency", body: "Provide timely visibility into attendance, assignments, activities and relevant academic updates." },
      { title: "Connected Classroom Data", body: "Connect classroom workflows with the wider Skolar AI ecosystem for consistent school information." },
    ],
    adopt: [
      { title: "Reduce Teacher Workload", body: "Automate repetitive classroom tasks so teachers can focus more on teaching and student interaction." },
      { title: "Improve Teacher Productivity", body: "Give every teacher an AI-powered classroom assistant for content, activities and evaluation." },
      { title: "Standardize Teaching Support", body: "Provide a common digital teaching environment and AI-supported resources across classes and sections." },
      { title: "Real-Time Visibility", body: "Improve management visibility into attendance, assignments and classroom workflows." },
      { title: "Increase Parent Trust", body: "Create clearer, timely visibility into attendance, assignments and academic activity." },
      { title: "Build a Data-Driven School", body: "Turn classroom workflows into structured digital information for better monitoring and decisions." },
    ],
    value: [
      { who: "Teachers", gets: ["Less repetitive work", "Faster content creation", "Easier checking", "Better classroom support"] },
      { who: "Students", gets: ["More interactive lessons", "Faster explanations", "Better engagement", "Consistent academic support"] },
      { who: "Parents", gets: ["Attendance visibility", "Assignment updates", "Better communication", "Greater transparency"] },
      { who: "School", gets: ["Higher operational efficiency", "Better visibility", "Standardized workflows", "Digital transformation"] },
    ],
    flow: [
      { step: "Teach", who: "Teacher", what: "AI teaching assistance at the board, as the lesson runs" },
      { step: "Engage", who: "Students", what: "Interactive activities, questions and visual explanations" },
      { step: "Assign", who: "Teacher", what: "Class, subject and topic assignments generated in seconds" },
      { step: "Evaluate", who: "AI", what: "Checking support, feedback and performance insight" },
      { step: "Track", who: "School", what: "Attendance and classroom activity, centrally recorded" },
      { step: "Communicate", who: "Parents", what: "Timely visibility into attendance and assignments" },
    ],
    quote: "Don't just install a Smart Board. Build a Smart Classroom around it.",
  },
  {
    slug: "tutor",
    name: "Skolar AI Tutor",
    kicker: "AI-Powered Learning Companion",
    promise: "Every child asks. Not every child gets answered.",
    summary:
      "A personalized AI tutor that teaches from the child's own board and chapter, at their level, as many times as it takes — while also helping teachers prepare notes, questions and board content.",
    cardBlurb: "A personalized AI tutor that teaches from the child's own board and chapter, as many times as it takes.",
    colour: "#7C1FE8",
    tint: "#F1E8FD",
    Icon: BrainCircuit,
    problem: [
      { title: "One teacher. Many children. One classroom pace.", body: "A child who misses a concept may not ask again. General-purpose chatbots can also answer from broad information rather than the exact chapter and syllabus the class is studying." },
      { title: "Teacher preparation continues after school.", body: "Notes, quizzes, question papers and board content can take hours to prepare manually every week — time that could otherwise support teaching and students." },
    ],
    provides: [
      { title: "Chapter-Grounded Tutoring", body: "Retrieve the relevant chapter before answering so explanations stay aligned with the child's learning material." },
      { title: "Board-Specific Learning", body: "Support CBSE, ICSE and State-board learning contexts so answers match the syllabus being taught." },
      { title: "Learn at the Child's Pace", body: "Explain the same concept again, differently and at an appropriate level without embarrassment." },
      { title: "Ask by Voice or Photo", body: "Let students speak a question or use a photograph of a page instead of typing everything." },
      { title: "AI Tools for Teachers", body: "Support notes, quizzes, question papers and board content so routine preparation takes less time." },
      { title: "Weak Chapters Identified", body: "Surface the chapters a child repeatedly struggles with, giving teachers and parents a more useful learning signal." },
      { title: "Parent Visibility", body: "Provide visibility into learning sessions, areas of difficulty and screen-time activity." },
      { title: "AI Operations & Controls", body: "Support models, guardrails, evaluation and usage/cost controls for responsible school-wide deployment." },
    ],
    adopt: [
      { title: "Extend Learning Beyond School", body: "Give students access to structured academic support beyond classroom hours without requiring a separate full-time tutor for every child." },
      { title: "Give Teachers Their Time Back", body: "Reduce preparation effort for notes, quizzes, question papers and board content." },
      { title: "Keep AI Aligned With the Curriculum", body: "Ground learning in the school's chapters and board context instead of relying on generic answers." },
      { title: "Find Learning Gaps Earlier", body: "Identify recurring weak chapters while there is still time to provide targeted support." },
      { title: "Strengthen the Parent Experience", body: "Give parents clearer visibility into what their child is practising and where support is needed." },
      { title: "Control AI at School Scale", body: "Centralize usage, guardrails, evaluation and cost controls so management can govern the AI experience." },
    ],
    value: [
      { who: "Students", gets: ["A tutor when they are stuck", "Their own chapter and level", "Voice/photo questions", "Repeat without embarrassment"] },
      { who: "Teachers", gets: ["Notes and quizzes faster", "Question-paper support", "Board-content assistance", "Visibility into recurring questions"] },
      { who: "Parents", gets: ["Weak chapters made visible", "Learning sessions tracked", "Screen-time awareness", "Homework support"] },
      { who: "School", gets: ["After-hours academic support", "Curriculum-aligned AI", "Earlier identification of gaps", "Centralized AI governance"] },
    ],
    flow: [
      { step: "Ask", who: "Student", what: "A question by typing, speaking or photographing the page" },
      { step: "Retrieve", who: "System", what: "The child's own chapter, fetched before anything is written" },
      { step: "Explain", who: "Tutor", what: "At the child's level, in their board's context" },
      { step: "Practise", who: "Student", what: "The same concept again, differently, without embarrassment" },
      { step: "Track", who: "Teacher", what: "The chapters a child keeps returning to" },
      { step: "Report", who: "Parent", what: "Sessions, areas of difficulty and screen-time activity" },
    ],
    quote: "The chapter is retrieved before anything is written — so the tutor agrees with the textbook and the teacher.",
  },
  {
    slug: "kids-tutor",
    name: "Skolar AI Kids Tutor",
    kicker: "AI-Powered Early Learning",
    promise: "Learning through play. Guided by AI. Visible to parents.",
    summary:
      "Skolar AI Kids Tutor gives young learners a patient, interactive companion for early literacy, numeracy and curiosity — while giving parents and teachers a clearer view of learning activity and progress.",
    cardBlurb: "A patient, interactive companion for early literacy, numeracy and curiosity — with progress parents can see.",
    colour: "#FF7300",
    tint: "#FFF0DE",
    Icon: Sparkles,
    problem: [
      { title: "Learning should not stop where reading starts.", body: "Young children may not yet be comfortable reading instructions or typing answers. Traditional learning apps can create a barrier between the child and the activity." },
      { title: "Parents need to see more than screen time.", body: "It can be difficult to know what a child practised, how long they engaged, and whether it connects to what school is teaching." },
    ],
    provides: [
      { title: "Voice-First Learning", body: "Children can speak and listen, making learning accessible before fluent reading and typing." },
      { title: "Play-Based Sessions", body: "Short, engaging activities around early literacy, numeracy, observation and curiosity." },
      { title: "Picture & Sound Understanding", body: "Visual and audio interaction makes learning more natural and interactive." },
      { title: "Age-Appropriate Learning", body: "Learning experiences designed for young children with controlled, appropriate content." },
      { title: "Screen-Time Support", body: "Structured sessions can help parents manage how and when children use the learning experience." },
      { title: "Progress for Parents", body: "Show what was practised, engagement and developing skills in simple language." },
      { title: "Teacher Alignment", body: "Activities can connect with the school's early-years teaching plan." },
      { title: "Connected School Record", body: "Designed to connect learning with the wider Skolar AI ecosystem." },
    ],
    adopt: [
      { title: "Extend Learning Beyond School", body: "Give families a structured learning experience that continues the school's early-years approach at home." },
      { title: "A Visible Pre-Primary Offering", body: "Give parents something tangible to experience as part of the school's early-learning proposition." },
      { title: "Consistent Early-Years Method", body: "Support a consistent approach and shared learning material across sections and teachers." },
      { title: "Reduce Teacher Preparation", body: "Support teachers with ready-to-use activities and practice ideas aligned to classroom learning." },
      { title: "Evidence of Early Progress", body: "Create a clearer record of practice and engagement to support parent conversations." },
      { title: "One Connected Ecosystem", body: "Keep the child, class and school journey connected with the wider Skolar AI platform." },
    ],
    value: [
      { who: "Children", gets: ["Patient interaction", "Play-based learning", "Age-appropriate support", "Voice-led participation"] },
      { who: "Parents", gets: ["Learning visibility", "Structured screen use", "Practice awareness", "Better reassurance"] },
      { who: "Teachers", gets: ["Less preparation", "Aligned activities", "Home-practice visibility", "Better parent conversations"] },
      { who: "School", gets: ["Stronger early-years offering", "Consistent approach", "Connected learning data", "Parent trust"] },
    ],
    flow: [
      { step: "Listen", who: "Child", what: "Spoken instructions, before reading is fluent" },
      { step: "Play", who: "Child", what: "Short, engaging activities rather than worksheets" },
      { step: "Practise", who: "Child", what: "Early literacy, numeracy, observation and curiosity" },
      { step: "Progress", who: "System", what: "What was practised, and the skills forming" },
      { step: "Report", who: "Parent", what: "Engagement and practice, in simple language" },
      { step: "Reassure", who: "Parent", what: "Structured sessions and a clear view of the time spent" },
    ],
    quote: "Don't just hand a child a screen. Give them someone patient to talk to.",
  },
  {
    slug: "labs",
    name: "Skolar AI Labs",
    kicker: "AI-Powered Science & Discovery",
    promise: "Experiments every child can run. Explained the moment they ask.",
    summary:
      "Skolar AI Labs turns science from a chapter to be memorised into something to be tried — interactive, personalised and guided by AI.",
    cardBlurb: "Practical science every student can run, with AI explaining at the moment they ask.",
    colour: "#00C8E6",
    tint: "#DDF8FC",
    Icon: FlaskConical,
    problem: [
      { title: "Most schools cannot give every child a practical experience.", body: "Apparatus costs money, can break, and may not be available for every section. Practical science can become a diagram or demonstration instead of something every student actually tries." },
      { title: "Science can become memorisation instead of understanding.", body: "Students may learn the method and result without exploring what changes when a variable changes — limiting curiosity and conceptual understanding." },
    ],
    provides: [
      { title: "Experiments Without Apparatus", body: "Run practical experiences digitally without requiring a physical setup for every student." },
      { title: "Change Variables & Observe", body: "Modify variables and see how results change, making cause and effect easier to understand." },
      { title: "AI Explanations", body: "Ask questions while working through an experiment and receive contextual explanations." },
      { title: "Chapter-Aligned Learning", body: "Connect practical activities with the chapter and syllabus being taught in class." },
      { title: "Science, Biology & Physics", body: "Organise practical learning across key science subjects and topics." },
      { title: "Personalised Difficulty", body: "Allow students to explore activities at a level appropriate to their learning progress." },
      { title: "Safe to Try & Fail", body: "Students can experiment, make mistakes and retry without physical risk or wasted materials." },
      { title: "Connected Learning Record", body: "Keep practical activity and learning progress connected with the wider Skolar AI ecosystem." },
    ],
    adopt: [
      { title: "Extend Practical Learning", body: "Give more students access to practical experiences without depending entirely on physical apparatus availability." },
      { title: "Improve Practical Coverage", body: "Support syllabus-linked practical activities, including experiences that may be difficult to run physically." },
      { title: "Every Student Participates", body: "Move beyond a small group at the bench so more students can actively explore the experiment." },
      { title: "Reduce Setup & Consumable Pressure", body: "Digital practical experiences can reduce dependence on preparation, consumables and repeated physical setups." },
      { title: "Strengthen the School's Innovation Story", body: "Demonstrate a modern, technology-enabled approach to science education during school visits and admissions." },
      { title: "Evidence of Learning", body: "Connect practical activity with student learning records so progress can be discussed with greater context." },
    ],
    value: [
      { who: "Students", gets: ["Run experiments", "Change variables", "Ask questions at the point of learning", "Learn through safe exploration"] },
      { who: "Teachers", gets: ["Set practical activities", "Less physical setup pressure", "Cover more students", "See where understanding needs support"] },
      { who: "Parents", gets: ["More visible practical learning", "Progress through activities", "Connected learning information in the wider school experience"] },
      { who: "School", gets: ["Broader practical access", "Syllabus-linked learning", "Innovation for admissions", "Connected student learning records"] },
    ],
    flow: [
      { step: "Set", who: "Teacher", what: "A syllabus-linked practical, assigned like homework" },
      { step: "Run", who: "Student", what: "The experiment, digitally, without physical apparatus" },
      { step: "Observe", who: "Student", what: "Change a variable and watch the result move" },
      { step: "Ask", who: "Student", what: "Questions answered in the context of the experiment" },
      { step: "Understand", who: "Student", what: "Cause and effect, at a level that suits them" },
      { step: "Record", who: "School", what: "Practical activity connected to the learning record" },
    ],
    quote: "Don't teach the result of an experiment. Let them run it.",
    art: {
      src: "/product-ai-lab-640.webp",
      srcSet: "/product-ai-lab-320.webp 320w, /product-ai-lab-640.webp 640w",
      width: 448,
      height: 268,
    },
  },
];

export const productBySlug = (slug: string) => productPages.find((p) => p.slug === slug);
export const allProductSlugs = () => productPages.map((p) => p.slug);
