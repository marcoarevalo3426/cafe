import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import type { Store, User } from "../src/types";

const related = [
  "menu",
  "templates",
  "vouchers",
  "orders",
  "checkouts",
  "builds",
  "squareConfigurations",
];

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const login = await d.localTestingSignIn("marevalo@nepgroup.com");
  const admin = login.user;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const store = (await db.get<Store>("stores", owner.storeId!))!;
  const customerLogin = await d.testingLogin("customer");
  const ownerLogin = await d.testingLogin("owner");
  const other = {
    ...store,
    id: "other-cafe",
    ownerId: "other-owner",
    name: "Other cafe",
  };
  await db.put("stores", other);
  for (const kind of related) {
    await db.put(kind, {
      id: `target-${kind}`,
      storeId: store.id,
      status: "fulfilled",
    });
    await db.put(kind, {
      id: `other-${kind}`,
      storeId: other.id,
      status: "fulfilled",
    });
  }
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (body: unknown, token = login.token) =>
    fetch(base + "/admin", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  const snapshot = async () =>
    Object.fromEntries(
      await Promise.all(
        ["stores", "users", ...related].map(async (kind) => [
          kind,
          await db.list<any>(kind),
        ]),
      ),
    );
  return {
    db,
    d,
    login,
    admin,
    owner,
    store,
    other,
    customerLogin,
    ownerLogin,
    base,
    post,
    snapshot,
  };
}

test("Admin cafe row actions change the tier, create independent app configs and delete only the selected cafe's business data", async (t) => {
  const { db, d, owner, store, other, base, login, post, snapshot } =
    await setup(t);
  for (const tier of ["paid", "free"]) {
    assert.equal(
      (await post({ action: "subscription", storeId: store.id, tier })).status,
      200,
    );
    assert.equal((await db.get<Store>("stores", store.id))!.tier, tier);
    assert.deepEqual(await db.get("stores", other.id), other);
  }
  const configs = [];
  for (let i = 0; i < 2; i++) {
    const response = await post({ action: "build", storeId: store.id });
    assert.equal(response.status, 200);
    const build = await response.json();
    configs.push(build.id);
    const exported = await fetch(`${base}/admin/build/${build.id}`, {
      headers: { Authorization: `Bearer ${login.token}` },
    });
    assert.equal(exported.status, 200);
    const config = await exported.json();
    assert.equal(config.name, store.name);
    assert.equal(config.extra.storeId, store.id);
  }
  assert.notEqual(configs[0], configs[1]);
  const before = await snapshot();
  assert.equal(
    (await post({ action: "delete-cafe", storeId: store.id })).status,
    200,
  );
  for (const kind of related)
    assert.deepEqual(
      await db.list(kind),
      before[kind].filter((row: any) => row.storeId !== store.id),
    );
  assert.deepEqual(
    await db.list("stores"),
    before.stores.filter((row: Store) => row.id !== store.id),
  );
  const kept = { ...owner, tier: "basic" as const };
  delete kept.storeId;
  delete kept.role;
  assert.deepEqual(await db.get("users", owner.id), kept);
  assert.deepEqual(
    (await db.list<User>("users")).filter((u) => u.id !== owner.id),
    before.users.filter((u: User) => u.id !== owner.id),
  );
  // An owner whose last cafe was removed can choose a new account role at sign-in.
  assert.equal((await d.setRole(kept, "owner")).role, "owner");
  assert.equal(
    (await post({ action: "delete-cafe", storeId: store.id })).status,
    404,
  );
});

test("owners, customers and invalid sessions cannot use any cafe management row action", async (t) => {
  const { store, post, snapshot, customerLogin, ownerLogin } = await setup(t);
  const before = await snapshot();
  for (const [token, status] of [
    [ownerLogin.token, 403],
    [customerLogin.token, 403],
    ["invalid-session", 401],
  ] as const)
    for (const action of ["subscription", "build", "delete-cafe"])
      assert.equal(
        (await post({ action, storeId: store.id, tier: "paid" }, token)).status,
        status,
      );
  assert.deepEqual(await snapshot(), before);
});

test("pending card or cash checkouts and reserved vouchers block cafe deletion without changing records", async (t) => {
  const { db, store, post, snapshot } = await setup(t);
  for (const extra of [
    { stripeId: "pending-provider" },
    { payload: { cashPending: true } },
  ]) {
    await db.put("checkouts", {
      id: "pending",
      storeId: store.id,
      status: "pending",
      ...extra,
    });
    const before = await snapshot();
    const response = await post({ action: "delete-cafe", storeId: store.id });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /Resolve pending checkouts/);
    assert.deepEqual(await snapshot(), before);
    await db.delete("checkouts", "pending");
  }
  await db.put("vouchers", {
    id: "reserved",
    storeId: store.id,
    reservedBy: "unfinished",
  });
  const before = await snapshot();
  assert.equal(
    (await post({ action: "delete-cafe", storeId: store.id })).status,
    409,
  );
  assert.deepEqual(await snapshot(), before);
});

test("a failed cafe deletion rolls back all related removals", async (t) => {
  const { db, d, admin, store, snapshot } = await setup(t);
  const before = await snapshot();
  const original = db.delete.bind(db);
  db.delete = async (kind, id) => {
    if (kind === "stores") throw new Error("Simulated storage failure");
    return original(kind, id);
  };
  await assert.rejects(
    d.deleteCafe(admin, store.id),
    /Simulated storage failure/,
  );
  db.delete = original;
  assert.deepEqual(await snapshot(), before);
});

test("deleting one cafe links its owner to their remaining cafe and preserves administrator access", async (t) => {
  const { db, d, owner, store, other, admin, login, post } = await setup(t);
  await db.put("stores", { ...other, ownerId: owner.id });
  assert.equal(
    (await post({ action: "delete-cafe", storeId: store.id })).status,
    200,
  );
  assert.deepEqual(await db.get("users", owner.id), {
    ...owner,
    storeId: other.id,
  });
  const adminOwner = { ...admin, storeId: "admin-cafe" };
  await db.put("users", adminOwner);
  await db.put("stores", {
    ...store,
    id: adminOwner.storeId,
    ownerId: admin.id,
  });
  assert.equal(
    (await post({ action: "delete-cafe", storeId: adminOwner.storeId })).status,
    200,
  );
  const authenticated = (await d.authenticate(login.token))!;
  assert.equal(authenticated.email, admin.email);
  assert.equal(authenticated.storeId, undefined);
  assert.equal(authenticated.role, "admin");
  assert.doesNotThrow(() => d.require(authenticated, ["admin"]));
});
