import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import { isAdminAccount } from "../src/allowed-accounts";
import { emailVerificationExempt } from "../server/test-email-sign-in";
import type { Store, User } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const root = await d.localTestingSignIn("marco.arevalo3426@gmail.com");
  await d.chooseAccount(root.user, "admin", root.token);
  const nep: User = {
    id: "nep-managed",
    email: "marevalo@nepgroup.com",
    role: "customer",
    name: "NEP account",
    phone: "0400111222",
    orderNotifications: true,
    announcements: true,
  };
  await db.put("users", nep);
  const session = await d.localTestingSignIn(nep.email);
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const save = (body: unknown, token = root.token) =>
    fetch(base + "/admin", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        action: "user",
        id: nep.id,
        email: nep.email,
        ...(body as object),
      }),
    });
  return { db, d, nep, session, root, save };
}

test("Admin can move the NEP account Customer → Owner → Customer → Owner while preserving its cafe, mobile and administrator access", async (t) => {
  const { db, d, nep, session, save } = await setup(t);
  const count = (await db.list("stores")).length;
  assert.equal((await save({ role: "owner" })).status, 200);
  const owner = (await db.get<User>("users", nep.id))!;
  assert.equal(owner.role, "owner");
  assert.ok(owner.storeId);
  assert.equal(owner.adminAccount, true);
  assert.equal((await db.list("stores")).length, count + 1);
  assert.equal(
    (await db.get<Store>("stores", owner.storeId!))!.ownerId,
    nep.id,
  );
  assert.equal((await save({ role: "customer" })).status, 200);
  const customer = (await db.get<User>("users", nep.id))!;
  assert.equal(customer.role, "customer");
  assert.equal(customer.storeId, owner.storeId);
  assert.equal(customer.phone, nep.phone);
  assert.ok(isAdminAccount(customer));
  assert.equal((await save({ role: "owner" })).status, 200);
  const again = (await db.get<User>("users", nep.id))!;
  assert.equal(again.storeId, owner.storeId);
  assert.equal((await db.list("stores")).length, count + 1);
  for (const role of ["customer", "owner", "admin"]) {
    const selected = await d.chooseAccount(again, role, session.token);
    assert.equal(selected.role, role);
  }
  assert.equal(
    emailVerificationExempt(nep.email, {
      APP_STAGE: "production",
      TEST_EMAIL_SIGN_IN: "allowlisted",
    }),
    false,
  );
});

test("the NEP account can be moved from an Admin default to an allocated cafe without losing its protected identity", async (t) => {
  const { db, d, nep, session, save } = await setup(t);
  await db.put("users", { ...nep, role: "admin" });
  const count = (await db.list("stores")).length;
  assert.equal(
    (await save({ role: "owner", storeId: "demo-cafe" })).status,
    200,
  );
  assert.equal((await db.get<Store>("stores", "demo-cafe"))!.ownerId, nep.id);
  assert.equal((await save({ role: "customer" })).status, 200);
  assert.equal((await save({ role: "owner" })).status, 200);
  assert.equal((await db.get<User>("users", nep.id))!.storeId, "demo-cafe");
  assert.equal((await db.list("stores")).length, count);
  const selected = await d.chooseAccount(
    (await db.get<User>("users", nep.id))!,
    "admin",
    session.token,
  );
  assert.doesNotThrow(() => d.require(selected, ["admin"]));
  assert.equal((await save({ disabled: true })).status, 400);
});

test("only Admin can change this account type and the exception does not unlock other protected accounts", async (t) => {
  const { db, d, root, save } = await setup(t);
  const before = await db.list("users");
  for (const role of ["customer", "owner"]) {
    const session = await d.testingLogin(role);
    assert.equal((await save({ role: "owner" }, session.token)).status, 403);
  }
  assert.equal(
    (await save({ id: root.user.id, email: root.user.email, role: "customer" }))
      .status,
    400,
  );
  assert.deepEqual(await db.list("users"), before);
});

test("promoting an ordinary customer to Owner without an allocated cafe creates a valid new cafe", async (t) => {
  const { db, save } = await setup(t);
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  const response = await save({
    id: customer.id,
    email: customer.email,
    role: "owner",
  });
  assert.equal(response.status, 200);
  const owner = (await db.get<User>("users", customer.id))!;
  assert.equal(owner.role, "owner");
  assert.ok(owner.storeId);
  assert.equal(
    (await db.get<Store>("stores", owner.storeId!))!.ownerId,
    owner.id,
  );
  assert.equal(isAdminAccount(owner), false);
});
