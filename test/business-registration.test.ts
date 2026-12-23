import { test } from "node:test";
import assert from "node:assert/strict";
import { Domain, digest, type Job } from "../server/domain";
import { Database } from "./support/database";
import {
  passwordRecord,
  passwordMatches,
  temporaryPassword,
  type PasswordRecord,
} from "../server/passwords";
import { passwordValid } from "../src/password-policy";
import { processJobs } from "../server/integrations";
import { createApp } from "../server/app";
import type { User, Store } from "../src/types";
import { APP_NAME } from "../src/brand";
import {
  accountAccessEmail,
  accountLinks,
} from "../server/account-access-email";

const business = {
  shopName: "A & B <Cafe>",
  address: "12 Market Street, Sydney NSW 2000",
  ownerName: "New <Owner>",
  email: " NEW.OWNER@EXAMPLE.COM ",
};
const strong = "Sample1!";
async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const admin = await d.localTestingSignIn("marco.arevalo3426@gmail.com");
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  return { db, d, admin, owner, customer };
}
const tokenFrom = (url: string) =>
  new URLSearchParams(new URL(url).hash.slice(1)).get("verify-business")!;

test("password policy accepts seven characters with a digit and symbol, and generated temporary passwords are exactly seven characters", async () => {
  for (const value of ["short1!", "Valid12!Long"])
    assert.equal(passwordValid(value), true);
  for (const value of [
    "short!",
    "letters",
    "1234567",
    "abcdef1",
    "abcdef!",
    "abcde1 ",
    "a".repeat(129) + "1!",
    null,
  ]) {
    assert.equal(passwordValid(value), false);
    await assert.rejects(passwordRecord("id", value), /7–128/);
  }
  const generated = new Set(Array.from({ length: 100 }, temporaryPassword));
  assert.equal(generated.size, 100);
  for (const value of generated) {
    assert.equal(value.length, 7);
    assert.equal(passwordValid(value), true);
    assert.equal((value.match(/[0-9]/g) ?? []).length, 1);
    assert.equal((value.match(/[^A-Za-z0-9]/g) ?? []).length, 1);
  }
});
test("business registration creates a pending cafe and owner, emails credentials, blocks sign-in until single-use verification and preserves account role", async (t) => {
  const { db, d } = await fixture(t);
  const result = await d.registerBusiness(
    business,
    "https://cafe.example.com/cafe",
  );
  const user = (await db.list<User>("users")).find(
    (u) => u.email === "new.owner@example.com",
  )!;
  const store = (await db.get<Store>("stores", user.storeId!))!;
  assert.equal(user.role, "owner");
  assert.equal(user.name, business.ownerName);
  assert.equal(store.name, business.shopName);
  assert.equal(store.ownerId, user.id);
  assert.equal(store.registrationPending, true);
  assert.equal(
    (await d.bootstrap(null)).stores.some((s) => s.id === store.id),
    false,
  );
  assert.equal(result.temporaryPassword.length, 7);
  const credentials = (await db.get<PasswordRecord>("passwords", user.id))!;
  assert.ok(await passwordMatches(credentials, result.temporaryPassword));
  assert.ok(!JSON.stringify(credentials).includes(result.temporaryPassword));
  const token = tokenFrom(result.verificationUrl);
  assert.equal(new URL(result.verificationUrl).pathname, "/cafe");
  assert.ok(await db.get("businessVerifications", digest(token)));
  assert.equal(await db.get("businessVerifications", token), undefined);
  const mail = (await db.list<Job>("jobs")).find(
    (j) => j.data?.kind === "business-registration",
  )!;
  assert.equal(mail.to, user.email);
  assert.equal(mail.subject, `Thank you for registering with ${APP_NAME}`);
  assert.ok(mail.message.includes(result.temporaryPassword));
  assert.ok(mail.message.includes(result.verificationUrl));
  assert.ok(mail.message.includes(`Shop name: ${business.shopName}`));
  assert.ok(mail.message.includes(`Shop address: ${business.address}`));
  assert.ok(mail.message.includes(`Owner name: ${business.ownerName}`));
  assert.ok(mail.message.includes(`Email address: ${user.email}`));
  assert.ok(mail.html?.includes("Activate email address"));
  assert.ok(mail.html?.includes("before you can sign in"));
  assert.ok(mail.html?.includes("A &amp; B &lt;Cafe&gt;"));
  assert.ok(mail.html?.includes(business.address));
  assert.equal(mail.attachments?.length, 1);
  assert.equal(mail.attachments?.[0].cid, "my-local-cafe-logo");
  assert.ok(mail.html?.includes(`cid:${mail.attachments![0].cid}`));
  assert.ok(
    mail.html?.includes("New &lt;Owner&gt;") &&
      !mail.html?.includes("New <Owner>"),
  );
  await assert.rejects(
    d.signInWithEmail(user.email, result.temporaryPassword),
    /Verify your email/,
  );
  await assert.rejects(d.localExistingSignIn(user.email), /Verify your email/);
  assert.deepEqual(await d.verifyBusinessEmail(token), { email: user.email });
  const login = await d.signInWithEmail(user.email, result.temporaryPassword);
  assert.equal(login.user.role, "owner");
  assert.equal((await d.authenticate(login.token))?.id, user.id);
  assert.equal(
    (await db.get<Store>("stores", store.id))!.registrationPending,
    false,
  );
  assert.ok((await d.bootstrap(null)).stores.some((s) => s.id === store.id));
  await assert.rejects(d.verifyBusinessEmail(token), /already been used/);
});

test("business confirmation uses the configured production domain, escapes all submitted details and includes an activation-link fallback", () => {
  const url = accountLinks("https://mylocalcafe.online/", "a".repeat(64));
  const mail = accountAccessEmail({
    name: 'Owner <script>alert("name")</script>',
    email: "owner@example.invalid",
    password: "Test7!A",
    appUrl: "https://mylocalcafe.online/",
    verificationUrl: url,
    shopName: 'Cafe "One" & Two',
    shopAddress: "12 <Market> Street\nMelbourne VIC 3000",
  });
  assert.equal(new URL(url).origin, "https://mylocalcafe.online");
  assert.equal(new URL(url).search, "");
  assert.equal(tokenFrom(url), "a".repeat(64));
  assert.ok(!url.includes("Test7!A"));
  assert.ok(mail.html.includes("&lt;script&gt;"));
  assert.ok(!mail.html.includes("<script>"));
  assert.ok(mail.html.includes("Cafe &quot;One&quot; &amp; Two"));
  assert.ok(mail.html.includes("12 &lt;Market&gt; Street"));
  assert.equal(mail.html.split(`href="${url}"`).length - 1, 2);
  assert.ok(mail.html.includes("10-second countdown"));
  assert.ok(mail.message.includes("Temporary password: Test7!A"));
  assert.ok(mail.attachments?.[0].content);
});
test("registration rejects incomplete data and concurrent duplicate emails without altering existing accounts; expired or mismatched verification fails", async (t) => {
  const { db, d, owner } = await fixture(t);
  await assert.rejects(
    d.registerBusiness(
      { ...business, email: owner.email },
      "https://cafe.example.com",
    ),
    /already uses/,
  );
  assert.deepEqual(await db.get<User>("users", owner.id), owner);
  for (const patch of [
    { shopName: "" },
    { address: "" },
    { ownerName: "" },
    { email: "bad" },
  ])
    await assert.rejects(
      d.registerBusiness({ ...business, ...patch }, "https://cafe.example.com"),
    );
  const results = await Promise.allSettled([
    d.registerBusiness(business, "https://cafe.example.com"),
    d.registerBusiness(business, "https://cafe.example.com"),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    (await db.list<User>("users")).filter(
      (u) => u.email === "new.owner@example.com",
    ).length,
    1,
  );
  const token = (await db.list<any>("businessVerifications"))[0];
  await db.put("businessVerifications", { ...token, expires: 0 });
  const success = results.find(
    (r): r is PromiseFulfilledResult<any> => r.status === "fulfilled",
  )!;
  await assert.rejects(
    d.verifyBusinessEmail(tokenFrom(success.value.verificationUrl)),
    /expired/,
  );
  await assert.rejects(d.verifyBusinessEmail("bad"), /invalid/);
});
test("password changes require the current password, enforce confirmation and complexity, and replace all existing sessions atomically", async (t) => {
  const { db, d, owner } = await fixture(t);
  await db.put("passwords", await passwordRecord(owner.id, strong));
  const first = await d.signInWithEmail(owner.email, strong);
  const second = await d.signInWithEmail(owner.email, strong);
  await assert.rejects(
    d.changePassword(owner, {
      currentPassword: "wrong",
      password: "Updated2!",
      confirmPassword: "Updated2!",
    }),
    /current password/,
  );
  await assert.rejects(
    d.changePassword(owner, {
      currentPassword: strong,
      password: "Updated2!",
      confirmPassword: "Mismatch3!",
    }),
    /do not match/,
  );
  await assert.rejects(
    d.changePassword(owner, {
      currentPassword: strong,
      password: "nocomplexity",
      confirmPassword: "nocomplexity",
    }),
    /7–128/,
  );
  assert.ok(await d.authenticate(first.token));
  const changed = await d.changePassword(owner, {
    currentPassword: strong,
    password: "Updated2!",
    confirmPassword: "Updated2!",
    id: "other-user",
  });
  assert.equal(await d.authenticate(first.token), null);
  assert.equal(await d.authenticate(second.token), null);
  assert.equal((await d.authenticate(changed.token))?.id, owner.id);
  await assert.rejects(d.signInWithEmail(owner.email, strong), /Incorrect/);
  assert.equal(
    (await d.signInWithEmail(owner.email, "Updated2!")).user.id,
    owner.id,
  );
});
test("Admin resets email seven-character temporary passwords, revoke sessions, preserve roles and rollback if email queuing fails", async (t) => {
  const { db, d, admin, owner, customer } = await fixture(t);
  await db.put("passwords", await passwordRecord(owner.id, strong));
  const old = await d.signInWithEmail(owner.email, strong);
  await assert.rejects(
    d.adminResetPassword(customer, owner.id, "https://cafe.example.com"),
    /access/,
  );
  await d.adminResetPassword(admin.user, owner.id, "https://cafe.example.com");
  assert.equal(await d.authenticate(old.token), null);
  const mail = (await db.list<Job>("jobs")).find(
    (j) => j.data?.kind === "password-reset",
  )!;
  const password = /Temporary password: (\S+)/.exec(mail.message)![1];
  assert.equal(mail.to, owner.email);
  assert.equal(password.length, 7);
  assert.ok(passwordValid(password));
  assert.equal(
    (await d.signInWithEmail(owner.email, password)).user.role,
    owner.role,
  );
  const before = await db.get("passwords", owner.id),
    put = db.put.bind(db);
  db.put = (async (kind: string, value: any) => {
    if (kind === "jobs") throw new Error("Queue failed");
    return put(kind, value);
  }) as typeof db.put;
  try {
    await assert.rejects(
      d.adminResetPassword(admin.user, owner.id, "https://cafe.example.com"),
      /Queue failed/,
    );
  } finally {
    db.put = put;
  }
  assert.deepEqual(await db.get("passwords", owner.id), before);
  await processJobs(d);
  const delivered = (await db.get<Job>("jobs", mail.id))!;
  assert.ok(delivered.sentAt);
  assert.equal(delivered.html, undefined);
  assert.ok(!delivered.message.includes(password));
});
test("HTTP registration never exposes temporary passwords or verification tokens outside local testing and password login has no email-only or OTP bypass", async (t) => {
  const { db } = await fixture(t);
  const d = new Domain(db, false);
  const server = createApp(d, {
    production: true,
    origin: "https://cafe.example.com",
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (path: string, body: any) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Cafe-Client": "native",
      },
      body: JSON.stringify(body),
    });
  const response = await post("/business/register", business);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result, { ok: true, email: "new.owner@example.com" });
  const mail = (await db.list<Job>("jobs")).find(
    (j) => j.data?.kind === "business-registration",
  )!;
  const password = /Temporary password: (\S+)/.exec(mail.message)![1];
  const verificationUrl = /Activate email address: (\S+)/.exec(
    mail.message,
  )![1];
  assert.equal(
    (await post("/auth/request", { email: result.email, password })).status,
    403,
  );
  assert.equal(
    (await post("/auth/verify", { email: result.email, code: "123456" }))
      .status,
    410,
  );
  assert.equal(
    (await post("/business/verify", { token: tokenFrom(verificationUrl) }))
      .status,
    200,
  );
  assert.equal(
    (await post("/auth/request", { email: result.email })).status,
    403,
  );
  const login = await post("/auth/request", { email: result.email, password });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.role, "owner");
  assert.equal(
    (
      await post("/auth/request", {
        email: "unknown@example.com",
        password: strong,
        skipVerification: true,
      })
    ).status,
    403,
  );
});

test("resetting an unverified business replaces its link and password without bypassing verification or sending stale credentials", async (t) => {
  const { db, d, admin } = await fixture(t);
  const first = await d.registerBusiness(business, "https://cafe.example.com");
  const user = (await db.list<User>("users")).find(
    (u) => u.email === first.email,
  )!;
  await d.adminResetPassword(admin.user, user.id, "https://cafe.example.com");
  const jobs = (await db.list<Job>("jobs")).filter((j) => j.to === user.email);
  assert.equal(jobs.filter((j) => !j.sentAt).length, 1);
  assert.ok(jobs.find((j) => j.sentAt)?.message.includes("Superseded"));
  const latest = jobs.find((j) => !j.sentAt)!;
  const password = /Temporary password: (\S+)/.exec(latest.message)![1];
  const url = /Activate email address: (\S+)/.exec(latest.message)![1];
  await assert.rejects(
    d.verifyBusinessEmail(tokenFrom(first.verificationUrl)),
    /invalid/,
  );
  await assert.rejects(
    d.signInWithEmail(user.email, password),
    /Verify your email/,
  );
  await d.verifyBusinessEmail(tokenFrom(url));
  await assert.rejects(
    d.signInWithEmail(user.email, first.temporaryPassword),
    /Incorrect/,
  );
  assert.equal(
    (await d.signInWithEmail(user.email, password)).user.id,
    user.id,
  );
});
test("failure to queue the registration email rolls back the cafe, owner, credentials and verification record", async (t) => {
  const { db, d } = await fixture(t);
  const kinds = [
    "users",
    "stores",
    "passwords",
    "businessVerifications",
    "jobs",
  ];
  const before = await Promise.all(kinds.map((k) => db.list(k)));
  const put = db.put.bind(db);
  db.put = (async (kind: string, value: any) => {
    if (kind === "jobs") throw new Error("Queue failed");
    return put(kind, value);
  }) as typeof db.put;
  try {
    await assert.rejects(
      d.registerBusiness(business, "https://cafe.example.com"),
      /Queue failed/,
    );
  } finally {
    db.put = put;
  }
  assert.deepEqual(await Promise.all(kinds.map((k) => db.list(k))), before);
});
test("HTTP password reset enforces the signed-in Admin role", async (t) => {
  const { db, d, admin } = await fixture(t);
  const ownerLogin = await d.testingLogin("owner"),
    customer = await d.testingLogin("customer");
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const reset = (token: string) =>
    fetch(base + "/admin/accounts/reset-password", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ id: customer.user.id }),
    });
  assert.equal((await reset(ownerLogin.token)).status, 403);
  assert.equal((await reset("invalid")).status, 401);
  const response = await reset(admin.token);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(await d.authenticate(customer.token), null);
  assert.ok(
    (await db.list<Job>("jobs")).some((j) => j.data?.kind === "password-reset"),
  );
});
