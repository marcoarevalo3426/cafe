import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import type { Store, User } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const adminLogin = await d.localTestingSignIn("marevalo@nepgroup.com");
  const admin = await d.chooseAccount(
    adminLogin.user,
    "admin",
    adminLogin.token,
  );
  const ownerLogin = await d.testingLogin("owner");
  const customerLogin = await d.testingLogin("customer");
  const cafe = (await db.get<Store>("stores", "demo-cafe"))!;
  const nextOwner: User = {
    ...ownerLogin.user,
    id: "next-owner",
    email: "next.owner@example.test",
    storeId: "next-cafe",
    phone: "0400111222",
  };
  await db.put("users", nextOwner);
  await db.put("stores", {
    ...cafe,
    id: "next-cafe",
    ownerId: nextOwner.id,
    name: "Next Cafe",
  });
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (body: unknown, token = adminLogin.token) =>
    fetch(base + "/admin", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  const assign = (account: User, storeId: string, token = adminLogin.token) =>
    post(
      {
        action: "user",
        id: account.id,
        email: account.email,
        role: "owner",
        storeId,
      },
      token,
    );
  return {
    db,
    d,
    cafe,
    nextOwner,
    ownerLogin,
    customerLogin,
    adminLogin,
    admin,
    post,
    assign,
  };
}

test("Admin cafe allocation transfers ownership and access while retaining cafe business records and account mobile details", async (t) => {
  const { db, d, cafe, nextOwner, ownerLogin, assign } = await setup(t);
  const kinds = [
    "menu",
    "orders",
    "vouchers",
    "checkouts",
    "templates",
    "builds",
    "paymentIntegrations",
  ];
  const before = Object.fromEntries(
    await Promise.all(kinds.map(async (kind) => [kind, await db.list(kind)])),
  );
  assert.equal((await assign(nextOwner, cafe.id)).status, 200);
  assert.deepEqual(await db.get("stores", cafe.id), {
    ...cafe,
    ownerId: nextOwner.id,
  });
  const updated = (await db.get<User>("users", nextOwner.id))!;
  assert.equal(updated.storeId, cafe.id);
  assert.equal(updated.phone, nextOwner.phone);
  assert.equal((await d.ownedStore(updated)).id, cafe.id);
  await assert.rejects(
    d.ownedStore(ownerLogin.user, cafe.id),
    /Cafe not found/,
  );
  const previous = (await db.get<User>("users", ownerLogin.user.id))!;
  assert.equal(previous.storeId, undefined);
  assert.equal(previous.role, undefined);
  assert.equal((await d.authenticate(ownerLogin.token))!.role, undefined);
  assert.equal(
    (await db.get<Store>("stores", "next-cafe"))!.ownerId,
    nextOwner.id,
  );
  for (const kind of kinds) assert.deepEqual(await db.list(kind), before[kind]);
});

test("a former owner is linked to their remaining cafe and keeps access only to cafes they still own", async (t) => {
  const { db, d, cafe, ownerLogin, nextOwner, assign } = await setup(t);
  await db.put("stores", { ...cafe, id: "remaining-cafe" });
  assert.equal((await assign(nextOwner, cafe.id)).status, 200);
  const former = (await d.authenticate(ownerLogin.token))!;
  assert.equal(former.role, "owner");
  assert.equal(former.storeId, "remaining-cafe");
  assert.equal((await d.ownedStore(former)).id, "remaining-cafe");
  await assert.rejects(d.ownedStore(former, cafe.id), /Cafe not found/);
});

test("Admin can promote a customer and allocate an existing cafe without creating a phantom cafe", async (t) => {
  const { db, d, cafe, customerLogin, post } = await setup(t);
  const count = (await db.list("stores")).length;
  const response = await post({
    action: "user",
    id: customerLogin.user.id,
    email: customerLogin.user.email,
    role: "owner",
    storeId: cafe.id,
    phone: "0499999999",
  });
  assert.equal(response.status, 200);
  const owner = (await d.authenticate(customerLogin.token))!;
  assert.equal(owner.role, "owner");
  assert.equal(owner.storeId, cafe.id);
  assert.equal(owner.phone, "0499999999");
  assert.equal((await d.ownedStore(owner)).ownerId, owner.id);
  assert.equal((await db.list("stores")).length, count);
});

test("new owners can receive an existing cafe, while Create a new cafe retains the existing creation flow", async (t) => {
  const { db, cafe, post } = await setup(t);
  const count = (await db.list("stores")).length;
  assert.equal(
    (
      await post({
        action: "user",
        email: "new.owner@example.test",
        role: "owner",
        storeId: cafe.id,
      })
    ).status,
    200,
  );
  const assigned = (await db.list<User>("users")).find(
    (user) => user.email === "new.owner@example.test",
  )!;
  assert.equal(assigned.storeId, cafe.id);
  assert.equal((await db.list("stores")).length, count);
  assert.equal(
    (
      await post({
        action: "user",
        email: "blank.owner@example.test",
        role: "owner",
        storeId: "",
      })
    ).status,
    200,
  );
  assert.equal((await db.list("stores")).length, count + 1);
  const fresh = (await db.list<User>("users")).find(
    (user) => user.email === "blank.owner@example.test",
  )!;
  assert.equal(
    (await db.get<Store>("stores", fresh.storeId!))!.ownerId,
    fresh.id,
  );
});

test("invalid allocation and unprivileged requests cannot change account details, email, ownership or access", async (t) => {
  const {
    db,
    d,
    cafe,
    nextOwner,
    ownerLogin,
    customerLogin,
    admin,
    post,
    assign,
  } = await setup(t);
  const users = await db.list("users");
  const stores = await db.list("stores");
  assert.equal(
    (
      await post({
        action: "user",
        id: customerLogin.user.id,
        email: "changed@example.test",
        role: "owner",
        storeId: "missing-cafe",
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await post({
        action: "user",
        id: customerLogin.user.id,
        email: customerLogin.user.email,
        role: "customer",
        storeId: cafe.id,
      })
    ).status,
    400,
  );
  assert.equal((await assign(nextOwner, "")).status, 400);
  for (const token of [ownerLogin.token, customerLogin.token, "invalid"])
    assert.ok(
      [401, 403].includes((await assign(nextOwner, cafe.id, token)).status),
    );
  await assert.rejects(
    d.adminAssignCafe(customerLogin.user, nextOwner.id, cafe.id),
    /access/,
  );
  await assert.rejects(
    d.adminAssignCafe(admin, customerLogin.user.id, cafe.id),
    /Only owner/,
  );
  assert.deepEqual(await db.list("users"), users);
  assert.deepEqual(await db.list("stores"), stores);
});

test("transferring an administrator's cafe ends the old owner session but retains administrator privileges", async (t) => {
  const { db, d, nextOwner, adminLogin, admin, assign } = await setup(t);
  const selected = await d.chooseAccount(admin, "owner", adminLogin.token);
  const secondLogin = await d.localTestingSignIn(admin.email);
  await d.chooseAccount(secondLogin.user, "owner", secondLogin.token);
  await d.chooseAccount(selected, "admin", adminLogin.token);
  assert.equal((await assign(nextOwner, selected.storeId!)).status, 200);
  assert.equal((await d.authenticate(adminLogin.token))!.role, "admin");
  assert.equal((await d.authenticate(secondLogin.token))!.role, undefined);
  assert.equal((await db.get<User>("users", admin.id))!.storeId, undefined);
  await assert.rejects(
    d.ownedStore(selected, selected.storeId),
    /Cafe not found/,
  );
  assert.equal(
    (await d.chooseAccount(admin, "admin", secondLogin.token)).role,
    "admin",
  );
});

test("a failed ownership transfer rolls back the cafe and both owner account links atomically", async (t) => {
  const { db, d, cafe, nextOwner, admin } = await setup(t);
  const users = await db.list("users");
  const stores = await db.list("stores");
  const original = db.put.bind(db);
  db.put = async (kind: string, value: any) => {
    if (
      kind === "users" &&
      value.id === nextOwner.id &&
      value.storeId === cafe.id
    )
      throw new Error("Simulated ownership write failure");
    return original(kind, value);
  };
  await assert.rejects(
    d.adminAssignCafe(admin, nextOwner.id, cafe.id),
    /Simulated ownership/,
  );
  db.put = original;
  assert.deepEqual(await db.list("users"), users);
  assert.deepEqual(await db.list("stores"), stores);
});
