import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Database } from "./support/database";
import { Domain, type Checkout, type Job } from "../server/domain";
import { SquarePayments } from "../server/square";
import { SquareOrders } from "../server/square-orders";
import { createApp } from "../server/app";
import {
  SQUARE_ORDER_LOCATION as location,
  SQUARE_WEBHOOK_URL,
  type SquareOrderJob,
} from "../server/square-order-outbox";
import { nextOrderStatusNotification } from "../src/order-notifications";
import type { Order, Store } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = await d.testingLogin("owner"),
    customer = await d.testingLogin("customer");
  const store = (await db.get<Store>("stores", "demo-cafe"))!;
  await db.put("menu", {
    id: "order-latte",
    storeId: store.id,
    category: "Coffee",
    subcategory: "Latte",
    groups: [
      {
        id: "size",
        name: "Size",
        variations: [{ id: "regular", name: "Regular", amount: 450 }],
      },
    ],
  });
  const calls: { path: string; method: string; body: any }[] = [];
  const orders = new Map<string, any>(),
    keys = new Map<string, string>(),
    payments = new Map<string, any>();
  const faults = { createTimeout: false, updateTimeout: false };
  let captures = 0;
  const transport: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname.replace(/^\/v2/, "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, method, body });
    if (path.startsWith("/locations/"))
      return Response.json({
        location: {
          id: location,
          name: "Test cafe",
          status: "ACTIVE",
          currency: "AUD",
          country: "AU",
          capabilities: ["CREDIT_CARD_PROCESSING"],
        },
      });
    if (path === "/orders" && method === "POST") {
      if (!keys.has(body.idempotency_key)) {
        const id = `square-order-${keys.size + 1}`;
        keys.set(body.idempotency_key, id);
        const amount =
          body.order.line_items.reduce(
            (n: number, l: any) =>
              n + Number(l.quantity) * l.base_price_money.amount,
            0,
          ) -
          (body.order.discounts ?? []).reduce(
            (n: number, x: any) => n + x.amount_money.amount,
            0,
          );
        orders.set(id, {
          ...structuredClone(body.order),
          id,
          version: 1,
          state: "OPEN",
          total_money: { amount, currency: "AUD" },
        });
      }
      if (faults.createTimeout) {
        faults.createTimeout = false;
        throw Error("Timeout after Square created order");
      }
      return Response.json({
        order: orders.get(keys.get(body.idempotency_key)!),
      });
    }
    if (path.startsWith("/orders/")) {
      const order = orders.get(path.split("/")[2]);
      assert(order);
      if (path.endsWith("/pay")) {
        assert.equal(order.total_money.amount, 0);
        order.paid = true;
        order.version++;
      } else if (method === "PUT") {
        if (order.version !== body.order.version)
          return Response.json({ errors: [] }, { status: 409 });
        order.fulfillments[0].state = body.order.fulfillments[0].state;
        order.version++;
        if (faults.updateTimeout) {
          faults.updateTimeout = false;
          throw Error("Timeout after Square updated order");
        }
      }
      return Response.json({ order });
    }
    if (path === "/payments") {
      assert(orders.has(body.order_id));
      assert.equal(
        orders.get(body.order_id).total_money.amount,
        body.amount_money.amount,
      );
      if (!payments.has(body.idempotency_key))
        payments.set(body.idempotency_key, {
          id: `p-${body.idempotency_key}`,
          reference_id: body.reference_id,
          order_id: body.order_id,
          location_id: location,
          status: "APPROVED",
          amount_money: body.amount_money,
        });
      return Response.json({ payment: payments.get(body.idempotency_key) });
    }
    if (path.startsWith("/payments/")) {
      const payment = [...payments.values()].find(
        (p) => p.id === path.split("/")[2],
      );
      assert(payment);
      if (path.endsWith("/complete")) {
        if (payment.status !== "COMPLETED") captures++;
        payment.status = "COMPLETED";
        orders.get(payment.order_id).paid = true;
        orders.get(payment.order_id).version++;
      }
      return Response.json({ payment });
    }
    throw Error(`Unexpected Square request ${method} ${path}`);
  };
  const square = new SquarePayments(d, transport, () => "3".repeat(64));
  await square.configure(owner.user, store.id, {
    environment: "sandbox",
    locationId: location,
    applicationId: "test-app",
    accessToken: "mock-private-token",
  });
  await db.put("stores", {
    ...(await db.get<Store>("stores", store.id))!,
    onlinePaymentsEnabled: true,
  });
  const sync = new SquareOrders(d, square, () => "test-signature-key");
  let sequence = 0;
  const draft = (user = customer.user, extra: any = {}) =>
    d.orderDraft(
      user,
      {
        storeId: store.id,
        orderName: "Alice",
        customerPhone: "+61412345678",
        lines: [
          {
            itemId: "order-latte",
            selections: { size: "regular" },
            quantity: 2,
            note: "Extra hot",
          },
        ],
        ...extra,
      },
      `order-${sequence++}`,
    );
  const place = async () => {
    const c = await draft();
    const squareId = await sync.ensureCheckout(c);
    orders.get(squareId!).paid = true;
    const order = (await d.fulfill(c.id, "Square · card")) as Order;
    return { c, order, squareId: squareId! };
  };
  const event = (squareId: string, eventId = "evt-one", state = "COMPLETED") =>
    Buffer.from(
      JSON.stringify({
        event_id: eventId,
        type: "order.fulfillment.updated",
        data: {
          object: {
            order_fulfillment_updated: {
              order_id: squareId,
              location_id: location,
              version: 1,
              fulfillment_update: [{ new_state: state }],
            },
          },
        },
      }),
    );
  const signature = (body: Buffer) =>
    createHmac("sha256", "test-signature-key")
      .update(SQUARE_WEBHOOK_URL)
      .update(body)
      .digest("base64");
  return {
    db,
    d,
    owner,
    customer,
    store,
    calls,
    orders,
    keys,
    payments,
    faults,
    square,
    sync,
    draft,
    place,
    event,
    signature,
    captures: () => captures,
  };
}

test("orders use persisted UUIDs, seven-digit references, item quantities/prices and ASAP pickup snapshots", async (t) => {
  const f = await setup(t);
  const c = await f.draft();
  f.faults.createTimeout = true;
  await assert.rejects(() => f.sync.ensureCheckout(c));
  await Promise.all([f.sync.ensureCheckout(c), f.sync.ensureCheckout(c)]);
  assert.equal(f.keys.size, 1);
  const bodies = f.calls.filter((c) => c.path === "/orders").map((c) => c.body);
  assert(bodies.length >= 2);
  assert.deepEqual(bodies[0], bodies[1]);
  assert.match(bodies[0].idempotency_key, /^[a-f0-9-]{36}$/);
  assert(bodies[0].idempotency_key.length <= 45);
  assert.equal(bodies[0].order.reference_id, c.orderNumber);
  assert.match(c.orderNumber!, /^\d{7}$/);
  assert.equal(bodies[0].order.location_id, location);
  assert.deepEqual(bodies[0].order.line_items[0].base_price_money, {
    amount: 450,
    currency: "AUD",
  });
  assert.equal(bodies[0].order.line_items[0].quantity, "2");
  assert.equal(bodies[0].order.line_items[0].name, "Latte");
  assert.deepEqual(bodies[0].order.fulfillments[0].pickup_details, {
    recipient: { display_name: "Alice", phone_number: "+61412345678" },
    schedule_type: "ASAP",
    prep_time_duration: "PT0S",
    note: "Latte: Extra hot",
  });
});

test("card authorization is linked to the new Square order and captured once", async (t) => {
  const f = await setup(t);
  const guest = await f.d.startGuest("order-guest@example.com");
  const c = await f.draft(guest.user);
  const url = await f.square.openForm(
    guest.user,
    f.store.id,
    "http://localhost:8080",
    c,
    "card",
  );
  const result = await f.square.submitForm(url.split("/").at(-1)!, {
    sourceId: "cnon:test-source",
  });
  assert.equal(result.status, "fulfilled");
  assert.equal(f.captures(), 1);
  assert.equal(f.keys.size, 1);
  const payment = f.calls.find((c) => c.path === "/payments")!.body;
  assert.equal(payment.order_id, [...f.orders.keys()][0]);
  assert.equal(payment.amount_money.amount, 900);
  await f.sync.process();
  assert.equal(f.keys.size, 1);
  assert.equal(f.captures(), 1);
  assert.equal(
    (await f.db.list<Order>("orders")).filter((o) => o.userId === guest.user.id)
      .length,
    1,
  );
});

test("voucher/reward credits are discounts and a zero-balance order is settled without charging another payment", async (t) => {
  const f = await setup(t);
  const c = await f.draft();
  await f.db.put("checkouts", {
    ...c,
    amount: 0,
    payload: {
      ...c.payload,
      voucherAmount: 450,
      coffeeRewardAmount: 450,
      total: 450,
    },
  });
  await f.d.fulfill(c.id, "voucher");
  await f.sync.process();
  const body = f.calls.find((c) => c.path === "/orders")!.body;
  assert.equal(body.order.discounts.length, 2);
  assert.equal([...f.orders.values()][0].total_money.amount, 0);
  assert.equal(f.calls.filter((c) => c.path === "/payments").length, 0);
  assert.equal(f.calls.filter((c) => c.path.endsWith("/pay")).length, 1);
  await f.sync.process();
  assert.equal(f.calls.filter((c) => c.path.endsWith("/pay")).length, 1);
});

test("owner completion and cancellation update Square with versions; timeout retries do not repeat notifications", async (t) => {
  const f = await setup(t);
  const first = await f.place();
  await f.d.completeOrder(f.owner.user, first.order.id);
  f.faults.updateTimeout = true;
  await f.sync.process();
  assert.equal(f.orders.get(first.squareId).fulfillments[0].state, "COMPLETED");
  const job = (await f.db.get<SquareOrderJob>("squareOrders", first.c.id))!;
  await f.db.put("squareOrders", { ...job, nextAttempt: 0 });
  await f.sync.process();
  assert.equal(f.calls.filter((c) => c.method === "PUT").length, 1);
  const jobs = (await f.db.list<Job>("jobs")).filter(
    (j) => j.data?.orderId === first.order.id && j.data.kind === "order-ready",
  );
  assert.equal(jobs.length, 1);
  const second = await f.place();
  await f.d.cancelOrder(f.owner.user, second.order.id);
  await f.sync.process();
  assert.equal(f.orders.get(second.squareId).fulfillments[0].state, "CANCELED");
  assert.equal(
    (await f.db.get<Order>("orders", second.order.id))!.status,
    "cancelled",
  );
  await assert.rejects(
    () => f.d.cancelOrder(f.customer.user, first.order.id),
    /access/,
  );
});

test("webhooks authenticate raw bytes and URL, deduplicate event IDs, retrieve provider state and ignore stale notifications", async (t) => {
  const f = await setup(t);
  const placed = await f.place();
  const remote = f.orders.get(placed.squareId);
  remote.fulfillments[0].state = "COMPLETED";
  remote.version = 4;
  const body = f.event(placed.squareId);
  await assert.rejects(
    () => f.sync.acceptWebhook(body, "invalid"),
    /signature/,
  );
  await assert.rejects(
    () =>
      f.sync.acceptWebhook(
        Buffer.from(body.toString() + " "),
        f.signature(body),
      ),
    /signature/,
  );
  await Promise.all([
    f.sync.acceptWebhook(body, f.signature(body)),
    f.sync.acceptWebhook(body, f.signature(body)),
  ]);
  await f.sync.process();
  assert.equal(
    (await f.db.get<Order>("orders", placed.order.id))!.status,
    "done",
  );
  assert.equal((await f.db.list("squareWebhookEvents")).length, 1);
  const stale = f.event(placed.squareId, "evt-stale", "CANCELED");
  await f.sync.acceptWebhook(stale, f.signature(stale));
  await f.sync.process();
  assert.equal(
    (await f.db.get<Order>("orders", placed.order.id))!.status,
    "done",
  );
  assert.equal(
    (await f.db.list<Job>("jobs")).filter((j) => j.data?.kind === "order-ready")
      .length,
    1,
  );
});

test("POS terminal updates arriving before local fulfillment are retained when the order is linked", async (t) => {
  const f = await setup(t);
  const c = await f.draft();
  const id = (await f.sync.ensureCheckout(c))!;
  const remote = f.orders.get(id);
  remote.fulfillments[0].state = "COMPLETED";
  remote.version = 4;
  const body = f.event(id);
  await f.sync.acceptWebhook(body, f.signature(body));
  await f.sync.process();
  const created = (await f.d.fulfill(c.id, "Square · card")) as Order;
  assert.equal((await f.db.get<Order>("orders", created.id))!.status, "done");
  assert.equal(
    (await f.db.list<Job>("jobs")).filter((j) => j.data?.kind === "order-ready")
      .length,
    1,
  );
});

test("POS cancellations respect current notification preferences and never modify other cafe orders", async (t) => {
  const f = await setup(t);
  const placed = await f.place();
  await f.db.put("users", { ...f.customer.user, orderNotifications: false });
  const remote = f.orders.get(placed.squareId);
  remote.fulfillments[0].state = "CANCELED";
  remote.version = 3;
  const body = f.event(placed.squareId);
  await f.sync.acceptWebhook(body, f.signature(body));
  await f.sync.process();
  const order = (await f.db.get<Order>("orders", placed.order.id))!;
  assert.equal(order.status, "cancelled");
  assert.equal(order.cancelledNotificationAt, undefined);
  assert.equal(
    nextOrderStatusNotification({ user: f.customer.user, orders: [order] }),
    undefined,
  );
  const other = Buffer.from(
    body.toString().replace(location, "OTHER-LOCATION"),
  );
  await f.sync.acceptWebhook(other, f.signature(other));
  assert.equal((await f.db.list("squareWebhookEvents")).length, 1);
});

test("voucher purchases and cafes with another Square location are excluded; webhook HTTP endpoint uses raw bodies before session middleware", async (t) => {
  const f = await setup(t);
  const c = await f.draft();
  assert.equal(
    await f.sync.ensureCheckout({ ...c, type: "vouchers" }),
    undefined,
  );
  const integration = (await f.db.get<any>("paymentIntegrations", f.store.id))!;
  await f.db.put("paymentIntegrations", {
    ...integration,
    locationId: "OTHER",
  });
  assert.equal(await f.sync.ensureCheckout(c), undefined);
  assert.equal(f.keys.size, 0);
  const server = createApp(f.d, {
    squarePayments: f.square,
    orderSync: f.sync,
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const url = `http://127.0.0.1:${(server.address() as any).port}/hooks`;
  const body = f.event("unrelated-square-order");
  assert.equal(
    (
      await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-square-hmacsha256-signature": f.signature(body),
        },
        body,
      })
    ).status,
    202,
  );
  assert.equal(
    (
      await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      })
    ).status,
    403,
  );
});
