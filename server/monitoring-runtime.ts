import type { Domain } from "./domain";
import { AwsMonitoring } from "./aws-monitoring";
import { PaymentMonitoring } from "./payment-monitoring";
import { SquarePayments } from "./square";
import { stripe } from "./integrations";
export async function runMonitoring(
  domain: Domain,
  aws = new AwsMonitoring(),
  payments = new PaymentMonitoring(domain, new SquarePayments(domain), stripe),
) {
  const [paymentsResult, awsResult] = await Promise.allSettled([
    payments.scheduled(),
    aws.dashboard(domain, false),
  ]);
  for (const [source, result] of [
    ["payments", paymentsResult],
    ["aws", awsResult],
  ] as const)
    if (result.status === "rejected")
      await domain.monitoring.anomaly(
        `source:${source}`,
        "Monitoring source unavailable",
        `${source} monitoring could not complete. Review the Admin monitoring source status.`,
        source,
      );
  const paymentStatus = await payments.status();
  for (const warning of paymentStatus?.warnings ?? [])
    await domain.monitoring.anomaly(
      `source:${warning}`,
      "Payment reconciliation incomplete",
      warning,
      "payments",
    );
  const dashboard = awsResult.status === "fulfilled" ? awsResult.value : null;
  await domain.monitoring.reconcile();
  return {
    ok: true,
    awsConfigured: dashboard?.configured ?? false,
    paymentSync: await payments.status(),
  };
}
