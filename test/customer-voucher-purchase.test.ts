import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain, type Checkout, type Job } from "../server/domain";
import { createApp } from "../server/app";
import type { User, Voucher, Store } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const customerLogin = await d.testingLogin("customer");
  const ownerLogin = await d.testingLogin("owner");
  const adminLogin = await d.localTestingSignIn("marevalo@nepgroup.com");
  const admin = await d.chooseAccount(
    adminLogin.user,
    "admin",
    adminLogin.token,
  );
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (
    path: string,
    body: unknown,
    token = customerLogin.token,
    key = "customer-purchase",
  ) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "Idempotency-Key": key,
      },
      body: JSON.stringify(body),
    });
  const form = {
    type: "vouchers",
    storeId: "demo-cafe",
    quantity: 2,
    amount: 1000,
    month: 12,
    year: new Date().getUTCFullYear() + 1,
    payment: "cash",
    cashAcknowledged: true,
  };
  return {
    db,
    d,
    customer,
    owner,
    admin,
    customerLogin,
    ownerLogin,
    adminLogin,
    post,
    form,
  };
}

test("customer cash purchases stay pending, appear in the cafe owner's orders data, and issue vouchers only after confirmation", async (t) => {
  const { db, d, customer, owner, admin, post, form, ownerLogin } =
    await setup(t);
  const count = (await db.list("vouchers")).length;
  for (const extra of [
    { cashAcknowledged: false },
    { cashAcknowledged: undefined, cashReceived: true },
  ])
    assert.equal((await post("/checkout", { ...form, ...extra })).status, 403);
  assert.equal((await db.list("checkouts")).length, 0);
  const response = await post("/checkout", form);
  assert.equal(response.status, 200);
  const pending = await response.json();
  assert.equal(pending.pendingCash, true);
  assert.equal((await db.list("vouchers")).length, count);
  assert.equal((await db.list("jobs")).length, 0);
  const checkout = (await db.get<Checkout>("checkouts", pending.checkoutId))!;
  assert.equal(checkout.status, "pending");
  for (const actor of [customer, owner, admin]) {
    const requests = (await d.bootstrap(actor)).pendingVoucherPurchases!;
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0], {
      id: checkout.id,
      storeId: form.storeId,
      email: customer.email,
      quantity: form.quantity,
      amount: form.amount,
      total: 2000,
      currency: "AUD",
      expiresAt: checkout.payload.expiresAt,
      createdAt: checkout.createdAt,
    });
  }
  const again = await (await post("/checkout", form)).json();
  assert.equal(again.checkoutId, checkout.id);
  assert.equal((await db.list("checkouts")).length, 1);
  await assert.rejects(d.fulfill(checkout.id), /cafe must confirm/);
  await assert.rejects(
    d.fulfill(checkout.id, "cash in store"),
    /cafe must confirm/,
  );
  assert.equal(
    (
      await post("/vouchers/confirm-cash", {
        id: checkout.id,
        cashReceived: true,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await post(
        "/vouchers/confirm-cash",
        { id: checkout.id },
        ownerLogin.token,
      )
    ).status,
    400,
  );
  assert.equal(
    (await db.get<Checkout>("checkouts", checkout.id))!.status,
    "pending",
  );
  assert.equal(
    (await d.bootstrap(owner)).pendingVoucherPurchases!.some(
      (purchase) => purchase.id === checkout.id,
    ),
    true,
  );
  const paid = await post(
    "/vouchers/confirm-cash",
    { id: checkout.id, cashReceived: true },
    ownerLogin.token,
  );
  assert.equal(paid.status, 200);
  assert.equal((await paid.json()).result.voucherCount, 2);
  const issued = (await db.list<Voucher>("vouchers")).filter(
    (voucher) =>
      voucher.initialAmount === 1000 && voucher.email === customer.email,
  );
  assert.equal(issued.length, 2);
  assert.ok(issued.every((voucher) => voucher.balance === 1000));
  assert.equal((await d.bootstrap(owner)).pendingVoucherPurchases!.length, 0);
  const completed = (await db.get<Checkout>("checkouts", checkout.id))!;
  assert.equal(completed.payload.cashConfirmedBy, owner.id);
  assert.ok(completed.payload.cashConfirmedAt);
  const repeat = await post(
    "/vouchers/confirm-cash",
    { id: checkout.id, cashReceived: true },
    ownerLogin.token,
  );
  assert.equal(repeat.status, 200);
  assert.equal((await db.list("vouchers")).length, count + 2);
  assert.equal((await db.list<Job>("jobs")).length, 1);
});

test("cash confirmation is scoped to the cafe owner or Admin and pending requests are not exposed to other accounts", async (t) => {
  const { db, d, owner, customer, admin, form, post } = await setup(t);
  const pending = await (await post("/checkout", form)).json();
  const otherOwner = await db.put<User>("users", {
    ...owner,
    id: "other-owner",
    email: "other-owner@example.com",
    storeId: "another-cafe",
  });
  const store = (await db.get<Store>("stores", "demo-cafe"))!;
  await db.put("stores", {
    ...store,
    id: "another-cafe",
    ownerId: otherOwner.id,
  });
  const otherCustomer = await db.put<User>("users", {
    ...customer,
    id: "other-customer",
    email: "other-customer@example.com",
  });
  assert.equal(
    (await d.bootstrap(otherOwner)).pendingVoucherPurchases!.length,
    0,
  );
  assert.equal(
    (await d.bootstrap(otherCustomer)).pendingVoucherPurchases!.length,
    0,
  );
  await assert.rejects(
    d.confirmVoucherCashPayment(otherOwner, pending.checkoutId),
    /Cafe not found/,
  );
  const result = await d.confirmVoucherCashPayment(admin, pending.checkoutId);
  assert.equal(result.assignedEmail, customer.email);
});

test("voucher orders remain pending when processing fails and disappear only after confirmation finishes successfully", async (t) => {
  const { db, d, owner, post, form } = await setup(t);
  const pending = await (await post("/checkout", form)).json();
  const before = (await db.list("vouchers")).length;
  const originalPut = db.put.bind(db);
  db.put = (async (kind: string, value: any) => {
    if (kind === "vouchers")
      throw new Error("Simulated voucher processing failure");
    return originalPut(kind, value);
  }) as typeof db.put;
  try {
    await assert.rejects(
      d.confirmVoucherCashPayment(owner, pending.checkoutId),
      /Simulated voucher processing failure/,
    );
  } finally {
    db.put = originalPut;
  }
  const checkout = (await db.get<Checkout>("checkouts", pending.checkoutId))!;
  assert.equal(checkout.status, "pending");
  assert.equal(checkout.payload.cashConfirmedBy, undefined);
  assert.equal((await db.list("vouchers")).length, before);
  assert.equal((await db.list("jobs")).length, 0);
  assert.equal(
    (await d.bootstrap(owner)).pendingVoucherPurchases!.some(
      (purchase) => purchase.id === checkout.id,
    ),
    true,
  );
  await d.confirmVoucherCashPayment(owner, checkout.id);
  assert.equal(
    (await db.get<Checkout>("checkouts", checkout.id))!.status,
    "fulfilled",
  );
  assert.equal((await db.list("vouchers")).length, before + form.quantity);
  assert.equal(
    (await d.bootstrap(owner)).pendingVoucherPurchases!.some(
      (purchase) => purchase.id === checkout.id,
    ),
    false,
  );
});

test("restricted customers can request cash or pay fully with a voucher, and cannot bypass the card restriction", async (t) => {
  const { db, d, customer, form, post } = await setup(t);
  await db.put("users", { ...customer, cardPaymentsDisabled: true });
  const cash = await post("/checkout", form);
  assert.equal(cash.status, 200);
  assert.equal((await cash.json()).pendingCash, true);
  const blocked = await post(
    "/checkout",
    {
      ...form,
      payment: "card",
      cashPending: true,
      cashConfirmedBy: "demo-owner",
    },
    undefined,
    "blocked-card",
  );
  assert.equal(blocked.status, 403);
  const source = (await db.list<Voucher>("vouchers")).find(
    (voucher) => voucher.email === customer.email,
  )!;
  await db.put("vouchers", { ...source, balance: 2500 });
  const funded = await post(
    "/checkout",
    { ...form, payment: "voucher", voucherCode: source.code },
    undefined,
    "voucher-funded",
  );
  assert.equal(funded.status, 200);
  assert.equal((await funded.json()).result.voucherCount, 2);
  assert.equal((await db.get<Voucher>("vouchers", source.id))!.balance, 500);
  assert.equal(
    (await d.bootstrap(customer)).pendingVoucherPurchases!.length,
    1,
  );
});

test("pending cash requests survive the card checkout timeout and cancelled or expired requests cannot be confirmed", async (t) => {
  const { db, d, owner, form, post } = await setup(t);
  const pending = await (await post("/checkout", form)).json();
  const checkout = (await db.get<Checkout>("checkouts", pending.checkoutId))!;
  await db.put("checkouts", {
    ...checkout,
    createdAt: Date.now() - 2 * 86400000,
  });
  await d.cleanup();
  assert.equal(
    (await db.get<Checkout>("checkouts", checkout.id))!.status,
    "pending",
  );
  assert.equal(
    (await post("/checkout/cancel", { id: checkout.id })).status,
    200,
  );
  await assert.rejects(
    d.confirmVoucherCashPayment(owner, checkout.id),
    /cancelled or expired/,
  );
  const expired = {
    ...checkout,
    id: "expired-cash",
    key: "expired-cash",
    payload: { ...checkout.payload, expiresAt: Date.now() - 1 },
  };
  await db.put("checkouts", expired);
  await assert.rejects(
    d.confirmVoucherCashPayment(owner, expired.id),
    /cancelled or expired/,
  );
  await d.cleanup();
  assert.equal(
    (await db.get<Checkout>("checkouts", expired.id))!.status,
    "cancelled",
  );
});
