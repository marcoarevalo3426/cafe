import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain, type Checkout, type Job } from "../server/domain";
import { migrateOrderNumbers, nextOrderNumber } from "../server/order-numbers";
import type { Order, User, MenuItem } from "../src/types";

test("existing orders and checkout results gain unique 7-digit numbers while IDs, prices and payment references remain unchanged", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const existing = [
    {
      id: "old-order-a",
      createdAt: 1,
      total: 1500,
      voucherAmount: 500,
      userId: "customer-a",
      orderNumber: "1000000000",
    },
    { id: "old-order-b", createdAt: 2, total: 2000, orderNumber: "1000100" },
    { id: "old-order-c", createdAt: 3, total: 1000, orderNumber: "1000100" },
  ];
  await db.put("counters", { id: "order-number", value: 1000000020 });
  await db.put("migrations", {
    id: "ten-digit-order-numbers-v1",
    completedAt: 1,
  });
  for (const order of existing) await db.put("orders", order);
  await db.put("checkouts", {
    id: "order-checkout",
    type: "order",
    status: "fulfilled",
    createdAt: 1,
    amount: 1000,
    orderNumber: "1000000000",
    stripeId: "cs_preserved",
    result: existing[0],
  });
  await db.put("checkouts", {
    id: "voucher-checkout",
    type: "vouchers",
    status: "fulfilled",
    createdAt: 2,
    amount: 2000,
    result: { voucherCount: 2, assignedEmail: "gift@example.com" },
  });
  await db.put("checkouts", {
    id: "pending-checkout",
    type: "order",
    status: "pending",
    createdAt: 3,
    amount: 500,
    square: { id: "square-reference" },
  });
  await Promise.all([migrateOrderNumbers(db), migrateOrderNumbers(db)]);
  const orders = await db.list<any>("orders"),
    checkouts = await db.list<any>("checkouts");
  assert.ok(orders.every((order) => /^[1-9]\d{6}$/.test(order.orderNumber)));
  assert.ok(
    checkouts.every((checkout) => /^[1-9]\d{6}$/.test(checkout.orderNumber)),
  );
  assert.equal(new Set(orders.map((order) => order.orderNumber)).size, 3);
  for (const previous of existing) {
    const updated = orders.find((order) => order.id === previous.id)!;
    const { orderNumber, ...preserved } = updated;
    const { orderNumber: old, ...rest } = previous;
    assert.deepEqual(preserved, rest);
  }
  assert.equal(
    orders.find((order) => order.id === "old-order-b")!.orderNumber,
    "1000100",
  );
  const linked = checkouts.find(
    (checkout) => checkout.id === "order-checkout",
  )!;
  assert.equal(linked.stripeId, "cs_preserved");
  assert.equal(
    linked.orderNumber,
    orders.find((order) => order.id === "old-order-a")!.orderNumber,
  );
  assert.equal(linked.result.orderNumber, linked.orderNumber);
  assert.equal(
    new Set([
      ...orders.map((order) => order.orderNumber),
      ...checkouts
        .filter((checkout) => checkout.id !== "order-checkout")
        .map((checkout) => checkout.orderNumber),
    ]).size,
    5,
  );
  const before = {
    orders: await db.list("orders"),
    checkouts: await db.list("checkouts"),
    counter: await db.list("counters"),
  };
  await migrateOrderNumbers(db);
  assert.deepEqual(
    {
      orders: await db.list("orders"),
      checkouts: await db.list("checkouts"),
      counter: await db.list("counters"),
    },
    before,
  );
  const next = await nextOrderNumber(db);
  assert.ok(
    Number(next) >
      Math.max(
        ...orders.map((order) => Number(order.orderNumber)),
        ...checkouts.map((checkout) => Number(checkout.orderNumber)),
      ),
  );
});

test("new checkouts allocate unique order numbers concurrently and fulfilled orders, receipts and retries keep the same number", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const customer = (await db.get<User>("users", "demo-customer-user"))!,
    item = (await db.list<MenuItem>("menu"))[0];
  const body = {
    storeId: item.storeId,
    orderName: "Alex",
    lines: [
      {
        itemId: item.id,
        quantity: 1,
        selections: { [item.groups[0].id]: item.groups[0].variations[0].id },
      },
    ],
  };
  const checkouts = await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      d.orderDraft(customer, body, "number-" + index),
    ),
  );
  assert.equal(
    new Set(checkouts.map((checkout) => checkout.orderNumber)).size,
    12,
  );
  assert.ok(
    checkouts.every((checkout) => /^[1-9]\d{6}$/.test(checkout.orderNumber!)),
  );
  const checkout = checkouts[0],
    retry = await d.orderDraft(customer, body, "number-0");
  assert.equal(retry.orderNumber, checkout.orderNumber);
  const order = await d.fulfill(checkout.id, "card");
  assert.equal(order.orderNumber, checkout.orderNumber);
  assert.notEqual(order.id, checkout.id);
  assert.equal(
    (await db.get<Checkout>("checkouts", checkout.id))!.orderNumber,
    order.orderNumber,
  );
  const receipt = (await db.list<Job>("jobs")).find(
    (job) => job.type === "email",
  )!;
  assert.ok(receipt.message.includes("Receipt #" + order.orderNumber));
  assert.ok(!receipt.message.includes(order.id));
  assert.deepEqual(await d.fulfill(checkout.id, "card"), order);
});

test("failed backfills roll back all assigned numbers and counters without changing orders", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  await db.put("orders", { id: "a", total: 500 });
  await db.put("orders", { id: "b", total: 1000 });
  const before = await db.list("orders"),
    put = db.put.bind(db);
  db.put = (async (kind: string, value: any) => {
    if (kind === "orders" && value.id === "b")
      throw new Error("Simulated migration failure");
    return put(kind, value);
  }) as typeof db.put;
  try {
    await assert.rejects(
      migrateOrderNumbers(db),
      /Simulated migration failure/,
    );
  } finally {
    db.put = put;
  }
  assert.deepEqual(await db.list("orders"), before);
  assert.equal((await db.list("counters")).length, 0);
  assert.equal((await db.list("migrations")).length, 0);
});
