import { test } from "node:test";
import assert from "node:assert/strict";
import { Domain, type Checkout } from "../server/domain";
import { Database } from "./support/database";
import { createApp } from "../server/app";
import type { User, Store, Order } from "../src/types";
import {
  defaultReportDates,
  reportDateRange,
  lastReportDate,
  orderReportCSV,
} from "../src/order-reports";

test("report date ranges use inclusive Melbourne dates, enforce twelve months and handle daylight saving", () => {
  assert.deepEqual(defaultReportDates(Date.UTC(2026, 11, 14, 14)), {
    startDate: "2026-12-01",
    endDate: "2026-12-15",
  });
  for (const [start, end, days] of [
    ["2026-01-01", "2026-01-31", 31],
    ["2026-02-01", "2026-02-28", 28],
    ["2024-02-01", "2024-02-29", 29],
  ] as const) {
    const range = reportDateRange(start, end);
    assert.equal((range.endExclusive - range.start) / 86400000, days);
  }
  for (const [start, end] of [
    ["2026-01-01", "2026-12-31"],
    ["2026-12-15", "2027-12-14"],
    ["2024-02-29", "2025-02-28"],
  ])
    assert.equal(lastReportDate(start), end);
  const leapYear = reportDateRange("2024-01-01", "2024-12-31");
  assert.equal((leapYear.endExclusive - leapYear.start) / 86400000, 366);
  const summer = reportDateRange("2026-12-01", "2026-12-01");
  assert.equal(summer.start, Date.UTC(2026, 10, 30, 13));
  assert.equal(summer.endExclusive, Date.UTC(2026, 11, 1, 13));
  const winter = reportDateRange("2026-07-01", "2026-07-01");
  assert.equal(winter.start, Date.UTC(2026, 5, 30, 14));
  const fall = reportDateRange("2026-04-05", "2026-04-05");
  assert.equal((fall.endExclusive - fall.start) / 3600000, 25);
  const spring = reportDateRange("2026-10-04", "2026-10-04");
  assert.equal((spring.endExclusive - spring.start) / 3600000, 23);
  for (const [start, end] of [
    ["2026-12-01", "2027-12-01"],
    ["2026-12-15", "2027-12-15"],
    ["2026-12-15", "2026-12-14"],
    ["2026-02-29", "2026-03-01"],
    ["bad", "2026-12-15"],
    ["2026-12-01", "2026-12-32"],
  ])
    assert.throws(() => reportDateRange(start, end));
});
async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = (await db.get<User>("users", "demo-owner"))!,
    customer = (await db.get<User>("users", "demo-customer-user"))!,
    store = (await db.get<Store>("stores", "demo-cafe"))!;
  for (const order of await db.list<Order>("orders"))
    await db.delete("orders", order.id);
  const range = reportDateRange("2026-12-01", "2026-12-31");
  const base: Order = {
    id: "first-order",
    storeId: store.id,
    userId: customer.id,
    customer: '=HYPERLINK("bad")',
    customerEmail: "snapshot@example.com",
    lines: [
      {
        itemId: "deleted-coffee",
        category: "Coffee",
        name: "Coffee, large",
        description: "Oat milk",
        note: 'Extra "hot"\nPlease',
        quantity: 2,
        unitAmount: 500,
        selections: {},
      },
    ],
    total: 500,
    voucherAmount: 200,
    coffeeRewardAmount: 500,
    status: "incoming",
    createdAt: range.start,
    payment: "Square · card",
  };
  await db.put("orders", base);
  await db.put("orders", {
    ...base,
    id: "last-order",
    createdAt: range.endExclusive - 1,
    total: 1000,
    voucherAmount: 0,
    coffeeRewardAmount: 0,
    status: "done",
  });
  for (const [id, time] of [
    ["before", range.start - 1],
    ["after", range.endExclusive],
  ] as const)
    await db.put("orders", { ...base, id, createdAt: time });
  await db.put("orders", {
    ...base,
    id: "other-cafe-order",
    storeId: "other-cafe",
  });
  const checkout: Checkout = {
    id: "voucher-purchase",
    storeId: store.id,
    userId: owner.id,
    type: "vouchers",
    status: "fulfilled",
    amount: 2000,
    currency: "aud",
    createdAt: range.start + 1,
    key: "report-vouchers",
    payload: {
      quantity: 2,
      amount: 1000,
      assignedEmail: "gift@example.com",
      expiresAt: Date.UTC(2027, 11, 1),
    },
    payment: "cash in store",
  };
  await db.put("checkouts", checkout);
  for (const status of ["pending", "cancelled"] as const)
    await db.put("checkouts", { ...checkout, id: "voucher-" + status, status });
  await db.put("checkouts", {
    ...checkout,
    id: "other-vouchers",
    storeId: "other-cafe",
  });
  await db.put("checkouts", {
    ...checkout,
    id: "outside-vouchers",
    createdAt: range.endExclusive,
  });
  await db.put("checkouts", {
    ...checkout,
    id: "order-checkout",
    type: "order",
    result: base,
  });
  return { db, d, owner, customer, store, range };
}

test("owner reports include only their cafe orders and fulfilled voucher purchases within inclusive dates, with one row per order and preserved historical fields", async (t) => {
  const { db, d, owner } = await fixture(t);
  const report = await d.ownerOrderReport(owner, {
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    storeId: "other-cafe",
  });
  assert.deepEqual(
    report.rows.map((row) => row.reference),
    ["last-order", "voucher-purchase", "first-order"],
  );
  assert.deepEqual(report.totals, {
    orders: 3,
    quantity: 6,
    subtotal: 4000,
    rewards: 500,
    voucherPayment: 200,
    otherPayment: 3300,
    total: 3500,
  });
  const first = report.rows.find((row) => row.reference === "first-order")!;
  assert.equal(first.email, "snapshot@example.com");
  assert.equal(first.items[0].category, "Coffee");
  assert.equal(first.items[0].unitAmount, 500);
  const voucher = report.rows.find(
    (row) => row.reference === "voucher-purchase",
  )!;
  assert.equal(voucher.type, "Voucher purchase");
  assert.equal(voucher.email, "gift@example.com");
  assert.equal(voucher.payment, "cash in store");
  const csv = orderReportCSV(report);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.match(csv, /"'\=HYPERLINK\(""bad""\)"/);
  assert.match(csv, /Coffee, large/);
  assert.match(csv, /Extra ""hot""/);
  assert.ok(
    !csv.includes("other-cafe-order") && !csv.includes("voucher-pending"),
  );
  assert.equal(
    report.rows.filter((row) => row.type === "Cafe order").length,
    2,
    "the order checkout is not counted twice",
  );
  assert.deepEqual(
    (
      await d.ownerOrderReport(owner, {
        startDate: "2026-11-01",
        endDate: "2026-11-01",
      })
    ).rows,
    [],
  );
  await db.put("stores", {
    ...(await db.get<Store>("stores", owner.storeId!))!,
    ownerId: "new-owner",
  });
  await assert.rejects(
    d.ownerOrderReport(owner, {
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    }),
    /Cafe not found/,
  );
});

test("HTTP reports reject guests, customers, invalid ranges and another cafe owner cannot read this cafe report", async (t) => {
  const { db, d, owner, customer, store } = await fixture(t);
  const second = await db.put("users", {
    ...owner,
    id: "other-owner",
    email: "other-owner@example.com",
    storeId: "second-cafe",
  });
  await db.put("stores", { ...store, id: second.storeId!, ownerId: second.id });
  const ownerLogin = await d.testingLogin("owner"),
    customerLogin = await d.testingLogin("customer"),
    otherLogin = (await d.localExistingSignIn(second.email))!;
  const admin = await d.localTestingSignIn("marco.arevalo3426@gmail.com");
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  for (const kind of ["orders", "order-trends"]) {
    const base = `http://127.0.0.1:${(server.address() as any).port}/api/reports/${kind}`;
    const post = (
      token: string,
      body: any = { startDate: "2026-12-01", endDate: "2026-12-31" },
    ) =>
      fetch(base, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
    assert.equal((await post("invalid")).status, 401);
    assert.equal((await post(customerLogin.token)).status, 403);
    assert.equal((await post(admin.token)).status, 403);
    for (const body of [
      { startDate: "2026-12-01", endDate: "2027-12-01" },
      { startDate: "2026-12-10", endDate: "2026-12-01" },
      { startDate: "bad", endDate: "2026-12-01" },
    ])
      assert.equal((await post(ownerLogin.token, body)).status, 400);
    const other = await post(otherLogin.token, {
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      storeId: owner.storeId,
    });
    assert.equal(other.status, 200);
    const otherReport = await other.json();
    assert.equal(
      kind === "orders" ? otherReport.rows.length : otherReport.totalOrders,
      0,
    );
    const result = await post(ownerLogin.token);
    assert.equal(result.status, 200);
    const report = await result.json();
    assert.equal(
      kind === "orders" ? report.rows.length : report.totalOrders,
      3,
    );
  }
});

test("order trends count each cafe order and fulfilled voucher purchase once and reject stale ownership", async (t) => {
  const { db, d, owner, range } = await fixture(t);
  const report = await d.ownerOrderTrends(owner, {
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    storeId: "other-cafe",
  });
  assert.equal(report.storeId, owner.storeId);
  assert.equal(report.totalOrders, 3);
  assert.equal(report.totalDays, 31);
  assert.equal(report.averagePerDay, 3 / 31);
  assert.equal(report.averagePerMonth, 3);
  assert.deepEqual(report.monthly, [{ period: "2026-12", orders: 3 }]);
  assert.equal(report.daily[0].orders, 2);
  assert.equal(report.daily[30].orders, 1);
  assert.ok(report.daily.slice(1, 30).every((point) => point.orders === 0));
  assert.equal(
    "rows" in report,
    false,
    "aggregation does not expose customer rows",
  );
  const longReport = await d.ownerOrderReport(owner, {
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  assert.equal(
    longReport.rows.length,
    4,
    "twelve-month detailed reports retain all matching orders",
  );
  await db.put("stores", {
    ...(await db.get<Store>("stores", owner.storeId!))!,
    ownerId: "new-owner",
  });
  await assert.rejects(
    d.ownerOrderTrends(owner, {
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    }),
    /Cafe not found/,
  );
});
