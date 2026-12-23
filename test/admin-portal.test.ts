import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Domain, type Job } from "../server/domain";
import { createApp } from "../server/app";
import { passwordRecord } from "../server/passwords";
import { Database } from "./support/database";
import type { User } from "../src/types";

const password = "PortalTest7!";
const origin = "https://cafe.example.com";
const adminOrigin = "https://admin.example.com";
const alternateOrigin = "https://old-main.amplifyapp.com";
async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const admin = (await d.localTestingSignIn("marco.arevalo3426@gmail.com"))
    .user;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  for (const user of [admin, owner, customer])
    await db.put("passwords", await passwordRecord(user.id, password));
  const server = createApp(d, {
    production: true,
    origin,
    adminOrigin,
    alternateOrigin,
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((e) => (e ? reject(e) : resolve())),
    );
  });
  const address = server.address() as { port: number };
  const request = (
    path: string,
    body?: unknown,
    cookie = "",
    site = adminOrigin,
  ) =>
    fetch(`http://127.0.0.1:${address.port}/api${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Origin: site,
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { db, d, admin, owner, customer, request };
}

test("admin portal uses existing password authentication and denies non-admins without creating a session", async (t) => {
  const { db, admin, owner, customer, request } = await fixture(t);
  const anonymous = await request("/admin/bootstrap");
  assert.equal(anonymous.status, 200);
  const empty = await anonymous.json();
  assert.equal(empty.user, null);
  assert.deepEqual(empty.stores, []);
  assert.equal(empty.users, undefined);
  for (const email of [
    admin.email,
    owner.email,
    customer.email,
    "missing@example.invalid",
  ]) {
    const sessions = (await db.list("sessions")).length;
    const response = await request("/admin/auth/request", {
      email,
      password: email === admin.email ? "Wrong7!" : password,
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal((await db.list("sessions")).length, sessions);
  }
  const login = await request("/admin/auth/request", {
    email: admin.email.toUpperCase(),
    password,
  });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.id, admin.id);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  assert.match(login.headers.get("set-cookie")!, /HttpOnly/);
  assert.match(login.headers.get("set-cookie")!, /Secure/);
  assert.equal(
    (await (await request("/admin/bootstrap", undefined, cookie)).json()).user
      .role,
    "admin",
  );
  assert.equal(
    (await request("/admin", { action: "settings", price: 3100 }, cookie))
      .status,
    200,
  );
  const main = await (
    await request("/bootstrap", undefined, cookie, origin)
  ).json();
  assert.equal(main.user, null);
  assert.equal(main.users, undefined);
  assert.equal(main.settings, undefined);
  const adminData = await (
    await request("/admin/bootstrap", undefined, cookie)
  ).json();
  assert.equal(adminData.settings.subscriptionPrice, 3100);
  assert.deepEqual(
    main.stores.map((store: { id: string }) => store.id),
    adminData.stores.map((store: { id: string }) => store.id),
  );
  const sessions = (await db.list("sessions")).length;
  const publicLogin = await request(
    "/auth/request",
    { email: admin.email, password },
    "",
    origin,
  );
  assert.equal(publicLogin.status, 403);
  assert.equal(publicLogin.headers.get("set-cookie"), null);
  assert.equal((await db.list("sessions")).length, sessions);
  assert.equal(
    (await db.get<{ subscriptionPrice: number }>("settings", "global"))
      ?.subscriptionPrice,
    3100,
  );
  await request("/auth/logout", {}, cookie);
  assert.equal(
    (await (await request("/admin/bootstrap", undefined, cookie)).json()).user,
    null,
  );
});

test("admin data requires admin role even with a valid customer/owner session, and origins remain restricted", async (t) => {
  const { owner, customer, request } = await fixture(t);
  for (const user of [owner, customer]) {
    const login = await request(
      "/auth/request",
      { email: user.email, password },
      "",
      origin,
    );
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    assert.equal(
      (await request("/admin/bootstrap", undefined, cookie)).status,
      403,
    );
    assert.equal(
      (await request("/admin", { action: "settings", price: 1 }, cookie))
        .status,
      403,
    );
  }
  assert.equal(
    (
      await request(
        "/admin/bootstrap",
        undefined,
        "",
        "https://untrusted.example.com",
      )
    ).status,
    403,
  );
  const legacy = await request("/bootstrap", undefined, "", alternateOrigin);
  assert.equal(legacy.status, 200);
  assert.equal(
    legacy.headers.get("Access-Control-Allow-Origin"),
    alternateOrigin,
  );
  const response = await request("/admin/bootstrap");
  assert.equal(
    response.headers.get("Access-Control-Allow-Origin"),
    adminOrigin,
  );
});

test("admin password recovery emails point back to the admin site and work with the same account", async (t) => {
  const { d, db, admin, owner, request } = await fixture(t);
  const mainAttempt = await request(
    "/auth/forgot-password",
    { email: admin.email },
    "",
    origin,
  );
  assert.equal(mainAttempt.status, 200);
  const ownerAttempt = await request("/admin/auth/forgot-password", {
    email: owner.email,
  });
  assert.equal(ownerAttempt.status, 200);
  assert.equal((await db.list("passwordResets")).length, 0);
  assert.equal((await db.list("jobs")).length, 0);
  const response = await request("/admin/auth/forgot-password", {
    email: admin.email,
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).developmentEmail, undefined);
  const job = (await db.list<Job>("jobs")).find(
    (job) => job.to === admin.email && job.data?.kind === "password-recovery",
  )!;
  assert.ok(job.message.includes(adminOrigin + "/?signin=1"));
  assert.ok(!job.message.includes(origin + "/?signin=1"));
  const result = await d.signInWithEmail(admin.email, password, "admin");
  assert.equal(result.user.id, admin.id);
});
