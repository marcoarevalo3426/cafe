import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain, type Checkout } from "../server/domain";
import { createApp } from "../server/app";
import { cardPaymentsAllowed } from "../src/payment-policy";
import type { MenuItem, User, Voucher } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const adminSession = await d.localTestingSignIn("marevalo@nepgroup.com");
  await d.chooseAccount(adminSession.user, "admin", adminSession.token);
  const customerSession = await d.testingLogin("customer");
  const ownerSession = await d.testingLogin("owner");
  const item = (await db.list<MenuItem>("menu"))[0];
  for (const voucher of await db.list<Voucher>("vouchers"))
    await db.delete("vouchers", voucher.id);
  const credit = await db.put<Voucher>("vouchers", {
    id: "policy-credit",
    code: "credit",
    storeId: item.storeId,
    email: customer.email,
    balance: 2000,
    initialAmount: 2000,
    expiresAt: Date.now() + 86400000,
  });
  const body = {
    type: "order",
    orderName: "Alice Smith",
    storeId: item.storeId,
    useVouchers: true,
    lines: [
      {
        itemId: item.id,
        quantity: 1,
        note: "",
        selections: Object.fromEntries(
          item.groups.map((g) => [g.id, g.variations[0].id]),
        ),
      },
    ],
  };
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      ),
  );
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (
    path: string,
    body: unknown,
    token: string,
    key = "policy-order",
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
  const save = (disabled: unknown, token = adminSession.token, extra = {}) =>
    post(
      "/admin",
      {
        action: "user",
        email: customer.email,
        role: "customer",
        cardPaymentsDisabled: disabled,
        ...extra,
      },
      token,
    );
  return {
    db,
    d,
    customer,
    owner,
    body,
    credit,
    save,
    post,
    base,
    customerSession,
    ownerSession,
    adminSession,
  };
}

test("existing customers allow card payments by default and the restriction applies only to customers", () => {
  assert.equal(cardPaymentsAllowed({ role: "customer" }), true);
  assert.equal(
    cardPaymentsAllowed({ role: "customer", cardPaymentsDisabled: false }),
    true,
  );
  assert.equal(
    cardPaymentsAllowed({ role: "customer", cardPaymentsDisabled: true }),
    false,
  );
  for (const role of ["owner", "admin"] as const)
    assert.equal(
      cardPaymentsAllowed({ role, cardPaymentsDisabled: true }),
      true,
    );
});

test("only Admin can edit a customer's payment restriction, settings persist, and malformed values are rejected", async (t) => {
  const {
    db,
    d,
    save,
    customer,
    owner,
    base,
    post,
    customerSession,
    ownerSession,
    adminSession,
  } = await setup(t);
  for (const token of [customerSession.token, ownerSession.token])
    assert.equal((await save(true, token)).status, 403);
  assert.equal((await save("true")).status, 400);
  assert.equal((await save(true)).status, 200);
  assert.equal(
    (await db.get<User>("users", customer.id))!.cardPaymentsDisabled,
    true,
  );
  const boot = await (
    await fetch(base + "/bootstrap", {
      headers: { Authorization: `Bearer ${customerSession.token}` },
    })
  ).json();
  assert.equal(boot.user.cardPaymentsDisabled, true);
  assert.equal(
    (
      await post(
        "/profile",
        { name: "Alice", phone: "", cardPaymentsDisabled: false },
        customerSession.token,
      )
    ).status,
    200,
  );
  assert.equal(
    (await db.get<User>("users", customer.id))!.cardPaymentsDisabled,
    true,
  );
  // Saving other account fields must not silently re-enable payment.
  assert.equal(
    (
      await post(
        "/admin",
        { action: "user", email: customer.email, name: "Alice" },
        adminSession.token,
      )
    ).status,
    200,
  );
  assert.equal(
    (await db.get<User>("users", customer.id))!.cardPaymentsDisabled,
    true,
  );
  assert.equal(
    (
      await save(true, adminSession.token, {
        email: owner.email,
        role: "owner",
      })
    ).status,
    400,
  );
  await assert.doesNotReject(d.requireCardPayments(owner));
  assert.equal((await save(false)).status, 200);
  assert.equal(
    (await db.get<User>("users", customer.id))!.cardPaymentsDisabled,
    false,
  );
});

test("restricted customers cannot use card checkout or partial vouchers, but full voucher orders still submit", async (t) => {
  const { db, d, customer, body, credit, save, post, customerSession } =
    await setup(t);
  assert.equal((await save(true)).status, 200);
  const before = (await db.list("checkouts")).length;
  const noCredit = await post(
    "/checkout",
    { ...body, useVouchers: false, cardPaymentsDisabled: false },
    customerSession.token,
  );
  assert.equal(noCredit.status, 403);
  assert.match((await noCredit.json()).error, /disabled for your account/);
  assert.equal(
    (await post("/cards/setup", {}, customerSession.token)).status,
    403,
  );
  await db.put("vouchers", { ...credit, balance: 100 });
  await assert.rejects(
    d.orderDraft(customer, body, "partial"),
    /disabled for your account/,
  );
  assert.equal((await db.list("checkouts")).length, before);
  assert.equal(
    (await db.get<Voucher>("vouchers", credit.id))!.reservedBy,
    undefined,
  );
  await db.put("vouchers", credit);
  const paid = await post(
    "/checkout",
    body,
    customerSession.token,
    "full-voucher",
  );
  assert.equal(paid.status, 200);
  assert.ok((await paid.json()).result.id);
  assert.equal(
    (await db.list<Checkout>("checkouts")).at(-1)!.status,
    "fulfilled",
  );
  assert.equal((await save(false)).status, 200);
  const reenabled = await d.orderDraft(
    customer,
    { ...body, useVouchers: false },
    "reenabled",
  );
  assert.ok(reenabled.amount > 0);
});

test("disabling payments blocks retry of an existing unpaid checkout and releases reserved vouchers", async (t) => {
  const { db, d, customer, credit, body, save, post, customerSession } =
    await setup(t);
  await db.put("vouchers", { ...credit, balance: 100 });
  const draft = await d.orderDraft(customer, body, "pending-card");
  assert.ok(draft.amount > 0);
  assert.equal(
    (await db.get<Voucher>("vouchers", credit.id))!.reservedBy,
    draft.id,
  );
  assert.equal((await save(true)).status, 200);
  const retry = await post(
    "/checkout",
    body,
    customerSession.token,
    "pending-card",
  );
  assert.equal(retry.status, 403);
  assert.equal(
    (await db.get<Checkout>("checkouts", draft.id))!.status,
    "cancelled",
  );
  assert.equal(
    (await db.get<Voucher>("vouchers", credit.id))!.reservedBy,
    undefined,
  );
  assert.equal((await db.get<Voucher>("vouchers", credit.id))!.balance, 100);
});
