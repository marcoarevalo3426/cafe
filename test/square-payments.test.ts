import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain, AppError, type Checkout } from "../server/domain";
import { createApp } from "../server/app";
import { SquarePayments } from "../server/square";
import { onlinePaymentsAvailable } from "../src/online-payments";
import { reconcilePayments } from "../server/integrations";
import type { MenuItem, Store, User, Voucher } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const adminLogin = await d.localTestingSignIn("marevalo@nepgroup.com");
  const admin = adminLogin.user;
  const customerLogin = await d.testingLogin("customer");
  const ownerLogin = await d.testingLogin("owner");
  const store = (await db.get<Store>("stores", "demo-cafe"))!;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const other = {
    ...store,
    id: "other-square-cafe",
    ownerId: "someone-else",
    onlinePaymentsEnabled: false,
  };
  await db.put("stores", other);
  for (const voucher of await db.list<Voucher>("vouchers"))
    await db.delete("vouchers", voucher.id);
  const item: MenuItem = {
    id: "square-coffee",
    storeId: store.id,
    category: "Coffee",
    subcategory: "Coffee",
    groups: [
      {
        id: "size",
        name: "Size",
        variations: [{ id: "regular", name: "Regular", amount: 1000 }],
      },
    ],
  };
  await db.put("menu", item);
  const orders = new Map<string, any>();
  const payments = new Map<string, any>();
  const links = new Map<string, any>();
  const calls: {
    path: string;
    method: string;
    body: any;
    authorization: string;
    host: string;
  }[] = [];
  const faults = { timeoutCreate: false, cancel: false, badLocation: false };
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({
      path,
      method,
      body,
      authorization: new Headers(init?.headers).get("Authorization") ?? "",
      host: url.hostname,
    });
    assert.equal(
      new Headers(init?.headers).get("Square-Version"),
      "2026-11-18",
    );
    if (path.startsWith("/v2/locations/"))
      return Response.json({
        location: {
          id: path.split("/").at(-1),
          name: "Test location",
          status: "ACTIVE",
          currency: faults.badLocation ? "USD" : "AUD",
          capabilities: ["CREDIT_CARD_PROCESSING"],
        },
      });
    if (method === "POST" && path === "/v2/online-checkout/payment-links") {
      const key = body.idempotency_key;
      if (!links.has(key)) {
        const link = {
          id: `link-${key}`,
          order_id: `order-${key}`,
          url: `https://sandbox.square.link/u/${key}`,
        };
        links.set(key, link);
        orders.set(link.order_id, {
          id: link.order_id,
          location_id: body.order.location_id,
          reference_id: body.order.reference_id,
          state: "OPEN",
          total_money: body.order.line_items[0].base_price_money,
          tenders: [],
        });
      }
      if (faults.timeoutCreate) {
        faults.timeoutCreate = false;
        throw new Error("Simulated timeout after Square created the link");
      }
      return Response.json({ payment_link: links.get(key) });
    }
    if (path.startsWith("/v2/orders/"))
      return Response.json({ order: orders.get(path.split("/").at(-1)!) });
    if (path.startsWith("/v2/payments/"))
      return Response.json({ payment: payments.get(path.split("/").at(-1)!) });
    if (
      method === "DELETE" &&
      path.startsWith("/v2/online-checkout/payment-links/")
    ) {
      if (faults.cancel) return Response.json({ errors: [] }, { status: 503 });
      const link = [...links.values()].find(
        (entry) => entry.id === path.split("/").at(-1),
      );
      orders.get(link.order_id).state = "CANCELED";
      return Response.json({ cancelled_order_id: link.order_id });
    }
    throw new Error(`Unmocked Square endpoint ${method} ${path}`);
  };
  const square = new SquarePayments(d, transport, () => "1".repeat(64));
  const server = createApp(d, { squarePayments: square }).listen(
    0,
    "127.0.0.1",
  );
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  // Existing hosted payment links remain resumable after the saved-card SDK
  // rollout. Seed those historical checkouts explicitly; new flows are covered
  // in saved-cards.test.ts without this adapter.
  const post = async (
    path: string,
    body: unknown,
    token = adminLogin.token,
    key = "square-checkout",
  ) => {
    const input = body as any;
    if (path === "/checkout" && input.payment === "card") {
      const account = await d.authenticate(token);
      const cafe = await db.get<Store>("stores", input.storeId);
      if (account && cafe?.onlinePaymentsEnabled) {
        try {
          const old = (await db.list<Checkout>("checkouts")).find(
            (c) => c.key === key && c.userId === account.id,
          );
          const pending =
            old ??
            (await db.atomic(async () => {
              if (input.type === "order")
                return d.orderDraft(account, input, key);
              const draft = await d.generateDraft(account, input);
              return d.newCheckout(
                account,
                "vouchers",
                draft.store,
                draft.payload,
                draft.total,
                key,
              );
            }));
          if (pending.status === "pending" && pending.square?.mode !== "direct")
            await square.start(pending, "http://localhost:8080");
        } catch (error) {
          if (error instanceof AppError)
            return Response.json(
              { error: error.message },
              { status: error.status },
            );
          throw error;
        }
      }
    }
    return fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "Idempotency-Key": key,
      },
      body: JSON.stringify(body),
    });
  };
  const get = (path: string, token = adminLogin.token) =>
    fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
  const connection = {
    environment: "sandbox",
    locationId: "LOC_ONE",
    applicationId: "sandbox-app",
    accessToken: "test-square-private-token",
  };
  const connect = async () => {
    assert.equal(
      (await post(`/cafes/${store.id}/square`, connection)).status,
      200,
    );
    assert.equal(
      (await post(`/cafes/${store.id}/payments`, { enabled: true })).status,
      200,
    );
  };
  const orderBody = {
    type: "order",
    orderName: "Alice",
    storeId: store.id,
    payment: "card",
    useVouchers: false,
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
  const pay = (checkoutId: string, overrides: any = {}) => {
    const link = links.get(checkoutId);
    const order = orders.get(link.order_id);
    order.state = "COMPLETED";
    order.tenders = [{ payment_id: `payment-${checkoutId}` }];
    payments.set(`payment-${checkoutId}`, {
      order_id: order.id,
      location_id: order.location_id,
      status: "COMPLETED",
      amount_money: order.total_money,
      ...overrides,
    });
  };
  return {
    db,
    d,
    square,
    admin,
    store,
    owner,
    other,
    item,
    calls,
    faults,
    orders,
    payments,
    links,
    adminLogin,
    ownerLogin,
    customerLogin,
    post,
    get,
    connect,
    connection,
    orderBody,
    pay,
  };
}

test("Admin keeps separate encrypted Square configurations per cafe and activates either environment without losing the other", async (t) => {
  const {
    db,
    square,
    store,
    other,
    admin,
    post,
    get,
    connect,
    connection,
    calls,
    faults,
  } = await setup(t);
  await connect();
  const path = `/admin/cafes/${store.id}/square`;
  const original = await db.get("paymentIntegrations", store.id);
  const production = {
    ...connection,
    environment: "production",
    applicationId: "production-app",
    locationId: "PROD_LOCATION",
    accessToken: "production-fixture-secret",
  };
  const saved = await post(`${path}/configurations/production`, production);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).environment, "production");
  assert.equal(calls.at(-1)!.host, "connect.squareup.com");
  assert.equal(calls.at(-1)!.authorization, `Bearer ${production.accessToken}`);
  assert.deepEqual(await db.get("paymentIntegrations", store.id), original);
  const status = await (await get(`${path}/configurations`)).json();
  assert.equal(status.activeEnvironment, "sandbox");
  assert.equal(status.sandbox.configured, true);
  assert.equal(status.production.configured, true);
  assert.equal(status.production.locationId, production.locationId);
  assert.doesNotMatch(
    JSON.stringify(status),
    /encryptedToken|accessToken|fixture-secret|private-token/,
  );
  const profiles = await db.list("squareConfigurations");
  assert.equal(profiles.length, 2);
  assert.doesNotMatch(
    JSON.stringify(profiles),
    /production-fixture-secret|test-square-private-token/,
  );
  assert.equal(
    (await post(`${path}/environment`, { environment: "production" })).status,
    200,
  );
  assert.equal((await square.status(store.id)).environment, "production");
  assert.equal(
    (await db.get<Store>("stores", store.id))!.onlinePaymentsEnabled,
    true,
  );
  assert.equal(
    (await square.configurations(admin, other.id)).activeEnvironment,
    null,
  );
  assert.equal((await square.status(other.id)).configured, false);
  const sandbox = await square.ordersConnection(store.id, "sandbox");
  await sandbox!.call(`/locations/${connection.locationId}`);
  assert.equal(calls.at(-1)!.host, "connect.squareupsandbox.com");
  assert.equal(calls.at(-1)!.authorization, `Bearer ${connection.accessToken}`);
  assert.equal(
    (await post(`${path}/environment`, { environment: "sandbox" })).status,
    200,
  );
  assert.deepEqual(await square.status(store.id), status.sandbox);
  // A blank token reuses only this environment's own saved token.
  assert.equal(
    (
      await post(`${path}/configurations/production`, {
        ...production,
        accessToken: "",
      })
    ).status,
    200,
  );
  assert.equal(calls.at(-1)!.authorization, `Bearer ${production.accessToken}`);
  assert.equal((await square.status(store.id)).environment, "sandbox");
  await db.put("monitoring", {
    id: "provider-sync",
    tasks: [
      {
        provider: "square",
        storeId: store.id,
        kind: "payments",
        cursor: "sandbox-cursor",
      },
    ],
  });
  assert.equal(
    (await post(`${path}/environment`, { environment: "production" })).status,
    409,
  );
  assert.equal((await square.status(store.id)).environment, "sandbox");
  await db.delete("monitoring", "provider-sync");
  const before = await db.list("squareConfigurations");
  faults.badLocation = true;
  assert.equal(
    (await post(`${path}/configurations/production`, production)).status,
    400,
  );
  assert.deepEqual(await db.list("squareConfigurations"), before);
});

test("Admin environment controls reject unauthorized users, unverified configurations, pending payments and stale forms", async (t) => {
  const {
    db,
    d,
    square,
    store,
    post,
    get,
    connect,
    connection,
    customerLogin,
    ownerLogin,
    orderBody,
    admin,
    other,
  } = await setup(t);
  const path = `/admin/cafes/${store.id}/square`;
  for (const token of [
    ownerLogin.token,
    customerLogin.token,
    "invalid-session",
  ])
    for (const response of [
      await get(`${path}/configurations`, token),
      await post(`${path}/configurations/production`, connection, token),
      await post(`${path}/environment`, { environment: "production" }, token),
    ])
      assert.equal(response.status, token === "invalid-session" ? 401 : 403);
  await connect();
  assert.equal(
    (await post(`${path}/environment`, { environment: "production" })).status,
    409,
  );
  assert.equal(
    (await post(`${path}/environment`, { environment: "invalid" })).status,
    400,
  );
  assert.equal(
    (
      await post(`/admin/cafes/${other.id}/square/configurations/production`, {
        ...connection,
        environment: "production",
        accessToken: "",
      })
    ).status,
    400,
  );
  const formUrl = await square.openForm(
    customerLogin.user,
    store.id,
    "http://localhost:8080",
  );
  const formToken = formUrl.split("/").at(-1)!;
  assert.equal((await square.form(formToken)).config.environment, "sandbox");
  assert.equal(
    (
      await post(`${path}/configurations/production`, {
        ...connection,
        environment: "production",
        applicationId: "production-app",
        accessToken: "production-secret",
      })
    ).status,
    200,
  );
  assert.equal(
    (await post(`${path}/environment`, { environment: "production" })).status,
    200,
  );
  await assert.rejects(square.form(formToken), /configuration changed/);
  const checkout = await post(
    "/checkout",
    orderBody,
    customerLogin.token,
    "environment-pending",
  );
  assert.equal(checkout.status, 200);
  assert.equal(
    (await post(`${path}/environment`, { environment: "sandbox" })).status,
    409,
  );
  assert.equal((await square.status(store.id)).environment, "production");
  // Saving the inactive configuration is safe while a payment is pending.
  assert.equal(
    (
      await post(`${path}/configurations/sandbox`, {
        ...connection,
        accessToken: "",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await post(`${path}/configurations/production`, {
        ...connection,
        environment: "production",
        accessToken: "production-secret",
      })
    ).status,
    409,
  );
  const active = await db.get("paymentIntegrations", store.id);
  const bad = new SquarePayments(
    d,
    async () => {
      throw new Error("No request allowed");
    },
    () => undefined,
  );
  await assert.rejects(
    bad.activateEnvironment(admin, store.id, { environment: "production" }),
    /Verify and save/,
  );
  assert.deepEqual(await db.get("paymentIntegrations", store.id), active);
});

test("Admin reads legacy integrations without migrating them and rejects profiles copied to a different cafe", async (t) => {
  const { db, square, store, other, admin, connect } = await setup(t);
  await connect();
  for (const row of await db.list<{ id: string }>("squareConfigurations"))
    await db.delete("squareConfigurations", row.id);
  const legacy = await db.get("paymentIntegrations", store.id);
  assert.equal(
    (await square.configurations(admin, store.id)).sandbox.configured,
    true,
  );
  assert.equal((await db.list("squareConfigurations")).length, 0);
  assert.deepEqual(await db.get("paymentIntegrations", store.id), legacy);
  await db.put("squareConfigurations", {
    id: `${other.id}:sandbox`,
    storeId: other.id,
    integration: legacy,
  });
  assert.equal(
    (await square.configurations(admin, other.id)).sandbox.configured,
    false,
  );
});

test("Admin cafe editing saves the profile and tier while online activation requires a verified integration", async (t) => {
  const { db, store, owner, post, ownerLogin, connect } = await setup(t);
  const body = {
    ...store,
    action: "cafe",
    storeId: store.id,
    name: "Updated cafe",
    address: "New address",
    phone: "0400000000",
    tier: "paid",
    onlinePaymentsEnabled: false,
  };
  assert.equal((await post("/admin", body, ownerLogin.token)).status, 403);
  assert.equal(
    (await post("/admin", { ...body, onlinePaymentsEnabled: true })).status,
    409,
  );
  assert.equal((await post("/admin", body)).status, 200);
  const saved = (await db.get<Store>("stores", store.id))!;
  assert.equal(saved.name, body.name);
  assert.equal(saved.tier, "paid");
  assert.equal(saved.address, body.address);
  assert.equal(saved.phone, body.phone);
  assert.deepEqual(await db.get("users", owner.id), {
    ...owner,
    tier: "premium",
  });
  await connect();
  assert.equal(
    (await post("/admin", { ...body, onlinePaymentsEnabled: true })).status,
    200,
  );
  const before = await db.get("stores", store.id);
  for (const values of [
    { name: "" },
    { tier: "invalid" },
    { onlinePaymentsEnabled: "true" },
    { currency: "USD" },
    { logo: "https://example.com/logo.svg" },
  ])
    assert.equal((await post("/admin", { ...body, ...values })).status, 400);
  assert.deepEqual(await db.get("stores", store.id), before);
});

test("owners manage only their own Square integration, tokens are encrypted and never returned, and blank tokens preserve saved credentials", async (t) => {
  const {
    db,
    store,
    other,
    post,
    get,
    ownerLogin,
    customerLogin,
    connection,
    calls,
  } = await setup(t);
  const path = `/cafes/${store.id}/square`;
  for (const token of [customerLogin.token, "invalid"])
    assert.ok(
      [401, 403].includes((await post(path, connection, token)).status),
    );
  assert.equal((await post(path, connection, ownerLogin.token)).status, 200);
  assert.equal((await get(path, ownerLogin.token)).status, 200);
  const raw = JSON.stringify(await db.get("paymentIntegrations", store.id));
  assert.ok(!raw.includes(connection.accessToken));
  assert.ok(raw.includes("encryptedToken"));
  const stored = await db.get<any>("paymentIntegrations", store.id);
  assert.equal(
    (await post(path, { ...connection, accessToken: "" }, ownerLogin.token))
      .status,
    200,
  );
  assert.notEqual(
    (await db.get<any>("paymentIntegrations", store.id)).encryptedToken,
    stored.encryptedToken,
  );
  assert.equal(calls.at(-1)!.authorization, `Bearer ${connection.accessToken}`);
  for (const response of [
    await get(path, ownerLogin.token),
    await get("/bootstrap", customerLogin.token),
    await get("/bootstrap"),
  ]) {
    const body = await response.text();
    assert.ok(!body.includes(connection.accessToken));
    assert.ok(!body.includes("encryptedToken"));
  }
  for (const suffix of ["square", "payments"]) {
    assert.equal(
      (
        await post(
          `/cafes/${other.id}/${suffix}`,
          suffix === "square" ? connection : { enabled: true },
          ownerLogin.token,
        )
      ).status,
      404,
    );
  }
  assert.equal(
    (await get(`/cafes/${other.id}/square`, ownerLogin.token)).status,
    404,
  );
  assert.equal(
    (
      await post(
        `/admin/cafes/${store.id}/square`,
        connection,
        ownerLogin.token,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await post(
        `/cafes/${store.id}/payments`,
        { enabled: true },
        ownerLogin.token,
      )
    ).status,
    200,
  );
});

test("Square checkout requests card and wallet support, charges menu prices and fulfills exactly once only after verified payment", async (t) => {
  const {
    db,
    store,
    post,
    get,
    connect,
    customerLogin,
    orderBody,
    calls,
    pay,
    payments,
  } = await setup(t);
  await connect();
  const count = (await db.list("orders")).length;
  const started = await post("/checkout", orderBody, customerLogin.token);
  assert.equal(started.status, 200);
  const { checkoutId, url } = await started.json();
  assert.match(url, /^https:\/\/sandbox.square.link\//);
  const request = calls.find(
    (call) => call.path === "/v2/online-checkout/payment-links",
  )!.body;
  assert.equal(request.order.line_items[0].base_price_money.amount, 1000);
  assert.deepEqual(request.checkout_options.accepted_payment_methods, {
    apple_pay: true,
    google_pay: true,
    cash_app_pay: false,
    afterpay_clearpay: false,
    bank_account: false,
  });
  assert.equal(
    (
      await (
        await get(`/checkout/${checkoutId}?paid=true`, customerLogin.token)
      ).json()
    ).status,
    "pending",
  );
  pay(checkoutId, { status: "APPROVED" });
  assert.equal(
    (await (await get(`/checkout/${checkoutId}`, customerLogin.token)).json())
      .status,
    "pending",
  );
  assert.equal((await db.list("orders")).length, count);
  pay(checkoutId);
  const completed = await get(`/checkout/${checkoutId}`, customerLogin.token);
  assert.equal(completed.status, 200);
  const result = await completed.json();
  assert.equal(result.status, "fulfilled");
  assert.equal(result.result.total, 1000);
  assert.equal(result.result.storeId, store.id);
  assert.equal((await db.list("orders")).length, count + 1);
  assert.equal(
    (await get(`/checkout/${checkoutId}`, customerLogin.token)).status,
    200,
  );
  assert.equal((await db.list("orders")).length, count + 1);
  assert.equal(payments.size, 1);
  assert.equal(
    (await post("/checkout/cancel", { id: checkoutId }, customerLogin.token))
      .status,
    409,
  );
});

test("partial vouchers pay only the remaining Square balance and failed cancellation retains reserved credit", async (t) => {
  const {
    db,
    store,
    post,
    get,
    connect,
    customerLogin,
    orderBody,
    faults,
    pay,
    calls,
  } = await setup(t);
  await connect();
  const credit: Voucher = {
    id: "square-credit",
    code: "sqv001",
    storeId: store.id,
    email: customerLogin.user.email,
    balance: 400,
    initialAmount: 400,
    expiresAt: Date.now() + 30 * 86400000,
  };
  await db.put("vouchers", credit);
  let response = await post(
    "/checkout",
    { ...orderBody, useVouchers: true },
    customerLogin.token,
    "partial-one",
  );
  assert.equal(response.status, 200);
  let { checkoutId } = await response.json();
  assert.equal(
    calls.find((call) => call.body?.idempotency_key === checkoutId)!.body.order
      .line_items[0].base_price_money.amount,
    600,
  );
  faults.cancel = true;
  assert.equal(
    (await post("/checkout/cancel", { id: checkoutId }, customerLogin.token))
      .status,
    502,
  );
  assert.equal(
    (await db.get<Voucher>("vouchers", credit.id))!.reservedBy,
    checkoutId,
  );
  faults.cancel = false;
  assert.equal(
    (await post("/checkout/cancel", { id: checkoutId }, customerLogin.token))
      .status,
    200,
  );
  assert.equal(
    (await db.get<Voucher>("vouchers", credit.id))!.reservedBy,
    undefined,
  );
  assert.equal((await db.get<Voucher>("vouchers", credit.id))!.balance, 400);
  response = await post(
    "/checkout",
    { ...orderBody, useVouchers: true },
    customerLogin.token,
    "partial-two",
  );
  ({ checkoutId } = await response.json());
  pay(checkoutId);
  const completed = await (
    await get(`/checkout/${checkoutId}`, customerLogin.token)
  ).json();
  assert.equal(completed.result.total, 1000);
  assert.equal(completed.result.voucherAmount, 400);
  assert.equal(await db.get<Voucher>("vouchers", credit.id), undefined);
});

test("a timeout after link creation retains the checkout, retries idempotently and prevents credential replacement", async (t) => {
  const {
    db,
    d,
    post,
    connect,
    customerLogin,
    orderBody,
    faults,
    links,
    store,
    connection,
  } = await setup(t);
  await connect();
  faults.timeoutCreate = true;
  assert.equal(
    (await post("/checkout", orderBody, customerLogin.token)).status,
    503,
  );
  const c = (await db.list<Checkout>("checkouts")).find((c) => c.square)!;
  assert.equal(c.status, "pending");
  assert.equal(c.square!.orderId, undefined);
  await d.cleanup(Date.now() + 26 * 3600000);
  assert.equal((await db.get<Checkout>("checkouts", c.id))!.status, "pending");
  assert.equal(
    (
      await post(`/cafes/${store.id}/square`, {
        ...connection,
        accessToken: "replacement-test-token",
      })
    ).status,
    409,
  );
  const retry = await post("/checkout", orderBody, customerLogin.token);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).checkoutId, c.id);
  assert.equal(links.size, 1);
  assert.equal(
    (await post("/checkout/cancel", { id: c.id }, customerLogin.token)).status,
    200,
  );
});

test("wrong amount, currency, order or location never fulfills an order", async (t) => {
  const {
    db,
    post,
    get,
    connect,
    customerLogin,
    orderBody,
    pay,
    orders,
    links,
  } = await setup(t);
  await connect();
  const before = (await db.list("orders")).length;
  for (const [index, override] of [
    { amount_money: { amount: 999, currency: "AUD" } },
    { amount_money: { amount: 1000, currency: "USD" } },
    { order_id: "wrong-order" },
    { location_id: "another-merchant-location" },
  ].entries()) {
    const response = await post(
      "/checkout",
      orderBody,
      customerLogin.token,
      `mismatch-${index}`,
    );
    const { checkoutId } = await response.json();
    pay(checkoutId, override);
    assert.equal(
      (await get(`/checkout/${checkoutId}`, customerLogin.token)).status,
      409,
    );
    assert.equal(
      (await db.get<Checkout>("checkouts", checkoutId))!.status,
      "pending",
    );
  }
  assert.equal((await db.list("orders")).length, before);
  const first = [...links.values()][0];
  orders.get(first.order_id).reference_id = "another-checkout";
  assert.equal(
    (await get(`/checkout/${[...links.keys()][0]}`, customerLogin.token))
      .status,
    409,
  );
});

test("each cafe's activation flag controls new payments while existing Square payments can finish after deactivation", async (t) => {
  const {
    store,
    other,
    post,
    get,
    connect,
    customerLogin,
    ownerLogin,
    orderBody,
    pay,
    connection,
    faults,
    db,
  } = await setup(t);
  faults.badLocation = true;
  assert.equal(
    (await post(`/cafes/${store.id}/square`, connection)).status,
    400,
  );
  assert.equal(await db.get("paymentIntegrations", store.id), undefined);
  faults.badLocation = false;
  await connect();
  const state = await (await get("/bootstrap", customerLogin.token)).json();
  assert.equal(
    onlinePaymentsAvailable(
      state,
      state.stores.find((s: Store) => s.id === store.id),
    ),
    true,
  );
  assert.equal(
    onlinePaymentsAvailable(
      state,
      state.stores.find((s: Store) => s.id === other.id),
    ),
    false,
  );
  const { checkoutId } = await (
    await post("/checkout", orderBody, customerLogin.token, "before-off")
  ).json();
  assert.equal(
    (
      await post(
        `/cafes/${store.id}/payments`,
        { enabled: false },
        ownerLogin.token,
      )
    ).status,
    200,
  );
  assert.equal(
    (await post("/checkout", orderBody, customerLogin.token, "after-off"))
      .status,
    403,
  );
  pay(checkoutId);
  assert.equal(
    (await (await get(`/checkout/${checkoutId}`, customerLogin.token)).json())
      .status,
    "fulfilled",
  );
});

test("Square voucher purchases issue no vouchers until verified payment completes", async (t) => {
  const { db, store, post, get, connect, customerLogin, pay } = await setup(t);
  await connect();
  const body = {
    type: "vouchers",
    storeId: store.id,
    quantity: 1,
    amount: 1000,
    month: 12,
    year: new Date().getUTCFullYear() + 1,
    payment: "card",
  };
  const response = await post("/checkout", body, customerLogin.token);
  assert.equal(response.status, 200);
  const { checkoutId } = await response.json();
  assert.equal((await db.list("vouchers")).length, 0);
  assert.equal(
    (
      await post(
        "/checkout",
        { ...body, payment: "cash", cashAcknowledged: true },
        customerLogin.token,
      )
    ).status,
    409,
  );
  pay(checkoutId);
  assert.equal(
    (await (await get(`/checkout/${checkoutId}`, customerLogin.token)).json())
      .status,
    "fulfilled",
  );
  assert.equal((await db.list<Voucher>("vouchers"))[0].balance, 1000);
  assert.equal(
    (
      await post(
        "/checkout",
        { ...body, payment: "cash", cashAcknowledged: true },
        customerLogin.token,
      )
    ).status,
    200,
  );
  assert.equal((await db.list("vouchers")).length, 1);
});

test("encrypted Square credentials are bound to one cafe and fail closed without the encryption key", async (t) => {
  const { db, d, square, store, other, connect, admin, connection } =
    await setup(t);
  await connect();
  const config = (await db.get<any>("paymentIntegrations", store.id))!;
  await db.put("paymentIntegrations", { ...config, id: other.id });
  assert.equal((await square.status(other.id)).configured, false);
  const unavailable = new SquarePayments(
    d,
    async () => {
      throw new Error("Must not send credentials");
    },
    () => undefined,
  );
  assert.equal((await unavailable.status(store.id)).configured, false);
  await assert.rejects(
    unavailable.configure(admin, store.id, connection),
    /storage is not configured/,
  );
  assert.deepEqual(await db.get("paymentIntegrations", store.id), config);
});

test("the reconciliation worker fulfills Square payments without a browser and closes stale links before releasing vouchers", async (t) => {
  const { db, d, square, store, post, connect, customerLogin, orderBody, pay } =
    await setup(t);
  await connect();
  const first = await (
    await post("/checkout", orderBody, customerLogin.token, "worker-paid")
  ).json();
  pay(first.checkoutId);
  await reconcilePayments(d, square);
  assert.equal(
    (await db.get<Checkout>("checkouts", first.checkoutId))!.status,
    "fulfilled",
  );
  const credit: Voucher = {
    id: "worker-credit",
    code: "sqv002",
    storeId: store.id,
    email: customerLogin.user.email,
    balance: 400,
    initialAmount: 400,
    expiresAt: Date.now() + 30 * 86400000,
  };
  await db.put("vouchers", credit);
  const second = await (
    await post(
      "/checkout",
      { ...orderBody, useVouchers: true },
      customerLogin.token,
      "worker-stale",
    )
  ).json();
  const pending = (await db.get<Checkout>("checkouts", second.checkoutId))!;
  await db.put("checkouts", {
    ...pending,
    createdAt: Date.now() - 25 * 3600000,
  });
  await reconcilePayments(d, square);
  assert.equal(
    (await db.get<Checkout>("checkouts", second.checkoutId))!.status,
    "cancelled",
  );
  assert.equal(
    (await db.get<Voucher>("vouchers", credit.id))!.reservedBy,
    undefined,
  );
  assert.equal((await db.get<Voucher>("vouchers", credit.id))!.balance, 400);
});
