import { test } from "node:test";
import { passwordLoginFixture } from "./support/auth";
import assert from "node:assert/strict";
import { Domain, digest, admins } from "../server/domain";
import { Database } from "./support/database";
import { createApp } from "../server/app";
import type { Session } from "../server/storage";
import type { User } from "../src/types";

test("sign-in uses saved roles immediately and no longer publishes account choices", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  for (const address of admins) {
    const otp = await d.requestCode(address);
    const verified = await d.verify(address, otp.developmentCode);
    assert.equal(verified.user.role, "admin");
    assert.equal((await d.authenticate(verified.token))!.role, "admin");
    const session = (await db.get<Session>(
      "sessions",
      digest(verified.token),
    ))!;
    assert.equal("activeRole" in session, false);
    const initial = await d.bootstrap(verified.user);
    assert.equal("accountRoles" in initial, false);
    assert.ok(initial.users);
    await assert.rejects(d.setRole(verified.user, "owner"), /already set/);
    assert.equal((await passwordLoginFixture(d, address)).user.role, "admin");
  }
  for (const role of ["owner", "customer"] as const) {
    const local = await d.testingLogin(role);
    assert.equal(
      (await passwordLoginFixture(d, local.user.email)).user.role,
      role,
    );
    assert.equal(
      (await d.localExistingSignIn(local.user.email))!.user.role,
      role,
    );
    await assert.rejects(
      d.setRole(local.user, role === "owner" ? "customer" : "owner"),
      /already set/,
    );
  }
});

test("old session role overrides are ignored and administrator edits apply to existing sessions", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const admin = await d.localTestingSignIn("marevalo@nepgroup.com");
  const customer = await d.testingLogin("customer");
  for (const [login, override] of [
    [admin, "customer"],
    [customer, "admin"],
  ] as const) {
    const session = (await db.get<Session>("sessions", digest(login.token)))!;
    await db.put("sessions", { ...session, activeRole: override });
    assert.equal((await d.authenticate(login.token))!.role, login.user.role);
  }
  const cafe = (await db.list<any>("stores"))[0];
  await db.put<User>("users", {
    ...admin.user,
    role: "owner",
    storeId: cafe.id,
  });
  assert.equal((await d.authenticate(admin.token))!.role, "owner");
  assert.equal(
    (await passwordLoginFixture(d, admin.user.email)).user.role,
    "owner",
  );
  await db.put<User>("users", { ...admin.user, role: "customer" });
  const changed = (await d.authenticate(admin.token))!;
  assert.equal(changed.role, "customer");
  assert.throws(() => d.require(changed, ["admin"]));
  assert.equal((await d.bootstrap(changed)).users, undefined);
  await db.put<User>("users", { ...customer.user, role: "admin" });
  assert.equal((await d.authenticate(customer.token))!.role, undefined);
  await db.put<User>("users", { ...admin.user, disabled: true });
  assert.equal(await d.authenticate(admin.token), null);
});

test("signup role selection is one-time, rejects Admin and concurrent requests cannot create duplicate cafes", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  const login = await passwordLoginFixture(d, "new-owner@example.com");
  assert.equal(login.user.role, undefined);
  await assert.rejects(d.setRole(login.user, "admin"), /valid role/);
  const choices = await Promise.allSettled([
    d.setRole(login.user, "owner"),
    d.setRole(login.user, "customer"),
  ]);
  assert.equal(
    choices.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal((await db.list("stores")).length, 1);
  const current = (await d.authenticate(login.token))!;
  assert.equal(current.role, "owner");
  await assert.rejects(d.setRole(current, "customer"), /already set/);
  const legacy = await db.put<User>("users", {
    ...current,
    id: "legacy-admin",
    email: "marevalo@nepgroup.com",
    role: undefined,
  });
  const direct = await passwordLoginFixture(d, legacy.email);
  assert.equal(direct.user.role, "admin");
  await assert.rejects(d.setRole(legacy, "owner"), /already set/);
});

test("HTTP role endpoint only sets an initial account role and rejects switching for all existing roles", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (token: string, role: string) =>
    fetch(base + "/auth/role", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ role }),
    });
  const sessions = [
    await d.testingLogin("owner"),
    await d.testingLogin("customer"),
    await d.localTestingSignIn("marco.arevalo3426@gmail.com"),
  ];
  const before = {
    users: await db.list("users"),
    stores: await db.list("stores"),
  };
  for (const session of sessions) {
    for (const role of ["owner", "customer", "admin"])
      assert.equal((await post(session.token, role)).status, 409);
    const bootstrap = await (
      await fetch(
        base +
          (session.user.role === "admin" ? "/admin/bootstrap" : "/bootstrap"),
        {
          headers: { Authorization: `Bearer ${session.token}` },
        },
      )
    ).json();
    assert.equal(bootstrap.user.role, session.user.role);
    assert.equal(bootstrap.accountRoles, undefined);
  }
  assert.deepEqual(
    { users: await db.list("users"), stores: await db.list("stores") },
    before,
  );
  assert.equal((await post("invalid", "owner")).status, 401);
  const signup = await passwordLoginFixture(d, "new-customer@example.com");
  assert.equal((await post(signup.token, "customer")).status, 200);
  assert.equal((await post(signup.token, "owner")).status, 409);
});
