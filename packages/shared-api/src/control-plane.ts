/**
 * The central control plane (/api/cp) — school servers, plans and
 * subscriptions, AI models and keys, and AI usage. Super admin only.
 */
import { apiFetch } from "./client";

export interface CpDeployment {
  id: string;
  code: string;
  name: string;
  kind: "shared" | "dedicated";
  region: string | null;
  api_url: string;
  portal_domain: string | null;
  portal_urls: Record<string, string>;
  status: "active" | "draining" | "disabled";
  secret_last4: string | null;
  last_seen_at: string | null;
  health: { ok: boolean; error?: string; schools?: number } | null;
  schools: number;
  /** Totals from the last sync. */
  students: number;
  staff: number;
  is_primary: boolean;
}

/** What testing a server address found. Nothing is saved. */
export interface CpDeploymentProbe {
  /** False only when saving this address would leave the server unreachable. */
  ok: boolean;
  error?: string;
  /** Existing servers only: "ok", "missing" (no key set there yet) or "wrong". */
  key?: "ok" | "missing" | "wrong" | null;
  schools?: number;
}

export interface CpDeploymentCreated {
  deployment: CpDeployment;
  /** Shown once: goes into the school server's .env. */
  secret: string;
  env: string;
}

export interface CpPlan {
  code: string;
  name: string;
  description: string | null;
  /** Minor currency unit per month; per student when price_per_student. */
  price_monthly: number;
  price_per_student: boolean;
  currency: string;
  ai_enabled: boolean;
  /** Empty = every AI feature. */
  ai_features: string[];
  ai_monthly_tokens: number;
  ai_user_monthly_tokens: number;
  ai_trial_chats: number;
  /** ERP modules the plan includes; null = every module, [] = the core ERP only. */
  modules: string[] | null;
  active: boolean;
  sort: number;
  schools: number;
  /** After a save: schools on the plan whose server could not be reached. */
  push_failed?: number;
}

export interface CpModule {
  key: string;
  label: string;
  category: string;
  description: string;
}

export interface CpAiPolicy {
  enabled: boolean;
  features: string[];
  monthly_tokens: number;
  user_monthly_tokens: number;
  trial_chats: number;
  plan: string;
  reason: string | null;
}

export interface CpSchool {
  school_id: string;
  slug: string;
  name: string;
  status: string;
  deployment_id: string;
  deployment_code: string;
  plan_code: string;
  plan_name: string;
  subscription_status: "trialing" | "active" | "past_due" | "cancelled" | "expired";
  period_start: string | null;
  period_end: string | null;
  ai_enabled_override: boolean | null;
  ai_monthly_tokens_override: number | null;
  ai_user_monthly_tokens_override: number | null;
  notes: string | null;
  students: number;
  staff: number;
  synced_at: string | null;
  pushed_at: string | null;
  push_error: string | null;
  ai: CpAiPolicy;
  tokens_this_month: number;
  /** Millionths of a US dollar. */
  cost_micros_this_month: number;
  portal_urls: Record<string, string>;
  /** What the school has paid the platform (control-plane app/payments.py). */
  payment_status: CpPaymentStatus;
  /** Paise. */
  paid_total: number;
  payments_count: number;
  last_paid_on: string | null;
}

export type CpPaymentStatus = "paid" | "due_soon" | "overdue" | "trial" | "cancelled" | "not_set";
export type CpPaymentMethod = "upi" | "bank" | "cash" | "cheque" | "card" | "other";

/** One payment a school made to the platform. Super admin only. */
export interface CpPayment {
  id: string;
  school_id: string;
  /** Paise. */
  amount: number;
  currency: string;
  paid_on: string;
  period_start: string | null;
  period_end: string | null;
  method: CpPaymentMethod;
  reference: string | null;
  note: string | null;
  recorded_by: string | null;
  created_at: string;
}

/** One school's line in /api/cp/revenue (control-plane app/revenue.py). Money in paise. */
export interface CpRevenueSchool {
  school_id: string;
  name: string;
  slug: string;
  status: string;
  plan_code: string;
  plan_name: string;
  price_per_student: boolean;
  students: number;
  currency: string;
  /** What the plan costs this school a month (x students on a per-student plan). */
  monthly_price: number;
  subscription_status: CpSchool["subscription_status"];
  period_end: string | null;
  days_left: number | null;
  payment_status: CpPaymentStatus;
  last_paid_on: string | null;
  last_paid_amount: number | null;
  /** Paying (active or past due) and not archived. Trials never count. */
  counts_in_mrr: boolean;
  /** One month at plan price when overdue, else 0. */
  amount_due: number;
  /** Paid-until within `expiring_days`. */
  expiring: boolean;
  expired: boolean;
}

export interface CpRevenuePlan {
  code: string;
  name: string;
  active: boolean;
  price_monthly: number;
  price_per_student: boolean;
  currency: string;
  /** Live (not archived) schools on the plan; `paid` + `trial` need not add up to it. */
  schools: number;
  paid: number;
  trial: number;
  mrr: number;
}

/** What schools pay the platform. Archived schools are listed but in no total. */
export interface CpRevenue {
  as_of: string;
  currency: string;
  expiring_days: number;
  totals: {
    mrr: number;
    arr: number;
    schools: number;
    paying_schools: number;
    trial_schools: number;
    collected_this_month: number;
    collected_total: number;
    overdue_schools: number;
    overdue_amount: number;
    expiring_schools: number;
    expired_schools: number;
  };
  /** Every active plan (even with no schools), and inactive ones still in use. */
  plans: CpRevenuePlan[];
  schools: CpRevenueSchool[];
}

export interface CpModel {
  id?: string;
  provider: "openai" | "gemini" | "anthropic" | "sarvam";
  model: string;
  label: string;
  /** USD per million tokens. */
  input_price_per_m: number;
  output_price_per_m: number;
  vision: boolean;
  enabled: boolean;
}

export interface CpRoute {
  feature: string;
  label: string | null;
  primary_model_id: string | null;
  fallback_model_id: string | null;
}

export interface CpKeyStatus {
  provider: string;
  configured: boolean;
  source: "console" | "environment" | null;
  last4: string | null;
  base_url: string;
}

export interface CpUsageRow {
  key: string | null;
  tokens: number;
  cost_micros: number;
  calls: number;
  name?: string | null;
  slug?: string | null;
  email?: string | null;
  role?: string | null;
  school?: string | null;
  school_id?: string | null;
}

export interface CpUsage {
  start: string;
  end: string;
  totals: { tokens: number; cost_micros: number; calls: number; refused: number; errors: number };
  prices_configured: boolean;
  daily: CpUsageRow[];
  by_feature: CpUsageRow[];
  by_model: CpUsageRow[];
  by_school: CpUsageRow[];
  by_user: CpUsageRow[];
}

export interface CpCall {
  at: string;
  school_id: string | null;
  user_email: string | null;
  role: string | null;
  feature: string;
  model: string | null;
  tokens: number;
  cost_micros: number;
  latency_ms: number;
  status: "ok" | "error" | "refused";
  error: string | null;
}

const json = (method: string, body?: unknown) => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export const cp = {
  // ---- servers ----
  deployments: () => apiFetch<CpDeployment[]>("/api/cp/deployments"),
  addDeployment: (body: { code: string; name: string; kind: string; region?: string | null; api_url: string; portal_domain?: string | null }) =>
    apiFetch<CpDeploymentCreated>("/api/cp/deployments", json("POST", body)),
  updateDeployment: (id: string, body: Partial<Pick<CpDeployment, "name" | "kind" | "region" | "api_url" | "portal_domain" | "status">>) =>
    apiFetch<CpDeployment>(`/api/cp/deployments/${id}`, json("PATCH", body)),
  testDeployment: (body: { api_url: string; deployment_id?: string }) =>
    apiFetch<CpDeploymentProbe>("/api/cp/deployments/test", json("POST", body)),
  rotateDeploymentKey: (id: string) => apiFetch<CpDeploymentCreated>(`/api/cp/deployments/${id}/rotate-key`, json("POST")),
  /** Only an empty server other than the primary; the server refuses the rest. */
  deleteDeployment: (id: string) => apiFetch<void>(`/api/cp/deployments/${id}`, json("DELETE")),
  checkDeployment: (id: string) => apiFetch<{ ok: boolean; error?: string }>(`/api/cp/deployments/${id}/check`, json("POST")),
  syncDeployment: (id: string) =>
    apiFetch<{ schools: number; added: number; moved: number; pushed: number }>(`/api/cp/deployments/${id}/sync`, json("POST")),
  syncAll: () => apiFetch<Record<string, { schools?: number; added?: number; error?: string }>>("/api/cp/sync", json("POST")),

  // ---- plans ----
  plans: () => apiFetch<CpPlan[]>("/api/cp/plans"),
  savePlan: (plan: CpPlan) => apiFetch<CpPlan>(`/api/cp/plans/${plan.code}`, json("PUT", plan)),
  deletePlan: (code: string) => apiFetch<void>(`/api/cp/plans/${code}`, json("DELETE")),

  // ---- schools & subscriptions ----
  schools: () => apiFetch<CpSchool[]>("/api/cp/schools"),
  updateSchool: (id: string, body: Partial<{
    plan_code: string; subscription_status: string; period_start: string | null; period_end: string | null;
    status: string; ai_enabled_override: boolean | null; ai_monthly_tokens_override: number | null;
    ai_user_monthly_tokens_override: number | null; notes: string | null;
  }>) => apiFetch<CpSchool>(`/api/cp/schools/${id}`, json("PATCH", body)),
  pushSchool: (id: string) => apiFetch<CpSchool>(`/api/cp/schools/${id}/push`, json("POST")),
  schoolPayments: (id: string) => apiFetch<CpPayment[]>(`/api/cp/schools/${id}/payments`),
  addSchoolPayment: (id: string, body: {
    amount: number; paid_on: string; period_start?: string | null; period_end?: string | null;
    method: CpPaymentMethod; reference?: string | null; note?: string | null; extend_subscription?: boolean;
  }) => apiFetch<{ payment: CpPayment; school: CpSchool }>(`/api/cp/schools/${id}/payments`, json("POST", body)),
  deleteSchoolPayment: (id: string, paymentId: string) =>
    apiFetch<void>(`/api/cp/schools/${id}/payments/${paymentId}`, json("DELETE")),
  /** Platform revenue: plan prices and the payments ledger, per school, per plan and in total. */
  revenue: () => apiFetch<CpRevenue>("/api/cp/revenue"),
  provisionSchool: (body: {
    deployment_id: string; plan_code: string; subscription_status?: string; period_end?: string | null;
    school: Record<string, unknown>; admin: Record<string, unknown>; reset_existing_password?: boolean;
    profile?: Record<string, unknown> | null;
  }) => apiFetch<{ school: { id: string; name: string; slug: string }; admin_email: string; admin_existed: boolean;
    password_set: boolean; temp_password: string | null; emailed: boolean; profile_seeded?: boolean;
    logo_saved?: boolean; login_url?: string | null }>("/api/cp/schools/provision", json("POST", body)),

  // ---- AI ----
  aiStatus: () => apiFetch<{ ready: boolean; reason: string | null; default_model?: string; provider?: string; cell_secret_set: boolean }>("/api/cp/ai/status"),
  aiFeatures: () => apiFetch<{ key: string; label: string }[]>("/api/cp/ai/features"),
  modules: () => apiFetch<CpModule[]>("/api/cp/modules"),
  aiModels: () => apiFetch<CpModel[]>("/api/cp/ai/models"),
  addAiModel: (m: CpModel) => apiFetch<CpModel>("/api/cp/ai/models", json("POST", m)),
  updateAiModel: (id: string, m: CpModel) => apiFetch<CpModel>(`/api/cp/ai/models/${id}`, json("PUT", m)),
  deleteAiModel: (id: string) => apiFetch<void>(`/api/cp/ai/models/${id}`, json("DELETE")),
  testAiModel: (id: string) =>
    apiFetch<{ ok: boolean; error?: string; latency_ms?: number; reply?: string; tokens?: number }>(`/api/cp/ai/models/${id}/test`, json("POST")),
  aiRoutes: () => apiFetch<CpRoute[]>("/api/cp/ai/routes"),
  setAiRoute: (feature: string, body: { primary_model_id: string | null; fallback_model_id: string | null }) =>
    apiFetch<CpRoute>(`/api/cp/ai/routes/${feature}`, json("PUT", { feature, ...body })),
  aiKeys: () => apiFetch<CpKeyStatus[]>("/api/cp/ai/keys"),
  setAiKey: (provider: string, body: { api_key: string; base_url?: string | null }) =>
    apiFetch<CpKeyStatus>(`/api/cp/ai/keys/${provider}`, json("PUT", body)),
  clearAiKey: (provider: string) => apiFetch<void>(`/api/cp/ai/keys/${provider}`, json("DELETE")),
  aiUsage: (params: { start?: string; end?: string; school_id?: string } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
    return apiFetch<CpUsage>(`/api/cp/ai/usage${q.toString() ? `?${q}` : ""}`);
  },
  aiRecentCalls: (school_id?: string) =>
    apiFetch<CpCall[]>(`/api/cp/ai/usage/recent${school_id ? `?school_id=${school_id}` : ""}`),
};

// ---- Smart board (/api/ai/board) — teacher and principal, on the school's own server ----

export interface BoardNotes {
  title: string;
  summary: string;
  topics: string[];
  keyPoints: string[];
  definitions: { term: string; meaning: string }[];
  formulas: string[];
  followUpQuestions: string[];
  model: string;
}

export interface BoardLookup {
  title: string;
  kind: "TEXT" | "EQUATION" | "DIAGRAM" | "CHEMISTRY" | "GEOMETRY" | "OTHER";
  explanation: string;
  transcription: string;
  relatedTerms: string[];
  searchQuery: string;
  isUnreadable: boolean;
  model: string;
}

export interface BoardActivity {
  since: string;
  by_teacher: { user_id: string | null; name: string; calls: number; tokens: number; notes: number; lookups: number }[];
  saved_notes: { id: string; title: string; created_at: string; shared: boolean; class: string | null; teacher: string | null }[];
}

export const board = {
  config: () =>
    apiFetch<{ ai_available: boolean; notes_model: string | null; lookup_model: string | null; max_image_bytes: number }>("/api/ai/board/config"),
  /** A board photo (data URL or base64) -> structured lesson notes. */
  notes: (image: string) => apiFetch<BoardNotes>("/api/ai/board/notes", json("POST", { image })),
  /** A cropped region -> what it says and means. */
  lookup: (image: string) => apiFetch<BoardLookup>("/api/ai/board/lookup", json("POST", { image })),
  /** Keep the notes in My Notes for a class; `share` puts them on the class's Study Material page. */
  saveNotes: (body: { class_id: string; subject_id?: string | null; title?: string; notes: BoardNotes; share: boolean }) =>
    apiFetch<{ id: string }>("/api/ai/board/notes/save", json("POST", body)),
  activity: () => apiFetch<BoardActivity>("/api/ai/board/activity"),
};
