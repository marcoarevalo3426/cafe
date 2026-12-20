import type { Feedback } from "./types";
import { reportDate } from "./order-reports";

export const ADMIN_LOG_LIMIT = 20;
export interface ErrorLog {
  id: string;
  message: string;
  createdAt: number;
}
export interface AdminFeedbackReport {
  startDate: string;
  endDate: string;
  rows: Pick<
    Feedback,
    | "id"
    | "storeId"
    | "storeName"
    | "senderRole"
    | "email"
    | "rating"
    | "subject"
    | "message"
    | "createdAt"
  >[];
}
export interface AdminLogReport {
  startDate: string;
  endDate: string;
  rows: ErrorLog[];
}
function csv(rows: (string | number)[][]) {
  const cell = (value: string | number) => {
    let text = String(value);
    if (typeof value === "string" && /^\s*[=+\-@]/.test(text))
      text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return (
    "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n"
  );
}
export function feedbackReportCSV(report: AdminFeedbackReport) {
  return csv([
    [
      "Date (Melbourne time)",
      "Cafe",
      "Cafe ID",
      "Sender type",
      "Email address",
      "Rating",
      "Subject",
      "Message",
      "Feedback ID",
    ],
    ...report.rows.map((row) => [
      reportDate(row.createdAt),
      row.storeName || "No cafe",
      row.storeId || "",
      row.senderRole || "",
      row.email,
      row.rating,
      row.subject,
      row.message,
      row.id,
    ]),
  ]);
}
export function errorLogReportCSV(report: AdminLogReport) {
  return csv([
    ["Date (Melbourne time)", "Error ID", "Message"],
    ...report.rows.map((row) => [
      reportDate(row.createdAt),
      row.id,
      row.message,
    ]),
  ]);
}
