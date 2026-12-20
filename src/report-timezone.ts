export function validTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  try {
    new Intl.DateTimeFormat("en-AU", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}
export function reportTimeZoneLabel(timeZone: string) {
  if (timeZone === "UTC") return "UTC";
  return timeZone.split("/").at(-1)!.replace(/_/g, " ") + " time";
}
