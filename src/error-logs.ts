export const ERROR_LOG_CATEGORIES = [
  { value: "accounts", label: "Accounts" },
  { value: "authentication", label: "Authentication" },
  { value: "email", label: "Email" },
  { value: "menu", label: "Menu" },
  { value: "notifications", label: "Notifications" },
  { value: "orders", label: "Orders" },
  { value: "payments", label: "Payments" },
  { value: "reports", label: "Reports" },
  { value: "system", label: "System" },
  { value: "vouchers", label: "Vouchers" },
] as const;

export type ErrorLogCategory = (typeof ERROR_LOG_CATEGORIES)[number]["value"];
export interface ErrorLog {
  id: string;
  message: string;
  createdAt: number;
  category?: ErrorLogCategory;
}
export type CategorizedErrorLog = ErrorLog & { category: ErrorLogCategory };
export interface AdminErrorLogList {
  rows: CategorizedErrorLog[];
  total: number;
  matching: number;
}
export function isErrorLogCategory(value: unknown): value is ErrorLogCategory {
  return ERROR_LOG_CATEGORIES.some((category) => category.value === value);
}
export function errorLogCategory(
  log: Pick<ErrorLog, "message" | "category">,
): ErrorLogCategory {
  if (isErrorLogCategory(log.category)) return log.category;
  // Older records have only a safe message, so infer a category where possible.
  const message = log.message.toLowerCase();
  if (/^account password reset by\b/.test(message)) return "accounts";
  if (/\b(email|smtp|mail|nodemailer)\b/.test(message)) return "email";
  if (/\b(push|notification|notifications)\b/.test(message))
    return "notifications";
  if (/\b(payment|payments|checkout|stripe|square|card)\b/.test(message))
    return "payments";
  if (/\bvouchers?\b/.test(message)) return "vouchers";
  if (/\borders?\b/.test(message)) return "orders";
  if (/\b(password|authentication|login|sign.in|verification)\b/.test(message))
    return "authentication";
  if (/\bmenu\b/.test(message)) return "menu";
  if (/\breports?\b/.test(message)) return "reports";
  if (/\b(account|accounts|profile)\b/.test(message)) return "accounts";
  return "system";
}
export function categorizeErrorLog(log: ErrorLog): CategorizedErrorLog {
  return {
    id: log.id,
    message: log.message,
    createdAt: log.createdAt,
    category: errorLogCategory(log),
  };
}
export function errorLogCategoryLabel(category: ErrorLogCategory): string {
  return ERROR_LOG_CATEGORIES.find((choice) => choice.value === category)!
    .label;
}
export function requestErrorCategory(path: string): ErrorLogCategory {
  const section = path.split("?")[0].replace(/^\/api(?=\/|$)/, "");
  if (/^\/(auth|business)(\/|$)/.test(section)) return "authentication";
  if (/^\/(checkout|payments|cards|stripe|square)(\/|$)/.test(section))
    return "payments";
  if (/^\/vouchers(\/|$)/.test(section)) return "vouchers";
  if (/^\/orders(\/|$)/.test(section)) return "orders";
  if (/^\/menu(\/|$)/.test(section)) return "menu";
  if (
    /^\/(admin\/)?reports(\/|$)/.test(section) ||
    /^\/admin\/error-logs(\/|$)/.test(section)
  )
    return "reports";
  if (/^\/(profile|account|accounts|admin\/accounts)(\/|$)/.test(section))
    return "accounts";
  if (/^\/(devices|notifications)(\/|$)/.test(section)) return "notifications";
  return "system";
}
