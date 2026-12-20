import { test } from "node:test";
import assert from "node:assert/strict";
import { Domain, type Checkout } from "../server/domain";
import { Database } from "./support/database";
import { createApp } from "../server/app";
import { activityDates } from "../src/customer-activity";
import { reportDateRange } from "../src/order-reports";
import {
  buildCustomerActivity,
  type CustomerActivityEvent,
} from "../server/customer-activity";
import type { User, Store, Order } from "../src/types";

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = (await db.get<User>("users", "demo-owner"))!,
    customer = (await db.get<User>("users", "demo-customer-user"))!,
    store = (await db.get<Store>("stores", "demo-cafe"))!;
  const order = (await db.list<Order>("orders"))[0];
  for (const row of await db.list<Order>("orders"))
    await db.delete("orders", row.id);
  return { db, d, owner, customer, store, order };
}
test("activity filters use inclusive Melbourne calendar months and year to date", () => {
  const now = Date.UTC(2026, 0, 31, 14);
  assert.deepEqual(activityDates("month", now), {
    startDate: "2026-02-01",
    endDate: "2026-02-01",
  });
  assert.deepEqual(activityDates("3months", now), {
    startDate: "2025-12-01",
    endDate: "2026-02-01",
  });
  assert.deepEqual(activityDates("6months", now), {
    startDate: "2025-09-01",
    endDate: "2026-02-01",
  });
  assert.deepEqual(activityDates("ytd", now), {
    startDate: "2026-01-01",
    endDate: "2026-02-01",
  });
});
test("activity counts unique purchasers at this cafe, return visits, completed voucher purchases and scoped events", async (t) => {
  const { db, store, order } = await fixture(t);
  const dates = { startDate: "2026-05-01", endDate: "2026-05-31" },
    range = reportDateRange(dates.startDate, dates.endDate);
  const put = (id: string, email: string, time: number, storeId = store.id) =>
    db.put("orders", {
      ...order,
      id,
      userId: id,
      customerEmail: email,
      storeId,
      createdAt: time,
    });
  await put("old", "return@example.com", range.start - 1);
  await put("repeat", "RETURN@example.com", range.start);
  await put("new", "new@example.com", range.endExclusive - 1);
  await put("new-repeat", "new@example.com", range.start + 1);
  await put("outside", "future@example.com", range.endExclusive);
  await put("foreign", "other@example.com", range.start, "other-cafe");
  await db.put("users", { id: "gift-buyer", email: "gift@example.com" });
  const checkout: Checkout = {
    id: "voucher",
    userId: "gift-buyer",
    storeId: store.id,
    type: "vouchers",
    status: "fulfilled",
    createdAt: range.start,
    key: "gift",
    amount: 1000,
    currency: "aud",
    payload: {},
  };
  await db.put("checkouts", checkout);
  await db.put("checkouts", {
    ...checkout,
    id: "owner-generated",
    userId: "owner-internal",
    payload: { ownerPurchase: true },
  });
  await db.put("checkouts", {
    ...checkout,
    id: "pending",
    status: "pending",
    userId: "pending-buyer",
  });
  await db.put("checkouts", {
    ...checkout,
    id: "order-checkout",
    type: "order",
    userId: "new",
  });
  for (const event of [
    { id: "conversion", type: "guest-conversion", userId: "new" },
    { id: "same-conversion", type: "guest-conversion", userId: "new" },
    { id: "again-1", type: "order-again", userId: "new" },
    { id: "again-2", type: "order-again", userId: "new" },
  ] as const)
    await db.put<CustomerActivityEvent>("customerActivity", {
      ...event,
      storeId: store.id,
      createdAt: range.start,
    });
  await db.put<CustomerActivityEvent>("customerActivity", {
    id: "foreign-event",
    type: "guest-conversion",
    userId: "other",
    storeId: "other-cafe",
    createdAt: range.start,
  });
  await db.put<CustomerActivityEvent>("customerActivity", {
    id: "outside-event",
    type: "order-again",
    userId: "new",
    storeId: store.id,
    createdAt: range.endExclusive,
  });
  const report = await buildCustomerActivity(
    db,
    store,
    dates.startDate,
    dates.endDate,
  );
  assert.equal(report.newCustomers, 2);
  assert.equal(report.returningCustomers, 2);
  assert.equal(report.guestConversions, 1);
  assert.equal(report.orderAgainUses, 2);
  const empty = await buildCustomerActivity(
    db,
    store,
    "2025-01-01",
    "2025-01-01",
  );
  for (const metric of [
    "newCustomers",
    "returningCustomers",
    "guestConversions",
    "orderAgainUses",
  ] as const)
    assert.equal(empty[metric], 0);
});
test("guest registration records one conversion per associated checkout cafe atomically", async (t) => {
  const { db, d } = await fixture(t);
  const guest = await d.startGuest("converted@example.com");
  const checkout: Checkout = {
    id: "guest-checkout",
    userId: guest.user.id,
    storeId: "demo-cafe",
    type: "vouchers",
    status: "pending",
    createdAt: Date.now(),
    key: "guest",
    amount: 1000,
    currency: "aud",
    payload: { cashPending: true },
  };
  await db.put("checkouts", checkout);
  await db.put("checkouts", {
    ...checkout,
    id: "second-at-same-cafe",
    status: "fulfilled",
  });
  await db.put("checkouts", {
    ...checkout,
    id: "other-cafe",
    storeId: "second-cafe",
    status: "fulfilled",
  });
  await db.put("checkouts", {
    ...checkout,
    id: "cancelled",
    storeId: "cancelled-cafe",
    status: "cancelled",
  });
  const login = await d.registerGuest(guest.user, "Fixture1!");
  const events = await db.list<CustomerActivityEvent>("customerActivity");
  assert.equal(events.length, 2);
  assert.deepEqual(
    new Set(events.map((e) => e.storeId)),
    new Set(["demo-cafe", "second-cafe"]),
  );
  assert.ok(
    events.every(
      (e) => e.type === "guest-conversion" && e.userId === login.user.id,
    ),
  );
  await assert.rejects(d.registerGuest(guest.user, "Fixture1!"));
  assert.equal((await db.list("customerActivity")).length, 2);
});
test("activity endpoints require owner scope; Order again is customer-owned and retries are idempotent", async (t) => {
  const { db, d, owner, customer, store, order } = await fixture(t);
  await db.put("orders", {
    ...order,
    userId: customer.id,
    createdAt: Date.now(),
  });
  const ownerLogin = await d.testingLogin("owner"),
    customerLogin = await d.testingLogin("customer"),
    admin = await d.localTestingSignIn("marco.arevalo3426@gmail.com");
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (path: string, token: string, body: unknown) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  for (const [token, status] of [
    ["bad", 401],
    [customerLogin.token, 403],
    [admin.token, 403],
  ] as const)
    assert.equal(
      (await post("/reports/customer-activity", token, { period: "month" }))
        .status,
      status,
    );
  for (const period of ["month", "3months", "6months", "ytd"]) {
    const response = await post(
      "/reports/customer-activity",
      ownerLogin.token,
      { period, storeId: "foreign-cafe" },
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).storeId, store.id);
  }
  for (const body of [{}, { period: "all" }, null])
    assert.equal(
      (await post("/reports/customer-activity", ownerLogin.token, body)).status,
      400,
    );
  for (const token of [ownerLogin.token, admin.token])
    assert.equal(
      (
        await post("/orders/order-again", token, {
          orderId: order.id,
          key: "click",
        })
      ).status,
      403,
    );
  assert.equal(
    (
      await post("/orders/order-again", customerLogin.token, {
        orderId: "foreign",
        key: "click",
      })
    ).status,
    404,
  );
  for (let n = 0; n < 2; n++)
    assert.equal(
      (
        await post("/orders/order-again", customerLogin.token, {
          orderId: order.id,
          key: "click",
        })
      ).status,
      200,
    );
  assert.equal((await db.list("customerActivity")).length, 1);
  assert.equal(
    (
      await post("/orders/order-again", customerLogin.token, {
        orderId: order.id,
        key: "next-click",
      })
    ).status,
    200,
  );
  assert.equal(
    (await d.ownerCustomerActivity(owner, { period: "month" })).orderAgainUses,
    2,
  );
  await db.put("stores", { ...store, ownerId: "transferred" });
  await assert.rejects(
    d.ownerCustomerActivity(owner, { period: "month" }),
    /Cafe not found/,
  );
});
