import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { runInNewContext } from "node:vm";
import { startupRequest } from "../src/startup-request";
import {
  ApiError,
  apiErrorMessage,
  readApiResponse,
} from "../src/api-response";

test("startup recovers from a network failure and a temporary HTTP error using bounded backoff", async () => {
  let attempts = 0;
  const waits: number[] = [];
  const result = await startupRequest(
    async () => {
      attempts++;
      if (attempts === 1) throw new TypeError("Network request failed");
      if (attempts === 2)
        return readApiResponse(
          new Response("Gateway unavailable", { status: 502 }),
        );
      return { user: null, stores: [] };
    },
    {
      wait: async (ms) => {
        waits.push(ms);
      },
      random: () => 0,
    },
  );
  assert.deepEqual(result, { user: null, stores: [] });
  assert.equal(attempts, 3);
  assert.deepEqual(waits, [1000, 2000]);
});

test("startup stops after three failures and exposes the last request ID", async () => {
  let attempts = 0;
  await assert.rejects(
    startupRequest(
      async () => {
        attempts++;
        return readApiResponse(
          Response.json(
            { error: "Temporarily unavailable." },
            {
              status: 503,
              headers: { "X-Request-ID": `request-${attempts}` },
            },
          ),
        );
      },
      { wait: async () => {}, random: () => 0 },
    ),
    (error: unknown) => {
      assert(error instanceof ApiError);
      assert.equal(error.status, 503);
      assert.equal(error.requestId, "request-3");
      assert.match(apiErrorMessage(error), /Request ID: request-3/);
      return true;
    },
  );
  assert.equal(attempts, 3);
});

test("startup does not retry authentication, validation or malformed-success errors", async () => {
  for (const status of [400, 401, 403, 404, 409, 422, 200]) {
    let attempts = 0;
    await assert.rejects(
      startupRequest(
        async () => {
          attempts++;
          return readApiResponse(new Response("not JSON", { status }));
        },
        {
          wait: async () => {
            assert.fail("Permanent errors must not be retried");
          },
        },
      ),
    );
    assert.equal(attempts, 1);
  }
});

test("startup respects short Retry-After delays and stops for longer rate-limit waits", async () => {
  let attempts = 0;
  const waits: number[] = [];
  await startupRequest(
    async () => {
      if (attempts++ === 0)
        return readApiResponse(
          Response.json(
            { error: "Busy" },
            { status: 429, headers: { "Retry-After": "3" } },
          ),
        );
      return { ok: true };
    },
    {
      wait: async (ms) => {
        waits.push(ms);
      },
      random: () => 0,
    },
  );
  assert.deepEqual(waits, [3000]);
  await assert.rejects(
    startupRequest(
      () =>
        readApiResponse(
          Response.json(
            { error: "Busy" },
            { status: 429, headers: { "Retry-After": "60" } },
          ),
        ),
      {
        wait: async () => {
          assert.fail("Must not retry before Retry-After");
        },
      },
    ),
    /Busy/,
  );
});

test("startup times out and aborts each stalled request instead of waiting forever", async () => {
  const signals: AbortSignal[] = [];
  await assert.rejects(
    startupRequest(
      (signal) => {
        signals.push(signal);
        return new Promise(() => {});
      },
      { timeoutMs: 5, wait: async () => {} },
    ),
    /connection timed out/,
  );
  assert.equal(signals.length, 3);
  assert(signals.every((signal) => signal.aborted));
});

test("API diagnostics preserve safe header/body request IDs without changing validation messages", async () => {
  const error = await readApiResponse(
    Response.json(
      { error: "Invalid voucher.", requestId: "body-reference" },
      { status: 400 },
    ),
  ).catch((error) => error);
  assert(error instanceof ApiError);
  assert.equal(error.message, "Invalid voucher.");
  assert.equal(error.requestId, "body-reference");
  assert.equal(apiErrorMessage(error), "Invalid voucher.");
  const invalid = await readApiResponse(
    Response.json(
      { error: "Failed", requestId: "sensitive data or URL?secret=token" },
      { status: 500 },
    ),
  ).catch((error) => error);
  assert(invalid instanceof ApiError);
  assert.equal(invalid.requestId, undefined);
});

test("the delivered API client retries bootstrap reads but never repeats sign-in, checkout or cancellation POSTs", async () => {
  const compiled = await build({
    entryPoints: ["src/api.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    plugins: [
      {
        name: "mock-platform",
        setup(build) {
          build.onResolve({ filter: /^\.\/platform$/ }, () => ({
            path: "platform",
            namespace: "startup-test",
          }));
          build.onLoad({ filter: /.*/, namespace: "startup-test" }, () => ({
            contents:
              'export const apiBase=""; export const loadToken=async()=>null; export const saveToken=async()=>{}; export const nativeHeaders={};',
          }));
        },
      },
    ],
  });
  const module = {
    exports: {} as { api: (path: string, body?: unknown) => Promise<unknown> },
  };
  const calls: { url: string; method: string; body?: string }[] = [];
  let bootstrapCalls = 0;
  runInNewContext(compiled.outputFiles[0].text, {
    module,
    exports: module.exports,
    process: { env: {} },
    AbortController,
    Response,
    setTimeout: (fn: () => void, ms: number) =>
      setTimeout(fn, ms >= 15000 ? ms : 0),
    clearTimeout,
    fetch: async (url: string, options: any) => {
      calls.push({ url, method: options.method, body: options.body });
      if (url.endsWith("/bootstrap") && ++bootstrapCalls === 3)
        return Response.json({ ready: true });
      return Response.json({ error: "Temporary failure" }, { status: 500 });
    },
  });
  assert.deepEqual(await module.exports.api("/bootstrap"), { ready: true });
  assert.equal(bootstrapCalls, 3);
  for (const path of ["/checkout", "/auth/request", "/checkout/cancel"]) {
    const before = calls.length;
    await assert.rejects(
      module.exports.api(path, { test: true }),
      /Temporary failure/,
    );
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1)!.method, "POST");
  }
});
