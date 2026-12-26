import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain, type Checkout } from "../server/domain";
import { createApp } from "../server/app";
import { SquarePayments } from "../server/square";
import type { Store, User, Voucher, MenuItem } from "../src/types";
import { cardsForCafe, onlinePaymentsAvailable } from "../src/online-payments";
import { cartPaymentMethod } from "../src/cart-payment";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const admin = await d.localTestingSignIn("marevalo@nepgroup.com");
  const customer = await d.testingLogin("customer");
  const owner = await d.testingLogin("owner");
  const store = (await db.get<Store>("stores", "demo-cafe"))!;
  await db.put("users", {
    ...customer.user,
    id: "other-card-user",
    email: "other-card@example.com",
  });
  const other = (await d.localExistingSignIn("other-card@example.com"))!;
  for (const voucher of await db.list<Voucher>("vouchers"))
    await db.delete("vouchers", voucher.id);
  const item: MenuItem = {
    id: "saved-card-item",
    storeId: store.id,
    category: "Coffee",
    subcategory: "Latte",
    groups: [
      {
        id: "size",
        name: "Size",
        variations: [{ id: "regular", name: "Regular", amount: 1000 }],
      },
    ],
  };
  await db.put("menu", item);
  const payments = new Map<string, any>();
  const vault = new Map<string, any>();
  const faults = {
    timeoutCreate: false,
    wrongFingerprint: false,
    decline: false,
  };
  const count = { captures: 0, cancels: 0, created: 0 };
  const paymentRequests: any[] = [];
  const transport: typeof fetch = async (input, options) => {
    const path = new URL(String(input)).pathname;
    const body = options?.body ? JSON.parse(String(options.body)) : {};
    const method = options?.method ?? "GET";
    if (path.startsWith("/v2/locations/"))
      return Response.json({
        location: {
          id: "LOC",
          name: "Test cafe",
          status: "ACTIVE",
          currency: "AUD",
          country: "AU",
          capabilities: ["CREDIT_CARD_PROCESSING"],
        },
      });
    if (path === "/v2/customers")
      return Response.json({
        customer: { id: `customer-${body.reference_id}` },
      });
    if (path === "/v2/cards") {
      if (!vault.has(body.idempotency_key))
        vault.set(body.idempotency_key, {
          id: `ccof:${body.idempotency_key}`,
          card_brand: "VISA",
          last_4: "1111",
          exp_month: 12,
          exp_year: new Date().getFullYear() + 3,
          fingerprint: "saved-fingerprint",
        });
      return Response.json({ card: vault.get(body.idempotency_key) });
    }
    if (path.startsWith("/v2/cards/") && path.endsWith("/disable"))
      return Response.json({ card: { enabled: false } });
    if (path === "/v2/payments" && method === "POST") {
      paymentRequests.push(body);
      assert.equal(body.autocomplete, false);
      if (faults.decline)
        return Response.json(
          { errors: [{ detail: "Private provider decline" }] },
          { status: 400 },
        );
      const key = body.idempotency_key;
      if (!payments.has(key)) {
        count.created++;
        payments.set(key, {
          id: `payment-${key}`,
          status: "APPROVED",
          reference_id: key,
          location_id: "LOC",
          amount_money: body.amount_money,
          customer_id: body.customer_id,
          card_details: {
            card: {
              fingerprint: faults.wrongFingerprint
                ? "wrong-fingerprint"
                : "saved-fingerprint",
            },
          },
        });
      }
      if (faults.timeoutCreate) {
        faults.timeoutCreate = false;
        throw new Error("Timeout after authorization");
      }
      return Response.json({ payment: payments.get(key) });
    }
    if (path.startsWith("/v2/payments/")) {
      const p = [...payments.values()].find((p) => p.id === path.split("/")[3]);
      assert(p, "A payment must exist before it can be read or captured");
      if (path.endsWith("/complete")) {
        if (p.status !== "COMPLETED") count.captures++;
        p.status = "COMPLETED";
      }
      if (path.endsWith("/cancel")) {
        count.cancels++;
        p.status = "CANCELED";
      }
      return Response.json({ payment: p });
    }
    throw new Error(`Unexpected mocked endpoint: ${method} ${path}`);
  };
  const square = new SquarePayments(d, transport, () => "2".repeat(64));
  const app = createApp(d, { squarePayments: square });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const post = (
    path: string,
    body: unknown,
    token = customer.token,
    key = "new-payment",
  ) =>
    fetch(base + "/api" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "Idempotency-Key": key,
      },
      body: JSON.stringify(body),
    });
  const get = (path: string, token = customer.token) =>
    fetch(base + "/api" + path, {
      headers: { Authorization: `Bearer ${token}` },
    });
  const formPath = (url: string) => new URL(url).pathname.slice(4);
  const connect = async (environment = "sandbox") => {
    assert.equal(
      (
        await post(
          `/cafes/${store.id}/square`,
          {
            environment,
            locationId: "LOC",
            applicationId: "application-id",
            accessToken: "mock-private-access-token",
          },
          owner.token,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await post(
          `/cafes/${store.id}/payments`,
          { enabled: true },
          owner.token,
        )
      ).status,
      200,
    );
  };
  const saveCard = async (token = customer.token) => {
    const setup = await post("/cards/setup", { storeId: store.id }, token);
    assert.equal(setup.status, 200);
    const { url } = await setup.json();
    const form = await get(formPath(url), token);
    assert.equal(form.status, 200);
    assert.equal(form.headers.get("referrer-policy"), "no-referrer");
    assert.match(form.headers.get("content-security-policy")!, /squarecdn/);
    const html = await form.text();
    assert.match(html, /card-container/);
    assert.ok(!html.includes("mock-private-access-token"));
    const saved = await post(
      formPath(url),
      { sourceId: "cnon:test-card-source", name: "Alice", consent: true },
      token,
    );
    assert.equal(saved.status, 200);
    const state = await (await get("/bootstrap", token)).json();
    return state.cards.find((card: any) => card.provider === "square");
  };
  const orderBody = {
    type: "order",
    storeId: store.id,
    orderName: "Alice",
    useVouchers: false,
    payment: "card",
    lines: [
      {
        itemId: item.id,
        selections: { size: "regular" },
        quantity: 1,
        note: "",
        unitAmount: 1,
      },
    ],
  };
  const begin = async (body: unknown, key = "new-payment") => {
    const response = await post("/checkout", body, customer.token, key);
    assert.equal(response.status, 200);
    const data = await response.json();
    return { ...data, path: formPath(data.url) };
  };
  return {
    db,
    d,
    square,
    store,
    admin,
    customer,
    owner,
    other,
    faults,
    count,
    payments,
    paymentRequests,
    base,
    post,
    get,
    connect,
    saveCard,
    formPath,
    orderBody,
    begin,
    app,
  };
}

test("Admin switching Square environments keeps saved cards isolated and restores their usability when switched back", async (t) => {
  const { square, store, admin, customer, connect, saveCard } = await setup(t);
  await connect();
  const card = await saveCard();
  assert.equal(
    (await square.cards(customer.user)).find((row) => row.id === card.id)!
      .usable,
    true,
  );
  await square.configure(
    admin.user,
    store.id,
    {
      environment: "production",
      locationId: "LOC",
      applicationId: "production-application",
      accessToken: "production-fixture-token",
    },
    false,
  );
  assert.equal(
    (await square.cards(customer.user)).find((row) => row.id === card.id)!
      .usable,
    true,
  );
  await square.activateEnvironment(admin.user, store.id, {
    environment: "production",
  });
  assert.equal(
    (await square.cards(customer.user)).find((row) => row.id === card.id)!
      .usable,
    false,
  );
  await square.activateEnvironment(admin.user, store.id, {
    environment: "sandbox",
  });
  assert.equal(
    (await square.cards(customer.user)).find((row) => row.id === card.id)!
      .usable,
    true,
  );
});

test("customers save only safe example card details in local testing mode, with consent and expiry validation", async (t) => {
  const { db, post, get, other, customer, d, square } = await setup(t);
  const body = {
    name: "Alice",
    brand: "visa",
    exp_month: 12,
    exp_year: new Date().getFullYear() + 2,
    consent: true,
  };
  for (const invalid of [
    { ...body, consent: false },
    { ...body, number: "4111111111111111" },
    { ...body, cvc: "123" },
    { ...body, exp_year: 2000 },
  ])
    assert.equal((await post("/cards/testing", invalid)).status, 400);
  const response = await post("/cards/testing", body);
  assert.equal(response.status, 200);
  const card = await response.json();
  assert.equal(card.last4, "4242");
  const raw = JSON.stringify(await db.list("testingCards"));
  assert.ok(!raw.includes("4111111111111111"));
  assert.ok(!raw.includes("cvc"));
  assert.equal((await (await get("/bootstrap")).json()).cards.length, 1);
  assert.equal(
    (await (await get("/bootstrap", other.token)).json()).cards.length,
    0,
  );
  assert.equal(
    (await post("/cards/delete", { id: card.id }, other.token)).status,
    404,
  );
  const productionServer = createApp(d, {
    production: true,
    squarePayments: square,
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) =>
    productionServer.on("listening", resolve),
  );
  t.after(
    () =>
      new Promise<void>((resolve) => productionServer.close(() => resolve())),
  );
  const url = `http://127.0.0.1:${(productionServer.address() as any).port}/api`;
  const verification = await d.requestCode(customer.user.email);
  const normalLogin = await d.verify(
    customer.user.email,
    verification.developmentCode,
  );
  const headers = {
    Authorization: `Bearer ${normalLogin.token}`,
    "Content-Type": "application/json",
  };
  assert.equal(
    (
      await fetch(url + "/cards/testing", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      })
    ).status,
    404,
  );
  assert.equal(
    (await (await fetch(url + "/bootstrap", { headers })).json()).cards.length,
    0,
  );
  assert.equal((await post("/cards/delete", { id: card.id })).status, 200);
});

test("card saving with Square stores only vault references and masked details, and cannot be used across customer accounts", async (t) => {
  const { db, post, get, connect, saveCard, other, store } = await setup(t);
  await connect();
  const card = await saveCard();
  assert.equal(card.last4, "1111");
  assert.equal(card.storeId, store.id);
  const publicData = await (await get("/bootstrap")).text();
  for (const secret of [
    "test-card-source",
    "mock-private-access-token",
    "encryptedToken",
    "fingerprint",
    "customerId",
    "providerId",
  ])
    assert.ok(!publicData.includes(secret));
  const privateData = JSON.stringify(await db.list("savedCards"));
  assert.ok(!privateData.includes("mock-private-access-token"));
  assert.ok(!privateData.includes("test-card-source"));
  assert.equal(
    (await post("/cards/delete", { id: card.id }, other.token)).status,
    404,
  );
  assert.equal((await post("/cards/delete", { id: card.id })).status, 200);
  assert.equal((await db.list("savedCards")).length, 0);
});

test("Card payment requires an owned saved card and active cafe payments; request-supplied fake cards cannot bypass the rule", async (t) => {
  const { db, post, connect, saveCard, orderBody, store, owner, other, count } =
    await setup(t);
  await connect();
  assert.equal((await post("/checkout", orderBody)).status, 409);
  assert.equal(
    (
      await post(
        "/checkout",
        { ...orderBody, savedCardId: "made-up", cards: [{ last4: "1111" }] },
        undefined,
        "fake-card",
      )
    ).status,
    409,
  );
  const otherCard = await saveCard(other.token);
  assert.equal(
    (
      await post(
        "/checkout",
        { ...orderBody, savedCardId: otherCard.id },
        undefined,
        "someone-elses-card",
      )
    ).status,
    409,
  );
  const card = await saveCard();
  assert.equal(
    (await post(`/cafes/${store.id}/payments`, { enabled: false }, owner.token))
      .status,
    200,
  );
  assert.equal(
    (
      await post(
        "/checkout",
        { ...orderBody, savedCardId: card.id },
        undefined,
        "cafe-off",
      )
    ).status,
    403,
  );
  assert.equal(count.created, 0);
  assert.equal((await db.list("paymentAttempts")).length, 0);
});

test("saved-card payment rejects raw numbers, missing tokens, control characters and excessive input before attempting payment", async (t) => {
  const { db, connect, saveCard, begin, post, orderBody, count } =
    await setup(t);
  await connect();
  const card = await saveCard();
  const started = await begin({ ...orderBody, savedCardId: card.id });
  for (const sourceId of [
    undefined,
    "",
    "4111111111111111",
    "bad token",
    "bad\nvalue",
    "x".repeat(4001),
  ])
    assert.equal((await post(started.path, { sourceId })).status, 400);
  assert.equal(count.created, 0);
  assert.equal(count.captures, 0);
  assert.equal((await db.list("paymentAttempts")).length, 0);
});

test("a saved-card checkout uses menu prices, verifies the stored fingerprint before capture and fulfills exactly once", async (t) => {
  const { db, connect, saveCard, begin, post, get, orderBody, count } =
    await setup(t);
  await connect();
  const card = await saveCard();
  const started = await begin({ ...orderBody, savedCardId: card.id });
  assert.equal(
    started.embedded,
    true,
    "Saved-card checkout supports the secure modal",
  );
  assert.equal(
    count.created,
    0,
    "Opening checkout does not authorize a payment",
  );
  assert.equal(count.captures, 0);
  assert.equal((await post("/cards/delete", { id: card.id })).status, 409);
  const form = await get(started.path);
  assert.equal(form.headers.get("X-Frame-Options"), "SAMEORIGIN");
  const html = await form.text();
  assert.match(html, /Pay with saved card/);
  assert.ok(!html.includes('id="card-container"'));
  const paid = await post(started.path, {
    sourceId: "opaque-square-stored-card-verification",
  });
  assert.equal(paid.status, 200);
  const result = await paid.json();
  assert.equal(result.status, "fulfilled");
  assert.equal(result.result.total, 1000);
  assert.equal(count.captures, 1);
  const again = await get(`/checkout/${started.checkoutId}`);
  assert.equal((await again.json()).result.id, result.result.id);
  assert.equal(count.captures, 1);
  assert.equal((await db.list("paymentAttempts")).length, 0);
});

test("Apple Pay and Google Pay remain independent choices without an app-saved card, and their secure forms expose no card entry", async (t) => {
  const { connect, begin, post, get, orderBody, count } = await setup(t);
  await connect();
  for (const method of ["apple-pay", "google-pay"]) {
    const started = await begin({ ...orderBody, payment: method }, method);
    assert.equal(started.embedded, true);
    const html = await (await get(started.path)).text();
    assert.ok(!html.includes('id="card-container"'));
    assert.ok(html.includes(`"method":"${method}"`));
    assert.equal(
      (
        await (
          await post(started.path, { sourceId: "wnon:wallet-source" })
        ).json()
      ).status,
      "fulfilled",
    );
  }
  assert.equal(count.captures, 2);
  assert.equal(
    cartPaymentMethod(0, "cafe", { storeId: "cafe", method: "apple-pay" }),
    "apple-pay",
  );
  assert.equal(
    cartPaymentMethod(500, "cafe", { storeId: "cafe", method: "google-pay" }),
    "google-pay",
  );
});

test("wallet buyer verification reaches Square, stays encrypted during retries, and cannot double-charge", async (t) => {
  const {
    db,
    connect,
    begin,
    post,
    get,
    orderBody,
    faults,
    count,
    paymentRequests,
  } = await setup(t);
  await connect();
  const started = await begin({ ...orderBody, payment: "google-pay" });
  for (const verificationToken of [null, "", "bad token", "x".repeat(4001)]) {
    assert.equal(
      (
        await post(started.path, {
          sourceId: "wnon:test-wallet",
          verificationToken,
        })
      ).status,
      400,
    );
  }
  assert.equal(paymentRequests.length, 0);
  faults.timeoutCreate = true;
  const verificationToken = "verified-wallet-buyer-private";
  assert.equal(
    (
      await post(started.path, {
        sourceId: "wnon:test-wallet",
        verificationToken,
      })
    ).status,
    503,
  );
  const attempt = await db.get<any>("paymentAttempts", started.checkoutId);
  assert.ok(attempt.verification);
  assert(!JSON.stringify(attempt).includes(verificationToken));
  const completed = await get(`/checkout/${started.checkoutId}`);
  assert.equal((await completed.json()).status, "fulfilled");
  assert.equal(paymentRequests.length, 2);
  assert(
    paymentRequests.every((r) => r.verification_token === verificationToken),
  );
  assert.equal(count.created, 1);
  assert.equal(count.captures, 1);
});

test("the Apple Pay domain association URL serves the official file rather than the app HTML", async (t) => {
  const { base } = await setup(t);
  const response = await fetch(
    base + "/.well-known/apple-developer-merchantid-domain-association",
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /text\/plain/);
  const file = await response.text();
  assert.match(file, /^[a-f\d\s]+$/i);
  assert.ok(file.length > 1000);
});

test("voucher shortfalls require a saved card and a mismatched authorization is cancelled without capture or losing voucher credit", async (t) => {
  const {
    db,
    store,
    customer,
    connect,
    saveCard,
    begin,
    post,
    orderBody,
    faults,
    count,
  } = await setup(t);
  await connect();
  const credit: Voucher = {
    id: "partial-card-credit",
    code: "par001",
    storeId: store.id,
    email: customer.user.email,
    balance: 400,
    initialAmount: 400,
    expiresAt: Date.now() + 86400000,
  };
  await db.put("vouchers", credit);
  assert.equal(
    (await post("/checkout", { ...orderBody, useVouchers: true })).status,
    409,
  );
  assert.equal(
    (await db.get<Voucher>("vouchers", credit.id))!.reservedBy,
    undefined,
  );
  const card = await saveCard();
  const started = await begin(
    { ...orderBody, useVouchers: true, savedCardId: card.id },
    "partial-card",
  );
  faults.wrongFingerprint = true;
  assert.equal(
    (
      await post(started.path, {
        sourceId: "opaque-square-wrong-card-verification",
      })
    ).status,
    409,
  );
  assert.equal(count.captures, 0);
  assert.equal(count.cancels, 1);
  assert.equal((await db.get<Voucher>("vouchers", credit.id))!.balance, 400);
  assert.equal(
    (await db.get<Voucher>("vouchers", credit.id))!.reservedBy,
    undefined,
  );
});

test("uncertain authorizations retry with the same idempotency key; cancellation never captures a pending authorization", async (t) => {
  const { connect, saveCard, begin, post, get, orderBody, faults, count } =
    await setup(t);
  await connect();
  const card = await saveCard();
  let started = await begin(
    { ...orderBody, savedCardId: card.id },
    "uncertain-one",
  );
  faults.timeoutCreate = true;
  assert.equal(
    (await post(started.path, { sourceId: "cnon:verified-one" })).status,
    503,
  );
  assert.equal(
    (await (await get(`/checkout/${started.checkoutId}`)).json()).status,
    "fulfilled",
  );
  assert.equal(count.created, 1);
  assert.equal(count.captures, 1);
  started = await begin(
    { ...orderBody, savedCardId: card.id },
    "uncertain-two",
  );
  faults.timeoutCreate = true;
  assert.equal(
    (await post(started.path, { sourceId: "cnon:verified-two" })).status,
    503,
  );
  assert.equal((await post(started.path, { cancel: true })).status, 200);
  assert.equal(count.created, 2);
  assert.equal(count.captures, 1);
  assert.equal(count.cancels, 1);
});

test("online option availability requires explicit cafe activation and valid, appropriately scoped card records", () => {
  const store = {
    id: "cafe",
    paymentProvider: "square",
    onlinePaymentsAvailable: true,
  } as Store;
  const data = { paymentsEnabled: true };
  assert.equal(onlinePaymentsAvailable(data, store), false);
  assert.equal(
    onlinePaymentsAvailable(data, { ...store, onlinePaymentsEnabled: true }),
    true,
  );
  const card = {
    id: "saved",
    brand: "visa",
    last4: "1111",
    exp_month: 12,
    exp_year: new Date().getFullYear() + 3,
    provider: "square" as const,
    storeId: "cafe",
    usable: true,
  };
  assert.equal(cardsForCafe([card], store).length, 1);
  assert.equal(
    cardsForCafe([{ ...card, storeId: "another" }], store).length,
    0,
  );
  assert.equal(
    cardsForCafe(
      [{ ...card, provider: "testing" }],
      { ...store, paymentEnvironment: "production" },
      true,
    ).length,
    0,
  );
});

test("guests pay with a one-time card through an embedded Square form without saving a card", async (t) => {
  const { db, d, connect, post, get, formPath, orderBody, count } =
    await setup(t);
  await connect();
  const guest = await d.startGuest("one-time-card@example.com");
  const response = await post(
    "/checkout",
    orderBody,
    guest.token,
    "guest-card",
  );
  assert.equal(response.status, 200);
  const started = await response.json();
  assert.equal(started.embedded, true);
  const form = await get(formPath(started.url), guest.token);
  assert.equal(form.status, 200);
  assert.equal(form.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.match(
    form.headers.get("content-security-policy")!,
    /frame-ancestors 'self'/,
  );
  const html = await form.text();
  assert.match(html, /card-container/);
  assert.match(html, /not saved/);
  assert.ok(!html.includes("mock-private-access-token"));
  assert.equal(
    (await post("/cards/setup", { storeId: orderBody.storeId }, guest.token))
      .status,
    401,
  );
  const paid = await post(
    formPath(started.url),
    { sourceId: "cnon:guest-one-time-source" },
    guest.token,
  );
  assert.equal(paid.status, 200);
  assert.equal((await paid.json()).status, "fulfilled");
  assert.equal(count.captures, 1);
  assert.equal((await db.list("savedCards")).length, 0);
  assert.equal(
    (await db.list("users")).some((u: any) => u.email === guest.user.email),
    false,
  );
});

test("guests buy vouchers by one-time Square card without creating an account, receive their codes, and can register after payment", async (t) => {
  const { db, d, post, get, connect, formPath, count } = await setup(t);
  await connect();
  const guest = await d.startGuest("card-voucher-guest@example.com");
  const body = {
    type: "vouchers",
    storeId: "demo-cafe",
    quantity: 2,
    amount: 1000,
    month: 12,
    year: new Date().getUTCFullYear() + 1,
    payment: "card",
  };
  const started = await post(
    "/checkout",
    body,
    guest.token,
    "guest-vouchers-card",
  );
  assert.equal(started.status, 200);
  const checkout = await started.json();
  assert.equal(checkout.embedded, true);
  assert.equal(
    (await db.list<User>("users")).some((u) => u.email === guest.user.email),
    false,
  );
  const paid = await post(
    formPath(checkout.url),
    { sourceId: "cnon:guest-voucher-payment" },
    guest.token,
  );
  assert.equal(paid.status, 200);
  const result = await paid.json();
  assert.equal(result.status, "fulfilled");
  assert.equal(result.result.voucherCount, 2);
  assert.equal(result.result.vouchers.length, 2);
  const purchase = await (
    await get("/checkout/" + checkout.checkoutId, guest.token)
  ).json();
  assert.equal(purchase.purchase.pendingCash, false);
  assert.equal(purchase.purchase.vouchers.length, 2);
  const retry = await post(
    "/checkout",
    body,
    guest.token,
    "guest-vouchers-card",
  );
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).result.vouchers.length, 2);
  assert.equal(count.captures, 1);
  const issued = (await db.list<Voucher>("vouchers")).filter(
    (v) => v.email === guest.user.email,
  );
  assert.equal(issued.length, 2);
  const receipt = (await db.list<any>("jobs")).find(
    (j) => j.to === guest.user.email,
  );
  for (const v of issued) assert.ok(receipt.message.includes(v.code));
  assert.equal((await db.list("savedCards")).length, 0);
  const account = await post(
    "/guest/register",
    { password: "Voucher1! guest password" },
    guest.token,
  );
  assert.equal(account.status, 200);
  assert.equal((await account.json()).user.role, "customer");
});

test("voucher Apple Pay and Google Pay are separate methods for guests and customers and do not require a saved card", async (t) => {
  const { db, d, post, get, connect, formPath, customer, count } =
    await setup(t);
  await connect();
  const guest = await d.startGuest("wallet-vouchers@example.com");
  for (const [label, session] of [
    ["guest", guest],
    ["customer", customer],
  ] as const) {
    for (const method of ["apple-pay", "google-pay"] as const) {
      const key = `voucher-${label}-${method}`;
      const response = await post(
        "/checkout",
        {
          type: "vouchers",
          storeId: "demo-cafe",
          quantity: 1,
          amount: 1000,
          month: 12,
          year: new Date().getUTCFullYear() + 1,
          payment: method,
        },
        session.token,
        key,
      );
      assert.equal(response.status, 200);
      const started = await response.json();
      const html = await (
        await get(formPath(started.url), session.token)
      ).text();
      assert.ok(html.includes(`"method":"${method}"`));
      assert.ok(!html.includes('id="card-container"'));
      const paid = await post(
        formPath(started.url),
        { sourceId: `wnon:${key}` },
        session.token,
      );
      assert.equal(paid.status, 200);
      assert.equal((await paid.json()).status, "fulfilled");
      const state = await (
        await get("/checkout/" + started.checkoutId, session.token)
      ).json();
      assert.equal(state.result.voucherCount, 1);
    }
  }
  assert.equal(count.captures, 4);
  assert.equal((await db.list("savedCards")).length, 0);
});

test("voucher electronic payments are rejected when the cafe has not enabled online payments while cash remains available", async (t) => {
  const { db, d, post, connect, store, count } = await setup(t);
  await connect();
  const configured = (await db.get<Store>("stores", store.id))!;
  await db.put("stores", { ...configured, onlinePaymentsEnabled: false });
  const guest = await d.startGuest("offline-vouchers@example.com");
  const body = {
    type: "vouchers",
    storeId: store.id,
    quantity: 1,
    amount: 1000,
    month: 12,
    year: new Date().getUTCFullYear() + 1,
  };
  for (const payment of ["card", "apple-pay", "google-pay"]) {
    const response = await post(
      "/checkout",
      { ...body, payment },
      guest.token,
      `disabled-${payment}`,
    );
    assert.equal(response.status, 403);
  }
  assert.equal(count.captures, 0);
  assert.equal((await db.list("vouchers")).length, 0);
  const cash = await post(
    "/checkout",
    { ...body, payment: "cash", cashAcknowledged: true },
    guest.token,
    "offline-cash-vouchers",
  );
  assert.equal(cash.status, 200);
  assert.equal((await cash.json()).pendingCash, true);
  assert.equal((await db.list("vouchers")).length, 0);
});
