import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { squareClientScript } from "../server/square-page";

// Run the actual delivered script without DOM libraries, transpiler globals,
// network access or payment-provider credentials.
function page(
  script: string,
  method: string,
  options: {
    url?: string;
    tokenStatus?: string;
    verificationFails?: boolean;
    initializeFails?: boolean;
    tokenValue?: string;
    cardId?: string;
    environment?: string;
    secureContext?: boolean;
  } = {},
) {
  const events: string[] = [];
  const requests: any[] = [];
  const messages: any[] = [];
  const tokenizations: any[] = [];
  const elements = new Map<string, any>();
  const config = {
    environment: options.environment ?? "production",
    method,
    purpose: "charge",
    amount: "10.00",
    currency: "AUD",
    country: "AU",
    name: "Alice",
    email: "alice@example.com",
    applicationId: "test-app",
    locationId: "test-location",
    checkoutId: "checkout-one",
    returnUrl: "/",
    ...(options.cardId ? { cardId: options.cardId } : {}),
  };
  for (const id of [
    "payment-config",
    "status",
    "submit",
    "cancel",
    "back",
    "wallet-container",
  ]) {
    const listeners: Record<string, () => void> = {};
    elements.set(id, {
      textContent: id === "payment-config" ? JSON.stringify(config) : "Loading",
      disabled: id === "submit",
      hidden: false,
      addEventListener(type: string, action: () => void) {
        listeners[type] = action;
      },
      classList: { add() {} },
      setAttribute() {},
      click() {
        if (!this.disabled) listeners.click?.();
      },
    });
  }
  const instrument = {
    async attach(selector: string) {
      events.push(`attach:${selector}`);
    },
    async tokenize(...args: unknown[]) {
      events.push("tokenize");
      tokenizations.push(args);
      return {
        status: options.tokenStatus ?? "OK",
        token: options.tokenValue ?? "wnon:test-wallet",
      };
    },
  };
  const payments = {
    async card() {
      return instrument;
    },
    paymentRequest(request: unknown) {
      events.push("request");
      return request;
    },
    async applePay() {
      events.push("apple-pay");
      if (options.initializeFails) throw new Error("Provider unavailable");
      return instrument;
    },
    async googlePay() {
      events.push("google-pay");
      return instrument;
    },
    async verifyBuyer(token: string, details: any) {
      assert.equal(token, "wnon:test-wallet");
      assert.equal(details.amount, "10.00");
      assert.equal(details.currencyCode, "AUD");
      events.push("verify");
      if (options.verificationFails)
        throw new Error("Buyer verification failed");
      return { token: "verification-private-token" };
    },
  };
  const window = {
    isSecureContext: options.secureContext ?? true,
    parent: { postMessage: (...args: any[]) => messages.push(args) },
    Square: { payments: () => payments },
  };
  runInNewContext(script, {
    window,
    location: new URL(
      options.url ?? "https://cafe.example/api/payments/form/test",
    ),
    document: { getElementById: (id: string) => elements.get(id) ?? null },
    fetch: async (_url: unknown, init: any) => {
      events.push("post");
      requests.push(JSON.parse(init.body));
      return Response.json({ status: "fulfilled" });
    },
  });
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  return { events, requests, messages, elements, flush, tokenizations };
}

test("saved-card checkout passes the selected card to Square and submits its opaque SDK token unchanged", async () => {
  const p = page(squareClientScript(), "card", {
    cardId: "ccof:selected-saved-card",
    tokenValue: "opaque-square-verified-card-token",
  });
  await p.flush();
  p.elements.get("submit").click();
  await p.flush();
  assert.equal(p.tokenizations[0][1], "ccof:selected-saved-card");
  assert.equal(p.tokenizations[0][0].intent, "CHARGE");
  assert.equal(p.requests.length, 1);
  assert.equal(p.requests[0].sourceId, "opaque-square-verified-card-token");
  assert.ok(!p.events.includes("verify"));
});

test("only Sandbox on secure loopback may use HTTP for card testing", async () => {
  for (const hostname of ["localhost", "127.0.0.1", "[::1]"]) {
    const p = page(squareClientScript(), "card", {
      environment: "sandbox",
      url: `http://${hostname}:8180/api/payments/form/test`,
    });
    await p.flush();
    assert.equal(p.elements.get("submit").disabled, false);
  }
  for (const options of [
    {
      environment: "production",
      url: "http://localhost:8180/api/payments/form/test",
    },
    {
      environment: "sandbox",
      url: "http://cafe.example/api/payments/form/test",
    },
    {
      environment: "sandbox",
      url: "http://localhost:8180/api/payments/form/test",
      secureContext: false,
    },
  ]) {
    const p = page(squareClientScript(), "card", options);
    await p.flush();
    assert.equal(p.elements.get("submit").disabled, true);
    assert.match(
      p.elements.get("status").textContent,
      /Secure payments require/,
    );
  }
});

test("local and minified production wallet scripts initialize and tokenize from the click before verification or submission", async () => {
  const compiled = await build({
    entryPoints: ["server/square-page.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    minify: true,
    write: false,
  });
  const module = { exports: {} as { squareClientScript: () => string } };
  runInNewContext(compiled.outputFiles[0].text, {
    module,
    exports: module.exports,
  });
  for (const script of [
    squareClientScript(),
    module.exports.squareClientScript(),
  ]) {
    for (const method of ["apple-pay", "google-pay"]) {
      const p = page(script, method);
      await p.flush();
      assert.equal(p.elements.get("status").textContent, "");
      assert.equal(
        p.requests.length,
        0,
        "Opening a wallet must never submit payment",
      );
      const target = method === "apple-pay" ? "submit" : "wallet-container";
      p.elements.get(target).click();
      assert.equal(
        p.events.at(-1),
        "tokenize",
        "Wallet sheet starts within the click gesture",
      );
      p.elements.get(target).click();
      await p.flush();
      assert.deepEqual(p.events.slice(-3), ["tokenize", "verify", "post"]);
      assert.equal(p.requests.length, 1, "A double click must not pay twice");
      assert.equal(
        p.requests[0].verificationToken,
        "verification-private-token",
      );
      assert.equal(p.messages.length, 1);
      assert.equal(p.messages[0][0].checkoutId, "checkout-one");
      assert.equal(p.messages[0][1], "https://cafe.example");
      if (method === "google-pay") {
        assert(p.events.includes("attach:#wallet-container"));
        assert.equal(p.elements.get("submit").hidden, true);
      }
    }
  }
});

test("cancelled wallets and failed buyer verification never submit payment and permit retry", async () => {
  for (const options of [
    { tokenStatus: "Cancel" },
    { verificationFails: true },
  ]) {
    const p = page(squareClientScript(), "apple-pay", options);
    await p.flush();
    p.elements.get("submit").click();
    await p.flush();
    assert.equal(p.requests.length, 0);
    assert.equal(p.messages.length, 0);
    assert.equal(p.elements.get("submit").disabled, false);
    assert.match(
      p.elements.get("status").textContent,
      /cancelled|verification failed/i,
    );
  }
});

test("wallets explain local HTTP restrictions and Apple Pay domain setup requirements", async () => {
  for (const options of [
    { url: "http://localhost:8080/api/payments/form/test" },
    { initializeFails: true },
  ]) {
    const p = page(squareClientScript(), "apple-pay", options);
    await p.flush();
    assert.equal(p.elements.get("submit").disabled, true);
    assert.match(
      p.elements.get("status").textContent,
      /HTTPS|domain registration/,
    );
    assert.equal(p.requests.length, 0);
  }
  const p = page(squareClientScript(), "google-pay", {
    url: "http://localhost:8080/api/payments/form/test",
  });
  await p.flush();
  assert.match(p.elements.get("status").textContent, /HTTPS/);
  assert.equal(p.requests.length, 0);
});
