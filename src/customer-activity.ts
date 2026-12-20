import { defaultReportDates, REPORT_TIME_ZONE } from "./order-reports";
export type ActivityPeriod = "month" | "3months" | "6months" | "ytd";
export interface CustomerActivityReport {
  timeZone: string;
  storeId: string;
  storeName: string;
  startDate: string;
  endDate: string;
  newCustomers: number;
  returningCustomers: number;
  guestConversions: number;
  orderAgainUses: number;
}
export function activityDates(
  period: ActivityPeriod,
  now = Date.now(),
  timeZone = REPORT_TIME_ZONE,
) {
  const { startDate, endDate } = defaultReportDates(now, timeZone);
  const start = new Date(startDate + "T00:00:00.000Z");
  if (period === "ytd") start.setUTCMonth(0);
  else
    start.setUTCMonth(
      start.getUTCMonth() -
        (period === "6months" ? 5 : period === "3months" ? 2 : 0),
    );
  return { startDate: start.toISOString().slice(0, 10), endDate };
}
