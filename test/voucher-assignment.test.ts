import { setPasswordFixture, TEST_PASSWORD } from "./support/auth";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import type { Store, User, Voucher, MenuItem } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  const session = await d.localTestingSignIn("marevalo@nepgroup.com");
  const admin = session.user;
  const voucher = (await db.list<Voucher>("vouchers"))[0];
  return { db, d, owner, customer, admin, voucher };
}

test("assignment creates one customer for a new email and preserves the voucher's code, value and expiry", async (t) => {
  const { db, d, owner, customer, admin, voucher } = await setup(t);
  const users = (await db.list("users")).length;
  for (const actor of [owner, admin]) {
    const result = await d.assignVoucher(actor, {
      id: voucher.id,
      email: " NEW.Account@Example.com ",
    });
    assert.deepEqual(result, {
      id: voucher.id,
      email: "new.account@example.com",
    });
    assert.deepEqual(await db.get("vouchers", voucher.id), {
      ...voucher,
      email: "new.account@example.com",
    });
    assert.equal(
      (await d.bootstrap(customer)).vouchers.some((v) => v.id === voucher.id),
      false,
    );
    assert.equal(
      (await d.bootstrap(owner)).vouchers.find((v) => v.id === voucher.id)!
        .email,
      "new.account@example.com",
    );
    const accounts = (await db.list<User>("users")).filter(
      (account) => account.email === "new.account@example.com",
    );
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].role, "customer");
    assert.equal(accounts[0].name, "");
    assert.equal(accounts[0].phone, "");
    const signIn = await d.localExistingSignIn(" NEW.Account@Example.com ");
    assert.equal(signIn?.user.id, accounts[0].id);
    assert.equal(signIn?.user.role, "customer");
    assert.equal(
      (await d.bootstrap(signIn!.user)).vouchers.some(
        (v) => v.id === voucher.id,
      ),
      true,
    );
  }
  await d.assignVoucher(owner, { id: voucher.id, email: customer.email });
  assert.equal(
    (await d.bootstrap(customer)).vouchers.some((v) => v.id === voucher.id),
    true,
  );
  const unassigned = (await db.list<Voucher>("vouchers")).find(
    (v) => !v.email,
  )!;
  await d.assignVoucher(owner, { id: unassigned.id, email: owner.email });
  assert.equal(
    (await db.get<Voucher>("vouchers", unassigned.id))!.email,
    owner.email,
  );
  assert.equal((await db.list("users")).length, users + 1);
  assert.equal((await db.list("jobs")).length, 0);
});

test("customers and other cafe owners cannot assign vouchers; admins can assign across cafes", async (t) => {
  const { db, d, customer, owner, admin, voucher } = await setup(t);
  await assert.rejects(
    d.assignVoucher(customer, { id: voucher.id, email: customer.email }),
    /access/,
  );
  const cafe = (await db.get<Store>("stores", voucher.storeId))!;
  await db.put("stores", {
    ...cafe,
    id: "another-cafe",
    ownerId: "another-owner",
  });
  const other = {
    ...voucher,
    id: "other-voucher",
    code: "other1",
    storeId: "another-cafe",
  };
  await db.put("vouchers", other);
  await assert.rejects(
    d.assignVoucher(owner, { id: other.id, email: owner.email }),
    /access|own|Cafe/,
  );
  assert.deepEqual(await db.get("vouchers", other.id), other);
  await d.assignVoucher(admin, {
    id: other.id,
    email: "recipient@example.com",
  });
  assert.equal(
    (await db.get<Voucher>("vouchers", other.id))!.email,
    "recipient@example.com",
  );
});

test("assignment rejects malformed emails and unavailable vouchers without changing them", async (t) => {
  const { db, d, owner, voucher } = await setup(t);
  const users = await db.list("users");
  for (const address of [
    undefined,
    "",
    "invalid",
    "a".repeat(255) + "@example.com",
  ]) {
    await assert.rejects(
      d.assignVoucher(owner, { id: voucher.id, email: address }),
    );
    assert.deepEqual(await db.get("vouchers", voucher.id), voucher);
  }
  for (const changed of [
    { ...voucher, balance: 0 },
    { ...voucher, expiresAt: Date.now() - 1 },
    { ...voucher, reservedBy: "active-checkout" },
  ]) {
    await db.put("vouchers", changed);
    await assert.rejects(
      d.assignVoucher(owner, { id: voucher.id, email: "new@example.com" }),
      /expired, empty or being used/,
    );
    assert.deepEqual(await db.get("vouchers", voucher.id), changed);
  }
  await assert.rejects(
    d.assignVoucher(owner, { id: "missing", email: "new@example.com" }),
    /not found/,
  );
  assert.deepEqual(await db.list("users"), users);
});

test("existing customers, owners and admins retain their account details and settings when assigned a voucher", async (t) => {
  const { db, d, owner, customer, admin, voucher } = await setup(t);
  await db.put("users", {
    ...customer,
    disabled: true,
    cardPaymentsDisabled: true,
  });
  const before = await db.list<User>("users");
  for (const recipient of [customer, owner, admin]) {
    await d.assignVoucher(owner, {
      id: voucher.id,
      email: ` ${recipient.email.toUpperCase()} `,
    });
    assert.equal(
      (await db.get<Voucher>("vouchers", voucher.id))!.email,
      recipient.email,
    );
    assert.deepEqual(await db.list<User>("users"), before);
  }
});

test("concurrent assignments to the same new email create a single customer account", async (t) => {
  const { db, d, owner } = await setup(t);
  const vouchers = (await db.list<Voucher>("vouchers")).slice(0, 2);
  await Promise.all(
    vouchers.map((voucher) =>
      d.assignVoucher(owner, {
        id: voucher.id,
        email: "same-new-account@example.com",
      }),
    ),
  );
  const accounts = (await db.list<User>("users")).filter(
    (account) => account.email === "same-new-account@example.com",
  );
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].role, "customer");
  for (const voucher of vouchers)
    assert.equal(
      (await db.get<Voucher>("vouchers", voucher.id))!.email,
      accounts[0].email,
    );
});

test("failed voucher assignment rolls back the new customer account", async (t) => {
  const { db, d, owner, voucher } = await setup(t);
  const before = await db.list<User>("users");
  const originalPut = db.put.bind(db);
  db.put = (async (kind: string, value: any) => {
    if (kind === "vouchers") throw new Error("Simulated voucher write failure");
    return originalPut(kind, value);
  }) as typeof db.put;
  try {
    await assert.rejects(
      d.assignVoucher(owner, { id: voucher.id, email: "rollback@example.com" }),
      /Simulated voucher write failure/,
    );
  } finally {
    db.put = originalPut;
  }
  assert.deepEqual(await db.list<User>("users"), before);
  assert.deepEqual(await db.get<Voucher>("vouchers", voucher.id), voucher);
});

test("a voucher reserved by checkout cannot be reassigned until cancellation releases it", async (t) => {
  const { db, d, owner, customer, voucher } = await setup(t);
  const item = (await db.list<MenuItem>("menu"))[0];
  const draft = await d.orderDraft(
    customer,
    {
      storeId: item.storeId,
      orderName: "Alice",
      useVouchers: true,
      lines: [
        {
          itemId: item.id,
          quantity: 1,
          selections: Object.fromEntries(
            item.groups.map((g) => [g.id, g.variations[0].id]),
          ),
        },
      ],
    },
    "reserved-assignment",
  );
  const reserved = (await db.list<Voucher>("vouchers")).find(
    (v) => v.reservedBy === draft.id,
  )!;
  assert.ok(reserved);
  await assert.rejects(
    d.assignVoucher(owner, { id: reserved.id, email: "new@example.com" }),
  );
  await d.cancelCheckout(draft.id);
  await d.assignVoucher(owner, { id: reserved.id, email: "new@example.com" });
  const { reservedBy, ...released } = reserved;
  assert.deepEqual(await db.get("vouchers", reserved.id), {
    ...released,
    email: "new@example.com",
  });
});

test("assignment HTTP endpoint requires an owner or admin session and refreshes the row email", async (t) => {
  const { db, d, voucher } = await setup(t);
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (token?: string) =>
    fetch(base + "/vouchers/assign", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ id: voucher.id, email: "assigned@example.com" }),
    });
  assert.equal((await post()).status, 401);
  const customer = await d.testingLogin("customer");
  assert.equal((await post(customer.token)).status, 403);
  const owner = await d.testingLogin("owner");
  assert.equal((await post(owner.token)).status, 200);
  assert.equal(
    (await db.get<Voucher>("vouchers", voucher.id))!.email,
    "assigned@example.com",
  );
  const bootstrap = await (
    await fetch(base + "/bootstrap", {
      headers: { Authorization: `Bearer ${owner.token}` },
    })
  ).json();
  assert.equal(
    bootstrap.vouchers.find((v: Voucher) => v.id === voucher.id).email,
    "assigned@example.com",
  );
  await setPasswordFixture(db, "assigned@example.com");
  const signIn = await fetch(base + "/auth/request", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Cafe-Client": "native",
    },
    body: JSON.stringify({
      email: "assigned@example.com",
      password: TEST_PASSWORD,
    }),
  });
  assert.equal(signIn.status, 200);
  const account = await signIn.json();
  assert.equal(account.user.role, "customer");
  assert.equal(account.developmentCode, undefined);
  const wallet = await (
    await fetch(base + "/bootstrap", {
      headers: { Authorization: `Bearer ${account.token}` },
    })
  ).json();
  assert.equal(
    wallet.vouchers.find((v: Voucher) => v.id === voucher.id).email,
    account.user.email,
  );
});
