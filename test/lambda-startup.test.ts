import { test } from "node:test";
import assert from "node:assert/strict";
import { handler } from "../server/lambda";

test("Lambda initialization failures return and log the AWS invocation request ID before Express starts", async () => {
  const before = {
    parameter: process.env.CONFIG_PARAMETER,
    demo: process.env.DEV_DEMO,
  };
  const messages: string[] = [];
  const original = console.error;
  delete process.env.CONFIG_PARAMETER;
  process.env.DEV_DEMO = "1";
  console.error = (...args) => {
    messages.push(args.join(" "));
  };
  try {
    const result = await handler(
      { requestContext: { http: { method: "GET" } } },
      { awsRequestId: "aws-invocation-reference" },
    );
    assert.equal(result.statusCode, 503);
    assert.equal(result.headers["x-request-id"], "aws-invocation-reference");
    assert.equal(JSON.parse(result.body).requestId, "aws-invocation-reference");
    assert.equal(JSON.parse(messages[0]).requestId, "aws-invocation-reference");
    assert.equal(JSON.parse(messages[0]).kind, "invocation_error");
  } finally {
    console.error = original;
    if (before.parameter === undefined) delete process.env.CONFIG_PARAMETER;
    else process.env.CONFIG_PARAMETER = before.parameter;
    if (before.demo === undefined) delete process.env.DEV_DEMO;
    else process.env.DEV_DEMO = before.demo;
  }
});
