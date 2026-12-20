import { test } from "node:test";
import { passwordLoginFixture } from "./support/auth";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain, type Checkout } from "../server/domain";
import { createApp } from "../server/app";
import type { MenuItem, User, Voucher } from "../src/types";
import type { PasswordRecord } from "../server/passwords";

async function fixture(t: { after: (fn: () => any) => void }) {
  const db = new Database();
  const d = new Domain(db, true);
  await d.seed();
  t.after(() => db.close());
  const item = (await db.list<MenuItem>("menu"))[0];
  const selections = Object.fromEntries(
    item.groups.map((g) => [g.id, g.variations[0].id]),
  );
  const total = item.groups.reduce((s, g) => s + g.variations[0].amount, 0);
  await db.put<Voucher>("vouchers", {
    id: "guest-credit",
    code: "guest1",
    storeId: "demo-cafe",
    balance: total * 4,
    initialAmount: total * 4,
    expiresAt: Date.now() + 86400000,
    email: "voucher-owner@example.com",
  });
  const body = {
    type: "order",
    orderName: "Guest Name",
    storeId: "demo-cafe",
    lines: [{ itemId: item.id, selections, quantity: 1, note: "" }],
    useVouchers: true,
    voucherCode: "guest1",
  };
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.on("listening", r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (path: string, body: unknown, token = "", key = "guest-order") =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Cafe-Client": "native",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        "Idempotency-Key": key,
      },
      body: JSON.stringify(body),
    });
  return { db, d, body, post, base, total };
}

test("guests browse and verify bearer vouchers without exposing or claiming the associated account", async (t) => {
  const { db, post, base } = await fixture(t);
  const state = await (await fetch(base + "/bootstrap")).json();
  assert.equal(state.user, null);
  assert.ok(state.stores.length);
  const before = (await db.list<User>("users")).length;
  const verified = await post("/vouchers/verify", {
    storeId: "demo-cafe",
    code: "GUEST1",
  });
  assert.equal(verified.status, 200);
  const voucher = await verified.json();
  assert.equal(voucher.email, undefined);
  assert.equal(
    (await db.get<Voucher>("vouchers", "guest-credit"))!.email,
    "voucher-owner@example.com",
  );
  assert.equal((await db.list<User>("users")).length, before);
  assert.equal(
    (await post("/vouchers/verify", { storeId: "demo-cafe", code: "wrong" }))
      .status,
    400,
  );
});

test("guest checkout uses only the entered code, preserves ownership, isolates accounts and is idempotent", async (t) => {
  const { db, d, body, post, total } = await fixture(t);
  const count = (await db.list("users")).length;
  const session = await (
    await post("/guest/start", { email: "customer@cafe.test" })
  ).json();
  assert.equal(session.user.guest, true);
  const principal = await d.authenticate(session.token);
  assert.equal(principal?.guest, true);
  for (const [path, data] of [
    ["/profile", { name: "Hacked" }],
    ["/settings", {}],
    ["/cards/setup", { storeId: "demo-cafe" }],
    ["/cards/delete", { id: "x" }],
    ["/admin", { action: "settings" }],
    ["/vouchers/share", {}],
    ["/auth/role", { role: "admin" }],
  ] as const)
    assert.equal((await post(path, data, session.token)).status, 401, path);
  assert.equal((await post("/checkout", body)).status, 401);
  const noCode = await post(
    "/checkout",
    { ...body, voucherCode: undefined },
    session.token,
    "no-code",
  );
  assert.notEqual(
    noCode.status,
    200,
    "Email must not grant access to the customer's voucher wallet",
  );
  const placed = await post("/checkout", body, session.token);
  assert.equal(placed.status, 200);
  const result = await placed.json();
  assert.equal(result.result.voucherAmount, total);
  const again = await (await post("/checkout", body, session.token)).json();
  assert.equal(again.result.id, result.result.id);
  assert.equal(
    (await db.get<Voucher>("vouchers", "guest-credit"))!.balance,
    total * 3,
  );
  assert.equal(
    (await db.get<Voucher>("vouchers", "guest-credit"))!.email,
    "voucher-owner@example.com",
  );
  assert.equal((await db.list("users")).length, count);
  // Account creation can never replace an existing email's account or credentials.
  assert.equal(
    (
      await post(
        "/guest/register",
        { password: "Correct1!horse battery" },
        session.token,
      )
    ).status,
    409,
  );
  assert.equal(
    (await db.get<User>("users", "demo-customer-user"))!.name,
    "John Parker",
  );
});

test("only a completed guest order can become a password-protected customer account", async (t) => {
  const { db, d, post, body, base } = await fixture(t);
  const session = await (
    await post("/guest/start", { email: "new-guest@example.com" })
  ).json();
  assert.equal(
    (
      await post(
        "/guest/register",
        { password: "Long1! enough password" },
        session.token,
      )
    ).status,
    403,
  );
  const placed = await (await post("/checkout", body, session.token)).json();
  assert.equal(
    (await post("/guest/register", { password: "short" }, session.token))
      .status,
    400,
  );
  const registered = await post(
    "/guest/register",
    { password: "Long1! enough password" },
    session.token,
  );
  assert.equal(registered.status, 200);
  const account = await registered.json();
  assert.equal(account.user.role, "customer");
  assert.equal(account.user.guest, undefined);
  assert.equal(await d.authenticate(session.token), null);
  assert.equal(
    (await db.get<any>("orders", placed.result.id)).userId,
    account.user.id,
  );
  assert.equal(
    (await db.get<Checkout>("checkouts", placed.checkoutId))!.userId,
    account.user.id,
  );
  const credential = (await db.get<PasswordRecord>(
    "passwords",
    account.user.id,
  ))!;
  assert.ok(credential.hash);
  assert.ok(!JSON.stringify(credential).includes("Long1! enough password"));
  const state = await (
    await fetch(base + "/bootstrap", {
      headers: { Authorization: `Bearer ${account.token}` },
    })
  ).json();
  assert.equal(state.user.id, account.user.id);
  assert.ok(!JSON.stringify(state).includes(credential.hash));
  const prompt = await (
    await post("/auth/request", { email: "NEW-GUEST@example.com" })
  ).json();
  assert.match(prompt.error, /Incorrect email or password/);
  assert.equal(prompt.user, undefined);
  assert.equal(
    (
      await post("/auth/request", {
        email: "new-guest@example.com",
        password: "incorrect password",
      })
    ).status,
    403,
  );
  const login = await (
    await post("/auth/request", {
      email: "new-guest@example.com",
      password: "Long1! enough password",
    })
  ).json();
  assert.equal(login.user.id, account.user.id);
  const other = await d.startGuest("another@example.com");
  const blocked = await fetch(base + "/checkout/" + placed.checkoutId, {
    headers: { Authorization: `Bearer ${other.token}` },
  });
  assert.equal(blocked.status, 404);
  const admin = await passwordLoginFixture(d, "marevalo@nepgroup.com");
  assert.equal(
    (
      await post(
        "/admin",
        { action: "delete-user", id: account.user.id },
        admin.token,
      )
    ).status,
    200,
  );
  assert.equal(await db.get("passwords", account.user.id), undefined);
  assert.equal(await d.authenticate(login.token), null);
});

test("guests buy cash vouchers without an account and may register only after order confirmation; vouchers stay pending until the cafe receives cash", async (t) => {
  const { db, d, post, base } = await fixture(t);
  const existing = (await db.list("users")).length;
  const vouchersBefore = (await db.list("vouchers")).length;
  const guest = await d.startGuest("cash-voucher-guest@example.com");
  const order = {
    type: "vouchers",
    storeId: "demo-cafe",
    quantity: 2,
    amount: 1000,
    month: 12,
    year: new Date().getUTCFullYear() + 1,
    payment: "cash",
    cashReceived: true,
  };
  assert.equal(
    (await post("/checkout", order, guest.token, "cash-vouchers")).status,
    403,
  );
  const response = await post(
    "/checkout",
    { ...order, cashAcknowledged: true },
    guest.token,
    "cash-vouchers",
  );
  assert.equal(response.status, 200);
  const started = await response.json();
  assert.equal(started.pendingCash, true);
  assert.equal((await db.list("users")).length, existing);
  assert.equal((await db.list("vouchers")).length, vouchersBefore);
  const purchase = await (
    await fetch(base + "/checkout/" + started.checkoutId, {
      headers: { Authorization: `Bearer ${guest.token}` },
    })
  ).json();
  assert.equal(purchase.purchase.pendingCash, true);
  assert.equal(purchase.purchase.email, guest.user.email);
  assert.equal(purchase.purchase.vouchers, undefined);
  assert.equal(
    (
      await post(
        "/vouchers/confirm-cash",
        { id: started.checkoutId, cashReceived: true },
        guest.token,
      )
    ).status,
    401,
  );
  const registered = await post(
    "/guest/register",
    { password: "Cash1! vouchers password" },
    guest.token,
  );
  assert.equal(registered.status, 200);
  const customer = await registered.json();
  assert.equal(customer.user.role, "customer");
  assert.equal(
    (await db.get<Checkout>("checkouts", started.checkoutId))!.userId,
    customer.user.id,
  );
  const owner = await d.testingLogin("owner");
  const paid = await post(
    "/vouchers/confirm-cash",
    { id: started.checkoutId, cashReceived: true },
    owner.token,
  );
  assert.equal(paid.status, 200);
  const result = (await paid.json()).result;
  assert.equal(result.voucherCount, 2);
  assert.equal(result.vouchers.length, 2);
  for (const voucher of result.vouchers)
    assert.match(voucher.code, /^[a-z0-9]{6}$/);
  assert.equal(
    (await db.list<Voucher>("vouchers")).filter(
      (v) => v.email === guest.user.email,
    ).length,
    2,
  );
  const after = await (
    await fetch(base + "/checkout/" + started.checkoutId, {
      headers: { Authorization: `Bearer ${customer.token}` },
    })
  ).json();
  assert.equal(after.purchase.pendingCash, false);
  assert.equal(after.purchase.vouchers.length, 2);
});
