import { test } from "node:test";
import assert from "node:assert/strict";
import { Domain } from "../server/domain";
import { Database } from "./support/database";
import { createApp } from "../server/app";
import { coffeeRewardTarget, purchasedCoffees } from "../src/coffee-rewards";
import type { MenuItem, Order, Store, User } from "../src/types";

async function fixture(t: { after: (fn: () => any) => void }, history = false) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  if (!history)
    for (const order of await db.list<Order>("orders"))
      await db.delete("orders", order.id);
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const store = (await db.get<Store>("stores", "demo-cafe"))!;
  const menu = await db.list<MenuItem>("menu");
  const coffee = menu.find((m) => m.category === "Coffee")!;
  const price = coffee.groups[0].variations[0].amount;
  const body = (quantity = 1, item = coffee) => ({
    type: "order",
    storeId: store.id,
    orderName: "Alex",
    useCoffeeReward: true,
    lines: [
      {
        itemId: item.id,
        quantity,
        selections: { [item.groups[0].id]: item.groups[0].variations[0].id },
      },
    ],
  });
  return { db, d, customer, owner, store, menu, coffee, price, body };
}

test("new customers start with five empty stamps; only customer bootstrap includes reward progress", async (t) => {
  const { d, customer, owner, store } = await fixture(t);
  assert.equal(coffeeRewardTarget(undefined), 5);
  assert.equal(coffeeRewardTarget(1), 1);
  assert.equal(coffeeRewardTarget(10), 10);
  assert.equal(
    coffeeRewardTarget(50),
    10,
    "Legacy settings are capped at the new maximum",
  );
  const progress = await d.coffeeProgress(customer.id, store);
  assert.deepEqual(progress, {
    storeId: store.id,
    target: 5,
    purchased: 0,
    redeemed: 0,
    available: 0,
    stamps: 0,
    reserved: 0,
  });
  assert.equal((await d.bootstrap(customer)).coffeeRewards?.[0].target, 5);
  assert.equal((await d.bootstrap(owner)).coffeeRewards, undefined);
  assert.equal((await d.bootstrap(null)).coffeeRewards, undefined);
});

test("five paid coffee units earn one reward for the next order; selected redemption applies once and never earns a stamp", async (t) => {
  const { db, d, customer, store, price, body } = await fixture(t);
  const purchase = await d.orderDraft(customer, body(5), "five-paid");
  assert.equal(purchase.amount, price * 5);
  assert.equal(
    (await d.coffeeProgress(customer.id, store)).purchased,
    0,
    "Unpaid orders do not earn stamps",
  );
  await d.fulfill(purchase.id, "simulated payment");
  assert.equal((await d.coffeeProgress(customer.id, store)).available, 1);
  const reward = await d.orderDraft(
    customer,
    { ...body(), coffeeRewardAmount: 999999 },
    "reward",
  );
  assert.equal(reward.amount, 0);
  assert.equal(
    reward.payload.coffeeRewardAmount,
    price,
    "Server computes the reward",
  );
  const result = await d.fulfill(reward.id, "Coffee reward");
  assert.equal(result.coffeePurchased, 0);
  assert.equal(result.coffeeRewardCost, 5);
  assert.equal((await d.fulfill(reward.id)).id, result.id);
  const progress = await d.coffeeProgress(customer.id, store);
  assert.equal(progress.purchased, 5);
  assert.equal(progress.redeemed, 1);
  assert.equal(progress.available, 0);
  assert.equal(progress.stamps, 0);
  for (const order of await db.list<Order>("orders"))
    await db.delete("orders", order.id);
  assert.deepEqual(
    await d.coffeeProgress(customer.id, store),
    progress,
    "Order-history cleanup preserves progress",
  );
});

test("the cafe's configured target unlocks a reward which is only reserved when the customer selects it", async (t) => {
  const { d, customer, owner, store, body, price } = await fixture(t);
  const updated = await d.saveCoffeeRewards(owner, store.id, 3);
  const first = await d.orderDraft(customer, body(2), "below-target");
  assert.equal(first.payload.coffeeRewardAmount, 0);
  await d.fulfill(first.id, "simulated payment");
  assert.equal((await d.coffeeProgress(customer.id, updated)).available, 0);
  const third = await d.orderDraft(customer, body(), "reach-target");
  assert.equal(
    third.amount,
    price,
    "The coffee that earns a reward is paid for",
  );
  await d.fulfill(third.id, "simulated payment");
  assert.equal((await d.coffeeProgress(customer.id, updated)).available, 1);
  const ordinary = await d.orderDraft(
    customer,
    { ...body(), useCoffeeReward: false },
    "save-for-later",
  );
  assert.equal(ordinary.amount, price);
  assert.equal(ordinary.payload.coffeeRewardUsed, 0);
  assert.equal((await d.coffeeProgress(customer.id, updated)).available, 1);
  const selected = await d.orderDraft(customer, body(2), "selected-reward");
  assert.equal(selected.payload.coffeeRewardCost, 3);
  assert.equal(selected.payload.coffeeRewardAmount, price);
  assert.equal(
    selected.amount,
    price,
    "The remaining coffee still needs payment",
  );
  assert.equal((await d.coffeeProgress(customer.id, updated)).available, 0);
  await d.cancelCheckout(selected.id);
  assert.equal((await d.coffeeProgress(customer.id, updated)).available, 1);
});

test("historical quantities count once, pending checkouts reserve one reward, cancellation releases it, and target changes preserve spent credit", async (t) => {
  const { d, customer, owner, store, body, price } = await fixture(t, true);
  assert.equal((await d.coffeeProgress(customer.id, store)).purchased, 5);
  assert.equal((await d.coffeeProgress(customer.id, store)).purchased, 5);
  const quotes = await Promise.all([
    d.orderDraft(customer, body(2), "parallel-a"),
    d.orderDraft(customer, body(2), "parallel-b"),
  ]);
  assert.deepEqual(
    quotes.map((q) => q.payload.coffeeRewardUsed).sort(),
    [0, 1],
  );
  const reserved = quotes.find((q) => q.payload.coffeeRewardUsed)!;
  assert.equal(reserved.amount, price, "Only one unit is free");
  assert.equal(reserved.payload.coffeePurchased, 1);
  assert.equal((await d.coffeeProgress(customer.id, store)).reserved, 1);
  await d.cancelCheckout(reserved.id);
  assert.equal((await d.coffeeProgress(customer.id, store)).available, 1);
  const retry = await d.orderDraft(customer, body(2), "reward-retry");
  const updated = await d.saveCoffeeRewards(owner, store.id, 3);
  await d.fulfill(retry.id, "simulated payment");
  const progress = await d.coffeeProgress(customer.id, updated);
  assert.equal(progress.purchased, 6);
  assert.equal(progress.redeemed, 1);
  assert.equal(
    progress.stamps,
    1,
    "Pending reward used its original five-stamp cost",
  );
  assert.equal(progress.target, 3);
});

test("rewards exclude food, guests and staff roles, and cannot be configured by customers or another cafe owner", async (t) => {
  const { db, d, customer, owner, store, menu, body } = await fixture(t, true);
  const food = menu.find((m) => m.category === "Food")!;
  const foodQuote = await d.orderDraft(customer, body(1, food), "food");
  assert.equal(foodQuote.payload.coffeeRewardAmount, 0);
  assert.equal(foodQuote.payload.coffeePurchased, 0);
  const guest = await d.startGuest("rewards-guest@example.com");
  const guestQuote = await d.orderDraft(guest.user, body(), "guest");
  assert.equal(guestQuote.payload.coffeeRewardUsed, 0);
  const staffQuote = await d.orderDraft(
    { ...customer, role: "owner" },
    body(),
    "staff",
  );
  assert.equal(staffQuote.payload.coffeeRewardUsed, 0);
  await assert.rejects(d.saveCoffeeRewards(customer, store.id, 3));
  await db.put("stores", {
    ...store,
    id: "another-cafe",
    ownerId: "other-owner",
  });
  await assert.rejects(d.saveCoffeeRewards(owner, "another-cafe", 3));
  for (const target of [0, 11, 50, 51, 1.5, "5", null])
    await assert.rejects(d.saveCoffeeRewards(owner, store.id, target));
  assert.equal(
    (await d.saveCoffeeRewards(owner, store.id, 8)).coffeeRewardTarget,
    8,
  );
  assert.equal(
    (await d.saveCoffeeRewards(owner, store.id, 10)).coffeeRewardTarget,
    10,
  );
});

test("owners can save menu reward visibility without losing progress, with authorization and boolean validation", async (t) => {
  const { db, d, customer, owner, store } = await fixture(t, true);
  const before = await d.coffeeProgress(customer.id, store);
  assert.equal(store.showCoffeeRewards, undefined);
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const session = await d.testingLogin("owner");
  const endpoint = `http://127.0.0.1:${(server.address() as any).port}/api/cafes/${store.id}/coffee-rewards`;
  const save = (showCoffeeRewards: unknown, token = session.token) =>
    fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ target: 5, showCoffeeRewards }),
    });
  const hidden = await save(false);
  assert.equal(hidden.status, 200);
  assert.equal((await hidden.json()).showCoffeeRewards, false);
  for (const user of [null, customer, owner]) {
    const bootstrap = await d.bootstrap(user);
    assert.equal(
      bootstrap.stores.find((s) => s.id === store.id)?.showCoffeeRewards,
      false,
    );
  }
  assert.deepEqual(await d.coffeeProgress(customer.id, store), before);
  await d.saveCoffeeRewards(owner, store.id, 5);
  assert.equal(
    (await db.get<Store>("stores", store.id))!.showCoffeeRewards,
    false,
    "Older clients changing the target must preserve the visibility setting",
  );
  const customerSession = await d.testingLogin("customer");
  assert.equal((await save(true, customerSession.token)).status, 403);
  for (const invalid of ["false", 0, null])
    assert.equal((await save(invalid)).status, 400);
  await assert.rejects(d.saveCoffeeRewards(owner, "another-cafe", 5, false));
  assert.equal(
    (await db.get<Store>("stores", store.id))!.showCoffeeRewards,
    false,
  );
  const visible = await save(true);
  assert.equal(visible.status, 200);
  assert.equal((await visible.json()).showCoffeeRewards, true);
  assert.deepEqual(await d.coffeeProgress(customer.id, store), before);
});

test("a fully free coffee submits through checkout without online payments or a saved card and without spending voucher credit", async (t) => {
  const { db, d, customer, body } = await fixture(t, true);
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const session = await d.testingLogin("customer");
  const before = await db.list("vouchers");
  const response = await fetch(
    `http://127.0.0.1:${(server.address() as any).port}/api/checkout`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Cafe-Client": "native",
        Authorization: `Bearer ${session.token}`,
        "Idempotency-Key": "http-free",
      },
      body: JSON.stringify({ ...body(), useVouchers: true }),
    },
  );
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.result.total, 0);
  assert.equal(result.result.payment, "Coffee reward");
  assert.deepEqual(await db.list("vouchers"), before);
});

test("historical counting ignores invalid quantities and recognizes explicit category snapshots", () => {
  const order = {
    storeId: "cafe",
    lines: [
      { coffeeEligible: true, quantity: 2, unitAmount: 500 },
      { coffeeEligible: true, quantity: -1, unitAmount: 500 },
      { coffeeEligible: true, quantity: 1.5, unitAmount: 500 },
      { coffeeEligible: true, quantity: 1, unitAmount: 0 },
      { coffeeEligible: false, quantity: 2, unitAmount: 500 },
    ],
  } as Pick<Order, "storeId" | "lines">;
  assert.equal(purchasedCoffees(order, []), 2);
});

test("completed guest coffee purchases become stamps only after creating a customer account; pending purchases count only after payment", async (t) => {
  const { db, d, body } = await fixture(t);
  const guest = await d.startGuest("coffee-stamps-guest@example.com");
  const paid = await d.orderDraft(guest.user, body(), "guest-paid-coffee");
  await d.fulfill(paid.id, "simulated payment");
  const pending = await d.orderDraft(
    guest.user,
    body(2),
    "guest-pending-coffee",
  );
  assert.equal((await db.list("coffeeLoyalty")).length, 0);
  assert.equal((await d.bootstrap(null)).coffeeRewards, undefined);
  const registered = await d.registerGuest(
    guest.user,
    "Guest1!coffee-test-password",
  );
  const account = (await d.bootstrap(registered.user)).coffeeRewards![0];
  assert.equal(account.target, 5);
  assert.equal(account.purchased, 1);
  assert.equal(account.stamps, 1);
  assert.equal(account.available, 0);
  assert.equal(
    (await d.bootstrap(registered.user)).coffeeRewards![0].stamps,
    1,
    "Refreshing does not count the order again",
  );
  await d.fulfill(pending.id, "simulated payment");
  assert.equal(
    (await d.bootstrap(registered.user)).coffeeRewards![0].stamps,
    3,
  );
});
