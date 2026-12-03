export { Button, type ButtonProps } from "./components/button";
export { StatTile, type StatTone } from "./components/stat-tile";
export {
  DashWash, DashCard, DashHeading,
  dashPrimaryBtn, dashGhostBtn, dashFootLink, dashRow, dashPanelTitle,
} from "./components/dashboard";
export {
  shellAside, shellNavActive, shellNavIdle, shellNavOpen, shellTopbar, shellIconBtn,
} from "./components/shell";
export { BusStatusPill, StopLine, Coords, type BusStatus } from "./components/bus-track";
export { BusMap, type MapBus, type MapStop } from "./components/bus-map";
export { CatchmentMap, type CatchmentArea } from "./components/catchment-map";
export { CollegeAttendanceCard, type AttendanceCardData } from "./college-attendance-card";
export { CollegeGradeCard, type GradeCardRecord } from "./college-grade-card";
export { CollegeSupplementaryCard, type SupplementarySitting } from "./college-supplementary-card";
export { GrievanceDesk, GrievanceThread, GRIEVANCE_STATUS, type DeskGrievance, type DeskStatus } from "./grievance-desk";
export { AlumnusFields, fromAlumnusValue, toAlumnusValue, OCCUPATION_OPTIONS, type AlumnusValue } from "./alumnus-fields";
export { PeriodRegister, type RegisterSlot, type RegisterSheet, type RegisterStatus } from "./period-register";
export { StudentPortfolioView, type StudentPortfolio as StudentPortfolioData } from "./student-portfolio";
export { RatingTile, Stars, bandFor, CATEGORY_LABEL, type RatingCategory } from "./components/rating-card";
export {
  CustomFieldInputs,
  CustomFieldReadout,
  customFieldErrors,
  hasCustomFieldValues,
  initialCustomValues,
  type CustomFieldDef,
  type CustomFieldValues,
} from "./components/custom-fields";
export { cn } from "./lib/cn";
export { useModalA11y } from "./lib/modal-a11y";
export { schoolSlugFromHost } from "./lib/subdomain";
export * from "./reports";
export * from "./report-print";
export * from "./id-card";
export * from "./report-card";
export { PortalLoginCard, type PortalMembership } from "./portal-login";
export {
  hubUrl,
  configuredHubUrl,
  hubAutoLoginRequested,
  onPortalLoginPage,
  rememberHubOrigin,
  clearHubAutoParam,
  takeHubHandoff,
  safeReturnPath,
  RETURN_PATHS,
  type HubHandoff,
  portalUrl,
  demoLaunchRequested,
  rememberDemoSession,
  forgetDemoSession,
  isDemoSession,
  directLoginRequested,
} from "./hub";
export { DemoBanner } from "./demo-banner";
export { TimetableGrid, type TimetableCell, type TimetableEntry, type TimetableGridProps } from "./timetable-grid";
export { AiLabFrame, aiLabOffered, AI_LAB_LOCAL_PORT } from "./ai-lab";
export { AI_LAB_URL } from "./hub";
export { ssoFragment, consumeSsoHandoff, stashLoginAs, takeLoginAs, type SsoHandoff } from "./sso";
export {
  LOGIN_ERRORS,
  SignInError,
  signInErrorCode,
  loginErrorMessage,
  PORTAL_REFUSAL,
  type LoginErrorCode,
} from "./login-errors";
export { FilterTile } from "./filter-tile";
export { ChatWidget, Markdown as ChatMarkdown, openAssistant, OPEN_ASSISTANT_EVENT } from "./chat-widget";
export { NOTIFICATIONS_CHANGED, NotificationBell, refreshNotifications, type NotificationItem } from "./notification-bell";
export { ChangePasswordModal } from "./change-password-modal";
export { HolidayCalendarGrid, holidayTone, isoDate, HOLIDAY_TONE, type HolidayEntry } from "./holiday-calendar";
export { NewsletterFeed, type NewsletterItem } from "./newsletter-feed";
export { PageSkeleton } from "./page-skeleton";
export { AttachmentViewer, type ViewableAttachment } from "./attachment-viewer";
export { NotInPlan } from "./not-in-plan";
export { InvoiceDocumentView, amountInWords, type InvoiceDocumentData } from "./invoice-document";
export { ReceiptDocumentView, type ReceiptDocumentData } from "./receipt-document";
export {
  MyTeachersView,
  type MyTeachersData,
  type TeacherFeedbackAbout,
  type TeacherFeedbackDraft,
} from "./my-teachers";
export {
  FilterBar,
  FilterSelect,
  FilterSearch,
  useBulkSelection,
  SelectCheckbox,
  BulkActionBar,
  BulkDeleteButton,
  BulkDeleteDialog,
  Pager,
  type FilterOption,
  type FilterChip,
  type BulkSelection,
} from "./list-tools";
export {
  NoticeBody,
  NOTICE_PROSE,
  isNoticeHtml,
  noticeHasContent,
  noticePlainText,
  noticeShowsToday,
  noticeToEditorHtml,
  plainToNoticeHtml,
  sanitizeNoticeHtml,
} from "./notice-html";
