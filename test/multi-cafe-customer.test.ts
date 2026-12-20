import { test } from "node:test";
import assert from "node:assert/strict";
import { Domain, type Checkout } from "../server/domain";
import { createApp } from "../server/app";
import { Database } from "./support/database";
import { setPasswordFixture, TEST_PASSWORD } from "./support/auth";
import { scopeCafeBootstrap } from "../src/cafe-scope";
import type { Bootstrap, MenuItem, User, Store, Voucher } from "../src/types";

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const first = (await db.get<Store>("stores", "demo-cafe"))!;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const otherOwner = await db.put<User>("users", {
    ...owner,
    id: "second-owner",
    email: "second-owner@example.com",
    storeId: "second-cafe",
  });
  const second = await db.put<Store>("stores", {
    ...first,
    id: otherOwner.storeId!,
    ownerId: otherOwner.id,
    name: "Second Cafe",
    currency: "NZD",
  });
  await d.addTemplate(otherOwner, "Coffee");
  const original = (await db.get<User>("users", "demo-customer-user"))!;
  // Old cafe metadata must never limit a customer to their original cafe.
  await db.put("users", {
    ...original,
    storeId: first.id,
    createdForStoreId: first.id,
  });
  const customer = await setPasswordFixture(db, original.email);
  for (const [store, code] of [
    [first, "multi1"],
    [second, "multi2"],
  ] as const)
    await db.put<Voucher>("vouchers", {
      id: code,
      code,
      storeId: store.id,
      email: customer.email,
      balance: 10000,
      initialAmount: 10000,
      expiresAt: Date.now() + 86400000,
    });
  const menu = await db.list<MenuItem>("menu");
  const body = (store: Store) => {
    const item = menu.find(
      (item) => item.storeId === store.id && item.category === "Coffee",
    )!;
    return {
      type: "order",
      storeId: store.id,
      orderName: "Alex",
      useVouchers: true,
      voucherCode: store.id === first.id ? "multi1" : "multi2",
      lines: [
        {
          itemId: item.id,
          quantity: 1,
          selections: { [item.groups[0].id]: item.groups[0].variations[0].id },
        },
      ],
    };
  };
  return { db, d, first, second, customer, owner, body };
}

test("a signed-in customer sees every cafe and menu even in a branded cafe build, while the guest entry point stays scoped", async (t) => {
  const { d, first, second, customer } = await fixture(t);
  const data: Bootstrap = {
    ...(await d.bootstrap(customer)),
    paymentsEnabled: false,
    cards: [],
  };
  const scoped = scopeCafeBootstrap(data, first.id);
  assert.equal(scoped, data);
  assert.deepEqual(
    scoped.stores.map((store) => store.id).sort(),
    [first.id, second.id].sort(),
  );
  assert.ok(scoped.menu.some((item) => item.storeId === second.id));
  assert.ok(scoped.vouchers.some((voucher) => voucher.storeId === second.id));
  assert.ok(
    scoped.coffeeRewards?.some((reward) => reward.storeId === second.id),
  );
  assert.equal(scopeCafeBootstrap(data, "removed-brand"), data);
  const guest: Bootstrap = {
    ...(await d.bootstrap(null)),
    paymentsEnabled: false,
    cards: [],
  };
  const brandedGuest = scopeCafeBootstrap(guest, first.id);
  assert.deepEqual(
    brandedGuest.stores.map((store) => store.id),
    [first.id],
  );
  assert.ok(brandedGuest.menu.every((item) => item.storeId === first.id));
  assert.equal(scopeCafeBootstrap(guest, ""), guest);
});

test("one password-authenticated customer places orders at different cafes without registering again; history, vouchers and rewards stay correctly scoped", async (t) => {
  const { db, d, first, second, customer, owner, body } = await fixture(t);
  const before = await d.bootstrap(customer);
  const accountCount = (await db.list("users")).length;
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const loginResponse = await fetch(base + "/auth/request", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Cafe-Client": "native" },
    body: JSON.stringify({ email: customer.email, password: TEST_PASSWORD }),
  });
  assert.equal(loginResponse.status, 200);
  const login = await loginResponse.json();
  assert.equal(login.user.id, customer.id);
  const orderIds: string[] = [];
  for (const store of [first, second]) {
    const response = await fetch(base + "/checkout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${login.token}`,
        "Idempotency-Key": `multi-cafe-${store.id}`,
      },
      body: JSON.stringify(body(store)),
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.result.storeId, store.id);
    assert.equal(result.result.userId, customer.id);
    assert.match(result.result.orderNumber, /^[1-9]\d{6}$/);
    orderIds.push(result.result.id);
    const checkout = (await db.get<Checkout>("checkouts", result.checkoutId))!;
    assert.equal(checkout.status, "fulfilled");
    assert.equal(checkout.amount, 0);
    assert.equal(checkout.currency, store.currency.toLowerCase());
    assert.ok(
      checkout.payload.allocations.every(
        (allocation: any) =>
          allocation.id === (store.id === first.id ? "multi1" : "multi2"),
      ),
    );
  }
  assert.equal((await db.list("users")).length, accountCount);
  const historyResponse = await fetch(base + "/bootstrap", {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  assert.equal(historyResponse.status, 200);
  const history: Bootstrap = await historyResponse.json();
  assert.equal(history.user?.id, customer.id);
  for (const [store, code] of [
    [first, "multi1"],
    [second, "multi2"],
  ] as const) {
    assert.ok(
      history.orders.some(
        (order) => orderIds.includes(order.id) && order.storeId === store.id,
      ),
    );
    assert.ok(
      history.vouchers.find((voucher) => voucher.code === code)!.balance <
        10000,
    );
    assert.equal(
      history.coffeeRewards!.find((reward) => reward.storeId === store.id)!
        .purchased,
      before.coffeeRewards!.find((reward) => reward.storeId === store.id)!
        .purchased + 1,
    );
  }
  assert.ok(
    scopeCafeBootstrap(history, first.id).orders.some(
      (order) => order.storeId === second.id,
    ),
  );
  await assert.rejects(
    d.orderDraft(
      customer,
      { ...body(second), voucherCode: "multi1" },
      "wrong-cafe-voucher",
    ),
    /Invalid voucher/,
  );
  await assert.rejects(
    d.orderDraft(
      customer,
      { ...body(second), lines: body(first).lines },
      "mixed-cafe-items",
    ),
    /no longer available/,
  );
  const ownerLogin = await d.testingLogin("owner");
  const removedList = await fetch(base + `/cafes/${first.id}/accounts`, {
    headers: { Authorization: `Bearer ${ownerLogin.token}` },
  });
  assert.equal(removedList.status, 404);
  const ownerData = await d.bootstrap(owner);
  assert.equal(ownerData.users, undefined);
  assert.ok(ownerData.orders.every((order) => order.storeId === first.id));
});
