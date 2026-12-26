import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import type { Domain } from "./domain";
import { migrateAccounts } from "./migrate-accounts";
import {
  requestContext,
  requestIdFor,
  safeErrorDetails,
} from "./request-context";

const ssm = new SSMClient({});
const lambda = new LambdaClient({});
let ready:
  Promise<{ domain: Domain; http: (...args: any[]) => any }> | undefined;
let configuration: Promise<void> | undefined;
async function loadConfiguration() {
  if (process.env.CONFIG_PARAMETER) {
    const result = await ssm.send(
      new GetParameterCommand({
        Name: process.env.CONFIG_PARAMETER,
        WithDecryption: true,
      }),
    );
    const values = JSON.parse(result.Parameter?.Value ?? "{}");
    for (const key of [
      "SMTP_HOST",
      "SMTP_PORT",
      "SMTP_USER",
      "SMTP_PASSWORD",
      "SMTP_FORCE_IPV4",
      "EMAIL_TRANSPORT",
      "EMAIL_FROM",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "EXPO_ACCESS_TOKEN",
      "PAYMENT_ENCRYPTION_KEY",
      "SQUARE_WEBHOOK_SIGNATURE_KEY",
      "SQUARE_WEBHOOK_URL",
    ])
      if (typeof values[key] === "string") process.env[key] = values[key];
  }
}
async function initialize() {
  await (configuration ??= loadConfiguration().catch((error) => {
    configuration = undefined;
    throw error;
  }));
  if (
    process.env.DEV_DEMO === "1" ||
    !process.env.APP_ORIGIN?.startsWith("https://")
  )
    throw new Error("Invalid AWS app configuration.");
  const [
    { DynamoDatabase },
    { Domain },
    { createApp },
    { default: serverlessExpress },
  ] = await Promise.all([
    import("./dynamodb"),
    import("./domain"),
    import("./app"),
    import("@codegenie/serverless-express"),
  ]);
  const domain = new Domain(new DynamoDatabase(), false);
  await domain.db.initialize();
  await migrateAccounts(domain.db);
  const app = createApp(domain, {
    production: true,
    origin: process.env.APP_ORIGIN,
    basePath: "",
  });
  return { domain, http: serverlessExpress({ app }) };
}
export async function handler(event: any, context: any) {
  context.callbackWaitsForEmptyEventLoop = false;
  return requestContext.run(
    { requestId: requestIdFor(context.awsRequestId) },
    () => handle(event, context),
  );
}
async function handle(event: any, context: any) {
  try {
    if (event.source === "aws.cloudwatch") {
      const { monitoringAlarmEmail, markAlarmDelivered } =
        await import("./monitoring-alarm");
      const mail = monitoringAlarmEmail(event);
      if (!mail) return { ok: true, ignored: true };
      await (configuration ??= loadConfiguration().catch((error) => {
        configuration = undefined;
        throw error;
      }));
      const { sendEmail } = await import("./email");
      await sendEmail(mail);
      markAlarmDelivered(mail.id);
      return { ok: true };
    }
    const runtime = await (ready ??= initialize().catch((error) => {
      ready = undefined;
      throw error;
    }));
    if (event.source === "cafe.verify") {
      const { verifyEmailTransport } = await import("./email");
      await verifyEmailTransport();
      return {
        ok: true,
        database: "DynamoDB",
        smtp: "authenticated; no email sent",
      };
    }
    if (event.source === "cafe.monitoring") {
      const { runMonitoring } = await import("./monitoring-runtime");
      return await runMonitoring(runtime.domain);
    }
    if (event.source === "aws.events" || event.source === "cafe.outbox") {
      const { processJobs, reconcilePayments } = await import("./integrations");
      await processJobs(runtime.domain);
      await reconcilePayments(runtime.domain);
      if (new Date().getUTCMinutes() === 0) await runtime.domain.cleanup();
      return { ok: true };
    }
    const response = await runtime.http(event, context);
    if (
      process.env.WORKER_NAME &&
      event.requestContext?.http?.method === "POST" &&
      response.statusCode < 400 &&
      !/^\/api\/admin\/operations\/(payments|activity)$/.test(
        event.rawPath ?? "",
      )
    ) {
      try {
        await lambda.send(
          new InvokeCommand({
            FunctionName: process.env.WORKER_NAME,
            InvocationType: "Event",
            Payload: Buffer.from(JSON.stringify({ source: "cafe.outbox" })),
          }),
        );
      } catch {
        console.error(
          "Immediate outbox dispatch unavailable; scheduled retry remains active.",
        );
      }
    }
    return response;
  } catch (error) {
    const requestId = requestContext.getStore()!.requestId;
    console.error(
      JSON.stringify({
        kind: "invocation_error",
        requestId,
        ...safeErrorDetails(error),
        at: Date.now(),
      }),
    );
    if (
      [
        "aws.events",
        "cafe.outbox",
        "cafe.verify",
        "cafe.monitoring",
        "aws.cloudwatch",
      ].includes(event.source)
    )
      throw new Error("Cafe background service check failed.");
    return {
      statusCode: 503,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
        "x-request-id": requestId,
      },
      body: JSON.stringify({
        requestId,
        error: "Service temporarily unavailable. Please try again.",
      }),
    };
  }
}
