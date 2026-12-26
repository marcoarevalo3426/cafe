export const ALERT_EMAIL = "marco.arevalo3426@gmail.com";
export type ReportKind = "payments" | "activity";
export const PAYMENT_STATES = [
  "successful",
  "failed",
  "pending",
  "cancelled",
  "refunded",
] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];
export interface PaymentTrendsReport {
  storeId: string;
  storeName: string;
  startDate: string;
  endDate: string;
  timeZone: "UTC";
  states: PaymentState[];
  points: { date: string; counts: Record<PaymentState, number> }[];
  totals: Record<PaymentState, number>;
  total: number;
  coverage?: string;
}
export interface Actor {
  id: string;
  email: string;
  role: string;
}
export interface ActivityLog {
  id: string;
  createdAt: number;
  storeId?: string;
  actor: Actor;
  action: string;
  target: string;
  summary: string;
  anomaly?: string;
}
export interface PaymentLog {
  id: string;
  createdAt: number;
  updatedAt: number;
  storeId?: string;
  provider: "square" | "stripe" | "app";
  providerId: string;
  checkoutId?: string;
  kind: "payment" | "refund";
  state: PaymentState;
  amount: number;
  currency: string;
  method?: string;
  orderNumber?: string;
  issues: string[];
  parentPaymentId?: string;
  attribution?: "app" | "unattributed";
}
export interface MonitoringPolicy {
  enabled: boolean;
  failedSignIns: number;
  activityWindowMinutes: number;
  bulkActions: number;
  pendingPaymentMinutes: number;
  paymentGraceMinutes: number;
  apiErrors: number;
  responseTimeMs: number;
  budgetPercent: number;
  cooldownMinutes: number;
  alertOnSensitiveChanges: boolean;
}
export const DEFAULT_MONITORING_POLICY: MonitoringPolicy = {
  enabled: true,
  failedSignIns: 5,
  activityWindowMinutes: 15,
  bulkActions: 10,
  pendingPaymentMinutes: 30,
  paymentGraceMinutes: 5,
  apiErrors: 5,
  responseTimeMs: 3000,
  budgetPercent: 80,
  cooldownMinutes: 60,
  alertOnSensitiveChanges: true,
};
export interface ReportFilters {
  storeId?: string;
  startDate?: string;
  endDate?: string;
  state?: string;
  states?: PaymentState[];
  page?: number;
}
export interface OperationsReport<T> {
  rows: T[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  timeZone: "UTC";
  coverage?: string;
}
export interface AwsMetric {
  id: string;
  label: string;
  unit: string;
  values: { at: number; value: number }[];
  latest: number | null;
  total?: number;
}
export interface BudgetView {
  name: string;
  amount: string;
  currency: string;
  actual: string | null;
  forecast: string | null;
  period: string;
  editable: boolean;
  updatedAt?: string;
}
export interface AwsDashboard {
  configured: boolean;
  account?: string;
  region?: string;
  fetchedAt: number;
  metrics: AwsMetric[];
  budget: BudgetView | null;
  costAnomalies: {
    id: string;
    start: string;
    end?: string;
    impact: number;
    currency: string;
    service?: string;
  }[];
  incidents: {
    id: string;
    createdAt: number;
    category: string;
    summary: string;
  }[];
  warnings: string[];
}
