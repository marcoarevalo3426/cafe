import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain, type Job } from "../server/domain";
import { createApp } from "../server/app";
import { processJobs } from "../server/integrations";
import { nextOrderReadyNotification } from "../src/order-notifications";
import type { Order, User } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const domain = new Domain(db, true);
  await domain.seed();
  const owner = await domain.testingLogin("owner");
  const customer = await domain.testingLogin("customer");
  await db.put("users", { ...customer.user, orderNotifications: true });
  const order: Order = {
    id: "ready-order",
    storeId: "demo-cafe",
    userId: customer.user.id,
    customer: "Alice",
    lines: [],
    total: 500,
    voucherAmount: 500,
    status: "incoming",
    createdAt: Date.now(),
    payment: "voucher",
  };
  await db.put("orders", order);
  return { db, domain, owner, customer, order };
}

test("owner completion produces one persisted ready alert and one push job, including concurrent retries", async (t) => {
  const { db, domain, owner, customer, order } = await setup(t);
  await Promise.all([
    domain.completeOrder(owner.user, order.id),
    domain.completeOrder(owner.user, order.id),
  ]);
  const saved = (await db.get<Order>("orders", order.id))!;
  assert.equal(saved.status, "done");
  assert.equal(saved.readyNotificationAt, saved.completedAt);
  assert.equal(saved.readyNotificationReadAt, undefined);
  const jobs = (await db.list<Job>("jobs")).filter(
    (j) => j.data?.kind === "order-ready",
  );
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].to, customer.user.id);
  assert.equal(jobs[0].message, "Your order is ready to collect.");
  await domain.completeOrder(owner.user, order.id);
  assert.deepEqual(await db.get("orders", order.id), saved);
});

test("completion reads current customer notification preferences and skips disabled accounts and guests", async (t) => {
  const { db, domain, owner, customer, order } = await setup(t);
  for (const [index, flags] of [
    { orderNotifications: false },
    { disabled: true },
  ].entries()) {
    const current = { ...order, id: `skip-${index}` };
    await db.put("orders", current);
    await db.put("users", {
      ...customer.user,
      orderNotifications: true,
      ...flags,
    });
    await domain.completeOrder(owner.user, current.id);
    assert.equal(
      (await db.get<Order>("orders", current.id))!.readyNotificationAt,
      undefined,
    );
  }
  const guest = await domain.startGuest("guest-ready@example.com");
  await db.put("orders", {
    ...order,
    id: "guest-order",
    userId: guest.user.id,
  });
  await domain.completeOrder(owner.user, "guest-order");
  assert.equal(
    (await db.get<Order>("orders", "guest-order"))!.readyNotificationAt,
    undefined,
  );
  assert.equal(
    (await db.list<Job>("jobs")).filter((j) => j.data?.kind === "order-ready")
      .length,
    0,
  );
});

test("completion is restricted to the cafe and customers can acknowledge only their own ready alert", async (t) => {
  const { db, domain, owner, customer, order } = await setup(t);
  const server = createApp(domain).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (path: string, token: string) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ id: order.id }),
    });
  assert.equal((await post("/orders/complete", customer.token)).status, 403);
  assert.equal((await post("/orders/complete", owner.token)).status, 200);
  const state = await (
    await fetch(base + "/bootstrap", {
      headers: { Authorization: `Bearer ${customer.token}` },
    })
  ).json();
  assert.equal(nextOrderReadyNotification(state)?.id, order.id);
  assert.equal((await post("/orders/ready/read", owner.token)).status, 404);
  assert.equal((await post("/orders/ready/read", "invalid")).status, 401);
  assert.equal((await post("/orders/ready/read", customer.token)).status, 200);
  const read = (await db.get<Order>("orders", order.id))!;
  assert(read.readyNotificationReadAt! >= read.readyNotificationAt!);
  assert.equal(
    nextOrderReadyNotification({ user: state.user, orders: [read] }),
    undefined,
  );
  assert.equal((await post("/orders/ready/read", customer.token)).status, 200);
  assert.deepEqual(await db.get("orders", order.id), read);
});

test("web ready alerts exclude opted-out, disabled, guest, unrelated, read and historical orders", () => {
  const user = { id: "customer", orderNotifications: true } as User;
  const order = {
    id: "one",
    userId: user.id,
    status: "done",
    readyNotificationAt: 200,
  } as Order;
  const next = (u: User | null, orders: Order[]) =>
    nextOrderReadyNotification({ user: u, orders });
  assert.equal(next(user, [order])?.id, "one");
  for (const u of [
    null,
    { ...user, orderNotifications: false },
    { ...user, disabled: true },
    { ...user, guest: true },
  ])
    assert.equal(next(u, [order]), undefined);
  for (const other of [
    { ...order, userId: "different" },
    { ...order, status: "incoming" as const },
    { ...order, readyNotificationAt: undefined },
    { ...order, readyNotificationReadAt: 300 },
  ])
    assert.equal(next(user, [other]), undefined);
  assert.equal(
    nextOrderReadyNotification({ user, orders: [order] }, new Set([order.id])),
    undefined,
  );
  assert.equal(
    next(user, [order, { ...order, id: "older", readyNotificationAt: 100 }])
      ?.id,
    "older",
  );
});

test("opting out before queued push delivery prevents sending the ready notification", async (t) => {
  const { db, domain, owner, customer, order } = await setup(t);
  await domain.completeOrder(owner.user, order.id);
  await db.put("users", { ...customer.user, orderNotifications: false });
  await db.put("devices", {
    id: "test-device",
    userId: customer.user.id,
    token: "ExponentPushToken[test]",
  });
  const original = globalThis.fetch;
  let sent = 0;
  globalThis.fetch = async () => {
    sent++;
    throw Error("No network allowed in this test");
  };
  try {
    await processJobs(domain);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(sent, 0);
  const jobs = (await db.list<Job>("jobs")).filter(
    (j) => j.data?.kind === "order-ready",
  );
  assert(jobs[0].sentAt);
});
