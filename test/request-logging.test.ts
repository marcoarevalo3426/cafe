import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import serverlessExpress from "@codegenie/serverless-express";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import {
  requestContext,
  requestRoute,
  safeErrorDetails,
} from "../server/request-context";

test("startup failures before authentication log a request ID matching the HTTP header and JSON body", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  d.authenticate = async () => {
    throw Object.assign(new Error("DO_NOT_LOG_password_voucher_card_token"), {
      name: "InternalServerError",
      $metadata: {
        requestId: "provider-request-123",
        httpStatusCode: 500,
        attempts: 3,
      },
    });
  };
  const messages: string[] = [];
  const stderr = process.stderr.write.bind(process.stderr);
  const stdout = process.stdout.write.bind(process.stdout);
  process.stderr.write = ((chunk: any) => {
    messages.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  process.stdout.write = ((chunk: any) => {
    messages.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  t.after(() => {
    process.stderr.write = stderr;
    process.stdout.write = stdout;
  });
  const server = createApp(d).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const response = await fetch(
    `http://127.0.0.1:${(server.address() as any).port}/api/bootstrap`,
    { headers: { "X-Request-ID": "untrusted-client-reference" } },
  );
  assert.equal(response.status, 500);
  const requestId = response.headers.get("X-Request-ID");
  assert(requestId && requestId !== "untrusted-client-reference");
  assert.equal((await response.json()).requestId, requestId);
  const events = messages
    .filter((message) => message.trim().startsWith("{"))
    .map((message) => JSON.parse(message));
  const failure = events.find((event) => event.kind === "request_failure");
  assert.equal(failure.requestId, requestId);
  assert.equal(failure.phase, "authentication");
  assert.equal(failure.route, "/api/bootstrap");
  assert.equal(failure.providerRequestId, "provider-request-123");
  assert.equal(failure.errorType, "InternalServerError");
  assert(
    events.some(
      (event) => event.kind === "api_error" && event.requestId === requestId,
    ),
  );
  const logs = await db.list<{ message: string }>("logs");
  assert(logs.some((row) => row.message.includes(requestId)));
  assert.doesNotMatch(messages.join(" ") + JSON.stringify(logs), /DO_NOT_LOG/);
});

test("Lambda HTTP requests retain their trusted invocation ID and handled errors include it", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  const http = serverlessExpress({ app: createApp(d) });
  const response: any = await requestContext.run(
    { requestId: "trusted-lambda-request" },
    () =>
      http(
        {
          version: "2.0",
          routeKey: "$default",
          rawPath: "/api/auth/request",
          rawQueryString: "",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "invalid" }),
          isBase64Encoded: false,
          requestContext: {
            http: {
              method: "POST",
              sourceIp: "127.0.0.1",
              protocol: "HTTP/1.1",
              path: "/api/auth/request",
            },
            requestId: "gateway-request",
            stage: "$default",
          },
        } as any,
        {} as any,
      ),
  );
  assert.equal(response.statusCode, 400);
  assert.equal(response.headers["x-request-id"], "trusted-lambda-request");
  const body = JSON.parse(
    response.isBase64Encoded
      ? Buffer.from(response.body, "base64").toString()
      : response.body,
  );
  assert.equal(body.requestId, undefined);
  assert.equal(body.error, "Invalid email address. Please try again.");
});

test("diagnostic metadata excludes error messages, credentials, tokens and raw request URLs", () => {
  assert.deepEqual(
    safeErrorDetails({
      name: "Error with private data",
      message: "secret",
      stack: "secret",
      $metadata: { requestId: "unsafe value?token=secret" },
    }),
    { errorType: "Error" },
  );
  assert.equal(
    requestRoute("/api/payments/form/secret-token?private=secret"),
    "unmatched",
  );
  assert.equal(
    requestRoute(
      "/api/payments/form/secret-token",
      "/api/payments/form/:token",
    ),
    "/api/payments/form/:token",
  );
});
