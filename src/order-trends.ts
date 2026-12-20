import {
  REPORT_TIME_ZONE,
  defaultReportDates,
  reportDateRange,
  reportDay,
} from "./order-reports";

export type OrderTrendGrouping = "day" | "month";
export interface OrderTrendPoint {
  period: string;
  orders: number;
}
export interface OrderTrendSummary {
  timeZone: string;
  startDate: string;
  endDate: string;
  totalOrders: number;
  totalDays: number;
  totalMonths: number;
  averagePerDay: number;
  averagePerMonth: number;
  daily: OrderTrendPoint[];
  monthly: OrderTrendPoint[];
}
export interface OwnerOrderTrends extends OrderTrendSummary {
  storeId: string;
  storeName: string;
}
export function defaultTrendDates(
  now = Date.now(),
  timeZone = REPORT_TIME_ZONE,
) {
  const { endDate } = defaultReportDates(now, timeZone);
  const start = new Date(endDate.slice(0, 7) + "-01T00:00:00.000Z");
  start.setUTCMonth(start.getUTCMonth() - 11);
  return { startDate: start.toISOString().slice(0, 10), endDate };
}
export function aggregateOrderTrends(
  times: number[],
  startDate: string,
  endDate: string,
  timeZone = REPORT_TIME_ZONE,
): OrderTrendSummary {
  const range = reportDateRange(startDate, endDate, timeZone);
  const daily = new Map<string, number>();
  const monthly = new Map<string, number>();
  const first = Date.parse(startDate + "T00:00:00.000Z"),
    last = Date.parse(endDate + "T00:00:00.000Z");
  for (let time = first; time <= last; time += 86400000) {
    const day = new Date(time).toISOString().slice(0, 10);
    daily.set(day, 0);
    monthly.set(day.slice(0, 7), 0);
  }
  for (const time of times) {
    if (
      !Number.isFinite(time) ||
      time < range.start ||
      time >= range.endExclusive
    )
      continue;
    const day = reportDay(time, timeZone),
      month = day.slice(0, 7);
    daily.set(day, daily.get(day)! + 1);
    monthly.set(month, monthly.get(month)! + 1);
  }
  const totalOrders = [...daily.values()].reduce(
    (sum, value) => sum + value,
    0,
  );
  return {
    timeZone,
    startDate,
    endDate,
    totalOrders,
    totalDays: daily.size,
    totalMonths: monthly.size,
    averagePerDay: totalOrders / daily.size,
    averagePerMonth: totalOrders / monthly.size,
    daily: [...daily].map(([period, orders]) => ({ period, orders })),
    monthly: [...monthly].map(([period, orders]) => ({ period, orders })),
  };
}
export function trendPeriodLabel(
  period: string,
  grouping: OrderTrendGrouping,
  short = false,
) {
  return new Date(
    period + (grouping === "month" ? "-01" : "") + "T00:00:00.000Z",
  ).toLocaleDateString("en-AU", {
    timeZone: "UTC",
    ...(grouping === "day" ? { day: "numeric" as const } : {}),
    month: short ? "short" : "long",
    ...(!short || grouping === "month" ? { year: "numeric" as const } : {}),
  });
}
