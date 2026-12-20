import { reportTimeZoneLabel } from "./report-timezone";
export const REPORT_TIME_ZONE = "Australia/Melbourne";
const DAY = 86400000;
export interface OrderReportRow {
  reference: string;
  placedAt: number;
  type: "Cafe order" | "Voucher purchase";
  customer: string;
  email: string;
  items: {
    name: string;
    category: string;
    description: string;
    note: string;
    quantity: number;
    unitAmount: number;
  }[];
  subtotal: number;
  rewardAmount: number;
  voucherAmount: number;
  otherPayment: number;
  total: number;
  payment: string;
  status: string;
}
export interface OwnerOrderReport {
  storeId: string;
  storeName: string;
  currency: string;
  timeZone: string;
  startDate: string;
  endDate: string;
  rows: OrderReportRow[];
  totals: {
    orders: number;
    quantity: number;
    subtotal: number;
    rewards: number;
    voucherPayment: number;
    otherPayment: number;
    total: number;
  };
}
function parseDate(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new Error("Choose valid start and end dates.");
  const time = Date.parse(value + "T00:00:00.000Z");
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== value
  )
    throw new Error("Choose valid start and end dates.");
  return time;
}
export function lastReportDate(startDate: string) {
  const next = new Date(parseDate(startDate));
  next.setUTCFullYear(next.getUTCFullYear() + 1);
  return new Date(next.getTime() - DAY).toISOString().slice(0, 10);
}
function midnight(utc: number, timeZone: string) {
  let result = utc;
  const formatter = new Intl.DateTimeFormat("en-AU", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const parts = Object.fromEntries(
      formatter
        .formatToParts(new Date(result))
        .map((part) => [part.type, part.value]),
    );
    const local = Date.UTC(
      +parts.year,
      +parts.month - 1,
      +parts.day,
      +parts.hour,
      +parts.minute,
      +parts.second,
    );
    result = utc - (local - result);
  }
  return result;
}
export function calendarDateRange(
  startDate: unknown,
  endDate: unknown,
  timeZone = REPORT_TIME_ZONE,
) {
  const start = parseDate(startDate),
    end = parseDate(endDate);
  if (end < start)
    throw new Error("End date must be on or after the start date.");
  return {
    start: midnight(start, timeZone),
    endExclusive: midnight(end + DAY, timeZone),
  };
}
export function reportDateRange(
  startDate: unknown,
  endDate: unknown,
  timeZone = REPORT_TIME_ZONE,
) {
  const range = calendarDateRange(startDate, endDate, timeZone);
  if (parseDate(endDate) > parseDate(lastReportDate(startDate as string)))
    throw new Error("Choose a date range of no more than 12 months.");
  return range;
}
export function defaultReportDates(
  now = Date.now(),
  timeZone = REPORT_TIME_ZONE,
) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-AU", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date(now))
      .map((part) => [part.type, part.value]),
  );
  return {
    startDate: `${parts.year}-${parts.month}-01`,
    endDate: `${parts.year}-${parts.month}-${parts.day}`,
  };
}
export function reportDay(time: number, timeZone = REPORT_TIME_ZONE) {
  return defaultReportDates(time, timeZone).endDate;
}
export function reportDate(time: number, timeZone = REPORT_TIME_ZONE) {
  return new Date(time).toLocaleString("en-AU", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}
export function orderReportCSV(report: OwnerOrderReport) {
  const cell = (value: string | number) => {
    let text = String(value);
    if (typeof value === "string" && /^[\s]*[=+\-@]/.test(text))
      text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const headings = [
    `Order date (${reportTimeZoneLabel(report.timeZone)})`,
    "Order #",
    "Type",
    "Customer name",
    "Email address",
    "Items",
    "Quantity",
    `Subtotal (${report.currency})`,
    `Free coffee reward (${report.currency})`,
    `Voucher payment (${report.currency})`,
    `Other payment (${report.currency})`,
    `Total (${report.currency})`,
    "Payment method",
    "Status",
  ];
  const rows = report.rows.map((row) => [
    reportDate(row.placedAt, report.timeZone),
    row.reference,
    row.type,
    row.customer,
    row.email,
    row.items
      .map(
        (item) =>
          `${item.category}: ${item.quantity} × ${item.name}${item.description ? ` (${item.description})` : ""}${item.note ? ` — ${item.note}` : ""}`,
      )
      .join("; "),
    row.items.reduce((sum, item) => sum + item.quantity, 0),
    ...[
      row.subtotal,
      row.rewardAmount,
      row.voucherAmount,
      row.otherPayment,
      row.total,
    ].map((amount) => (amount / 100).toFixed(2)),
    row.payment,
    row.status,
  ]);
  return (
    "\uFEFF" +
    [headings, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") +
    "\r\n"
  );
}
export const orderReportFilename = (report: OwnerOrderReport) =>
  `cafe-orders-${report.startDate}-to-${report.endDate}.csv`;
