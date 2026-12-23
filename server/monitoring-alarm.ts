import { ALERT_EMAIL } from "../src/monitoring";
const delivered = new Set<string>();
export function monitoringAlarmEmail(
  event: any,
  env: Record<string, string | undefined> = process.env,
) {
  const account = env.MONITORING_ACCOUNT,
    stack = env.MONITORING_STACK,
    region = env.AWS_REGION;
  if (
    event?.source !== "aws.cloudwatch" ||
    event["detail-type"] !== "CloudWatch Alarm State Change" ||
    event.account !== account ||
    event.region !== region ||
    event.detail?.state?.value !== "ALARM" ||
    !stack ||
    !account
  )
    return null;
  const name = event.detail?.alarmName;
  if (
    typeof name !== "string" ||
    !name.startsWith(stack + "-monitor-") ||
    !event.resources?.includes(
      `arn:aws:cloudwatch:${region}:${account}:alarm:${name}`,
    )
  )
    return null;
  if (typeof event.id !== "string" || delivered.has(event.id)) return null;
  return {
    id: event.id,
    to: ALERT_EMAIL,
    subject: "My Local Cafe alert: AWS service anomaly",
    message: `An AWS monitoring alarm entered ALARM state.\n\nAlarm: ${name}\nTime: ${String(event.detail.state.timestamp ?? event.time ?? "").slice(0, 80)}\nAccount: ${account}\nRegion: ${region}\n\nReview the Admin AWS tab and CloudWatch. This emergency alert is independent of the app database.`,
  };
}
export function markAlarmDelivered(id: string) {
  if (delivered.size >= 1000) delivered.clear();
  delivered.add(id);
}
