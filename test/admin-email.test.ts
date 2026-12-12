import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import { isAdminAccount } from "../src/allowed-accounts";
import type { MenuItem, Store, User, Voucher } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const login = await d.localTestingSignIn("marevalo@nepgroup.com");
  const admin = await d.chooseAccount(login.user, "admin", login.token);
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const save = (
    target: User,
    address: string,
    token = login.token,
    extra = {},
  ) =>
    fetch(base + "/admin", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: "user",
        id: target.id,
        email: address,
        ...extra,
      }),
    });
  return { db, d, login, admin, customer, owner, save };
}

test("Admin edits a customer's email by account ID and preserves their settings, vouchers and order history", async (t) => {
  const { db, d, customer, save } = await setup(t);
  const configured = {
    ...customer,
    lastOrderName: "Alice Smith",
    cardPaymentsDisabled: true,
    disabled: false,
    phone: "0400000000",
    orderNotifications: false,
  };
  await db.put("users", configured);
  const before = await d.bootstrap(configured);
  const count = (await db.list("users")).length;
  const oldCode = await d.requestCode(customer.email);
  await db.put("emailChanges", {
    id: customer.id,
    email: "stale@example.com",
    createdAt: Date.now(),
  });
  const response = await save(customer, " NEW.CUSTOMER@example.com ");
  assert.equal(response.status, 200);
  const updated = (await db.get<User>("users", customer.id))!;
  assert.deepEqual(updated, {
    ...configured,
    email: "new.customer@example.com",
  });
  assert.equal((await db.list("users")).length, count);
  assert.equal(await d.localExistingSignIn(customer.email), null);
  const signedIn = (await d.localExistingSignIn(updated.email))!;
  assert.equal(signedIn.user.id, customer.id);
  const after = await d.bootstrap(signedIn.user);
  assert.deepEqual(after.orders, before.orders);
  assert.deepEqual(
    after.vouchers,
    before.vouchers.map((voucher) => ({ ...voucher, email: updated.email })),
  );
  assert.equal(await db.get("emailChanges", customer.id), undefined);
  await assert.rejects(
    d.verify(customer.email, oldCode.developmentCode),
    /Invalid code/,
  );
});

test("Admin can edit owner and admin emails while retaining cafe ownership and administrator access", async (t) => {
  const { db, d, owner, admin, login, save } = await setup(t);
  const store = await db.get<Store>("stores", owner.storeId!);
  assert.equal((await save(owner, "new.owner@example.com")).status, 200);
  const ownerSignIn = (await d.localExistingSignIn("new.owner@example.com"))!;
  assert.equal(ownerSignIn.user.id, owner.id);
  assert.equal(ownerSignIn.user.role, "owner");
  assert.deepEqual(await d.ownedStore(ownerSignIn.user), store);
  assert.equal((await save(admin, "new.admin@example.com")).status, 200);
  const currentSession = (await d.authenticate(login.token))!;
  assert.equal(currentSession.id, admin.id);
  assert.equal(currentSession.email, "new.admin@example.com");
  assert.doesNotThrow(() => d.require(currentSession, ["admin"]));
  assert.deepEqual((await d.bootstrap(currentSession)).accountRoles, [
    "owner",
    "customer",
    "admin",
  ]);
  // A fresh verified sign-in also retains the admin account's privileges.
  const code = await d.requestCode(currentSession.email);
  const fresh = await d.verify(currentSession.email, code.developmentCode);
  const selected = await d.chooseAccount(fresh.user, "admin", fresh.token);
  assert.doesNotThrow(() => d.require(selected, ["admin"]));
  assert.equal(
    (await save(selected, "another.admin@example.com", fresh.token)).status,
    200,
  );
});

test("duplicate, invalid and missing-account edits fail without creating or merging accounts", async (t) => {
  const { db, customer, owner, save } = await setup(t);
  const before = await db.list<User>("users");
  assert.equal(
    (
      await save(customer, ` ${owner.email.toUpperCase()} `, undefined, {
        name: "Changed",
      })
    ).status,
    409,
  );
  assert.equal((await save(customer, "invalid")).status, 400);
  assert.equal(
    (await save({ ...customer, id: "missing" }, "new@example.com")).status,
    404,
  );
  assert.deepEqual(await db.list<User>("users"), before);
});

test("owners and customers cannot edit account emails through Admin or grant themselves admin access", async (t) => {
  const { db, d, admin, customer, owner, save } = await setup(t);
  const before = await db.list<User>("users");
  for (const role of ["customer", "owner"]) {
    const session = await d.testingLogin(role);
    assert.equal(
      (await save(admin, "hijack@example.com", session.token)).status,
      403,
    );
  }
  await assert.rejects(
    d.adminChangeEmail(customer, owner.id, "hijack@example.com"),
    /access/,
  );
  assert.deepEqual(await db.list<User>("users"), before);
  assert.equal(
    (
      await save(customer, "ordinary@example.com", undefined, {
        adminAccount: true,
      })
    ).status,
    200,
  );
  const ordinary = (await d.localExistingSignIn("ordinary@example.com"))!;
  assert.equal(isAdminAccount(ordinary.user), false);
  assert.throws(() =>
    d.require({ ...ordinary.user, role: "admin" }, ["admin"]),
  );
});

test("email changes wait for pending checkouts and reserved vouchers to be released", async (t) => {
  const { db, d, customer, admin } = await setup(t);
  const item = (await db.list<MenuItem>("menu"))[0];
  const draft = await d.orderDraft(
    customer,
    {
      orderName: "Alice",
      storeId: item.storeId,
      useVouchers: true,
      lines: [
        {
          itemId: item.id,
          quantity: 1,
          selections: Object.fromEntries(
            item.groups.map((group) => [group.id, group.variations[0].id]),
          ),
        },
      ],
    },
    "pending-email-change",
  );
  await assert.rejects(
    d.adminChangeEmail(admin, customer.id, "changed@example.com"),
    /pending checkouts/,
  );
  await d.cancelCheckout(draft.id);
  const voucher = (await db.list<Voucher>("vouchers")).find(
    (voucher) => voucher.email === customer.email,
  )!;
  await db.put("vouchers", { ...voucher, reservedBy: "another-checkout" });
  await assert.rejects(
    d.adminChangeEmail(admin, customer.id, "changed@example.com"),
    /pending checkouts/,
  );
  assert.equal(
    (await db.get<User>("users", customer.id))!.email,
    customer.email,
  );
  assert.equal(
    (await db.get<Voucher>("vouchers", voucher.id))!.email,
    customer.email,
  );
});

test("an email-change failure rolls back the linked voucher updates", async (t) => {
  const { db, d, admin, customer } = await setup(t);
  const vouchers = await db.list<Voucher>("vouchers");
  const originalPut = db.put.bind(db);
  db.put = (async (kind: string, value: any) => {
    if (kind === "users" && value.email === "rollback@example.com")
      throw new Error("Simulated account write failure");
    return originalPut(kind, value);
  }) as typeof db.put;
  try {
    await assert.rejects(
      d.adminChangeEmail(admin, customer.id, "rollback@example.com"),
      /Simulated account write failure/,
    );
  } finally {
    db.put = originalPut;
  }
  assert.deepEqual(await db.get<User>("users", customer.id), customer);
  assert.deepEqual(await db.list<Voucher>("vouchers"), vouchers);
});
