import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { migrateCustomerProfiles } from "../server/customer-profile";
import { createApp } from "../server/app";
import type { Store, User, Voucher } from "../src/types";

test("customer profile migration retains the shop name as company name and removes customer address data", async () => {
  const db = new Database();
  const d = new Domain(db, true);
  try {
    await d.seed();
    const owner = (await db.get<User>("users", "demo-owner"))!;
    const customer = (await db.get<User>("users", "demo-customer-user"))!;
    const cafe = (await db.get<Store>("stores", owner.storeId!))!;
    const vouchers = await db.list<Voucher>("vouchers");
    await db.put("stores", {
      ...cafe,
      id: "customer-shop",
      ownerId: customer.id,
      name: "Customer Company",
      address: "Retired customer address",
    });
    await db.put("users", {
      ...customer,
      storeId: "customer-shop",
      address: "Old address",
      shopAddress: "Old shop address",
      storeAddress: "Old store address",
    });
    await migrateCustomerProfiles(db);
    const migrated = (await db.get<User & Record<string, unknown>>(
      "users",
      customer.id,
    ))!;
    assert.equal(migrated.companyName, "Customer Company");
    for (const field of ["address", "shopAddress", "storeAddress", "storeId"])
      assert.equal(field in migrated, false);
    assert.equal((await db.get<Store>("stores", "customer-shop"))!.address, "");
    assert.deepEqual(await db.get("users", owner.id), owner);
    assert.deepEqual(await db.get("stores", cafe.id), cafe);
    assert.deepEqual(await db.list<Voucher>("vouchers"), vouchers);
    const before = await db.list("users");
    await migrateCustomerProfiles(db);
    assert.deepEqual(await db.list("users"), before);
  } finally {
    await db.close();
  }
});

test("migration preserves an existing company name and any linked active cafe address", async () => {
  const db = new Database();
  const d = new Domain(db, true);
  try {
    await d.seed();
    const customer = (await db.get<User>("users", "demo-customer-user"))!;
    const cafe = (await db.get<Store>("stores", "demo-cafe"))!;
    await db.put("stores", { ...cafe, ownerId: customer.id });
    await db.put("users", {
      ...customer,
      companyName: "Existing Company",
      shopName: "Retired label",
      storeName: "Retired shop",
      storeId: cafe.id,
      shopAddress: "Retired address",
    });
    await migrateCustomerProfiles(db);
    const migrated = (await db.get<any>("users", customer.id))!;
    assert.equal(migrated.companyName, "Existing Company");
    assert.equal(migrated.shopName, undefined);
    assert.equal(migrated.storeName, undefined);
    assert.equal(migrated.shopAddress, undefined);
    assert.equal(
      (await db.get<Store>("stores", cafe.id))!.address,
      cafe.address,
    );
  } finally {
    await db.close();
  }
});

test("customers save Company name without storing shop addresses or changing an owner's cafe", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  const cafe = (await db.get<Store>("stores", "demo-cafe"))!;
  await db.put("users", { ...customer, shopAddress: "Legacy address" });
  const session = await d.testingLogin("customer");
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (companyName: unknown) =>
    fetch(base + "/profile", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify({
        name: "Alice",
        phone: "0400000000",
        companyName,
        shopAddress: "Ignored address",
        address: "Ignored address",
        storeName: "Do not rename cafe",
      }),
    });
  assert.equal((await post(" NEP Group ")).status, 200);
  const updated = (await db.get<any>("users", customer.id))!;
  assert.equal(updated.companyName, "NEP Group");
  assert.equal(updated.address, undefined);
  assert.equal(updated.shopAddress, undefined);
  assert.equal(updated.storeName, undefined);
  assert.deepEqual(await db.get("stores", cafe.id), cafe);
  const bootstrap = await (
    await fetch(base + "/bootstrap", {
      headers: { Authorization: `Bearer ${session.token}` },
    })
  ).json();
  assert.equal(bootstrap.user.companyName, "NEP Group");
  for (const value of [123, "A".repeat(121)])
    assert.equal((await post(value)).status, 400);
  assert.equal(
    (await db.get<User>("users", customer.id))!.companyName,
    "NEP Group",
  );
  assert.equal((await post("")).status, 200);
  assert.equal((await db.get<User>("users", customer.id))!.companyName, "");
});

test("owner shop profile fields continue to save independently of customer company profiles", async () => {
  const db = new Database();
  const d = new Domain(db, true);
  try {
    await d.seed();
    const owner = (await db.get<User>("users", "demo-owner"))!;
    await d.saveProfile(owner, {
      name: owner.name,
      phone: owner.phone,
      storeName: "Gordon",
      address: "Current cafe address",
      currency: "AUD",
      logo: "",
    });
    assert.equal(
      (await db.get<Store>("stores", owner.storeId!))!.address,
      "Current cafe address",
    );
  } finally {
    await db.close();
  }
});
