import { test } from "node:test";
import assert from "node:assert/strict";
import { Domain, type Job } from "../server/domain";
import { Database } from "./support/database";
import {
  passwordRecord,
  passwordMatches,
  recoveryPasswordRecord,
  type PasswordRecord,
  type PasswordResetRecord,
} from "../server/passwords";
import { passwordRecoveryEmail } from "../server/password-recovery-email";
import { PASSWORD_RECOVERY_MESSAGE } from "../src/password-recovery";
import { passwordValid } from "../src/password-policy";
import { processJobs } from "../server/integrations";
import { createApp } from "../server/app";
import type { User } from "../src/types";
const original = "Original1!";
async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = (await db.get<User>("users", "demo-owner"))!,
    customer = (await db.get<User>("users", "demo-customer-user"))!;
  const admin = (await d.localTestingSignIn("marco.arevalo3426@gmail.com"))
    .user;
  for (const user of [owner, customer, admin])
    await db.put("passwords", await passwordRecord(user.id, original));
  return { db, d, owner, customer, admin };
}
const recover = async (d: Domain, user: User) => {
  const result = await d.requestPasswordRecovery(
    " " + user.email.toUpperCase() + " ",
    "https://cafe.example.com/app",
  );
  assert.match(result.developmentEmail!.temporaryPassword, /^[0-9]{7}$/);
  return result.developmentEmail!.temporaryPassword;
};

test("seven-digit recovery credentials are hashed and leave permanent password complexity unchanged", async () => {
  const { password, record } = await recoveryPasswordRecord("customer");
  assert.match(password, /^[0-9]{7}$/);
  assert.equal(record.temporary, true);
  assert.ok(record.recoveryExpiresAt > Date.now());
  assert.ok(await passwordMatches(record, password));
  assert.ok(!JSON.stringify(record).includes(password));
  assert.equal(passwordValid(password), false);
  await assert.rejects(passwordRecord("customer", password), /7–128/);
});

test("all account roles can recover without changing privileges; requests preserve current access until the emailed password is used", async (t) => {
  const { db, d, owner, customer, admin } = await fixture(t);
  for (const user of [owner, customer, admin]) {
    const old = await d.signInWithEmail(user.email, original);
    const before = await db.get("passwords", user.id);
    const password = await recover(d, user);
    assert.deepEqual(await db.get("passwords", user.id), before);
    assert.ok(await d.authenticate(old.token));
    assert.equal(
      (await d.signInWithEmail(user.email, original)).user.id,
      user.id,
    );
    const reset = (await db.get<PasswordResetRecord>(
      "passwordResets",
      user.id,
    ))!;
    assert.equal(reset.email, user.email);
    assert.ok(!JSON.stringify(reset).includes(password));
    const mail = (await db.list<Job>("jobs")).find(
      (job) => job.to === user.email && job.data?.kind === "password-recovery",
    )!;
    assert.equal(mail.data?.sensitive, "true");
    assert.ok(mail.message.includes(password));
    assert.match(mail.message, /30 minutes/);
    assert.match(mail.message, /https:\/\/cafe.example.com\/app\?signin=1/);
    const login = await d.signInWithEmail(user.email, password);
    assert.equal(login.user.role, user.role);
    assert.equal(login.user.storeId, user.storeId);
    assert.equal(await d.authenticate(old.token), null);
    assert.equal(await db.get("passwordResets", user.id), undefined);
    await assert.rejects(
      d.signInWithEmail(user.email, original),
      (error) => (error as Error).message === "Incorrect email or password.",
    );
    assert.equal(
      (await d.signInWithEmail(user.email, password)).user.id,
      user.id,
    );
    assert.deepEqual(await db.get<User>("users", user.id), user);
    const changed = await d.changePassword(user, {
      currentPassword: password,
      password: "Updated2!",
      confirmPassword: "Updated2!",
    });
    assert.equal(await d.authenticate(login.token), null);
    assert.equal((await d.authenticate(changed.token))?.id, user.id);
    const saved = (await db.get<PasswordRecord>("passwords", user.id))!;
    assert.equal(saved.recoveryExpiresAt, undefined);
    await assert.rejects(
      d.signInWithEmail(user.email, password),
      /Incorrect email or password\./,
    );
    assert.equal(
      (await d.signInWithEmail(user.email, "Updated2!")).user.id,
      user.id,
    );
  }
});

test("unknown, guest-only and disabled emails do not receive recovery mail or reveal account existence", async (t) => {
  const { db, d, customer } = await fixture(t);
  const production = new Domain(db, false);
  const beforeUsers = await db.list("users");
  const unknown = await production.requestPasswordRecovery(
    "unknown@example.com",
    "https://cafe.example.com",
  );
  const guest = await d.startGuest("guest@example.com");
  assert.deepEqual(
    await production.requestPasswordRecovery(
      guest.user.email,
      "https://cafe.example.com",
    ),
    unknown,
  );
  await db.put("users", { ...customer, disabled: true });
  assert.deepEqual(
    await production.requestPasswordRecovery(
      customer.email,
      "https://cafe.example.com",
    ),
    unknown,
  );
  assert.equal(
    (await db.list<Job>("jobs")).filter(
      (job) => job.data?.kind === "password-recovery",
    ).length,
    0,
  );
  assert.deepEqual(unknown, { ok: true, message: PASSWORD_RECOVERY_MESSAGE });
  for (const value of ["", null, "bad@example", "a\n@example.com"])
    await assert.rejects(
      production.requestPasswordRecovery(value, "https://cafe.example.com"),
    );
  assert.equal((await db.list("users")).length, beforeUsers.length);
});

test("expired or exhausted pending recovery codes cannot sign in and do not lock the current password", async (t) => {
  const { db, d, customer } = await fixture(t);
  const password = await recover(d, customer);
  const wrong = password === "1000000" ? "1000001" : "1000000";
  for (let attempt = 1; attempt <= 5; attempt++) {
    await assert.rejects(
      d.signInWithEmail(customer.email, wrong),
      /Incorrect email or password\./,
    );
    assert.equal(
      (await db.get<PasswordResetRecord>("passwordResets", customer.id))!
        .attempts,
      attempt,
    );
  }
  await assert.rejects(
    d.signInWithEmail(customer.email, password),
    /Incorrect/,
  );
  assert.equal(
    (await d.signInWithEmail(customer.email, original)).user.id,
    customer.id,
  );
  const reset = (await db.get<PasswordResetRecord>(
    "passwordResets",
    customer.id,
  ))!;
  await db.put("passwordResets", {
    ...reset,
    attempts: 0,
    expires: Date.now() - 1,
  });
  await assert.rejects(
    d.signInWithEmail(customer.email, password),
    /Incorrect/,
  );
  assert.equal(
    (await d.signInWithEmail(customer.email, original)).user.id,
    customer.id,
  );
  await d.cleanup();
  assert.equal(await db.get("passwordResets", customer.id), undefined);
});

test("activated temporary passwords expire and lock after five guesses, while an authenticated customer can set a permanent password", async (t) => {
  const { db, d, customer } = await fixture(t);
  const password = await recover(d, customer);
  const login = await d.signInWithEmail(customer.email, password);
  const wrong = password === "1000000" ? "1000001" : "1000000";
  for (let attempt = 1; attempt <= 5; attempt++)
    await assert.rejects(d.signInWithEmail(customer.email, wrong));
  await assert.rejects(d.signInWithEmail(customer.email, password));
  assert.ok(await d.authenticate(login.token));
  const saved = (await db.get<PasswordRecord>("passwords", customer.id))!;
  await db.put("passwords", {
    ...saved,
    failedAttempts: 0,
    recoveryExpiresAt: Date.now() - 1,
  });
  await assert.rejects(d.signInWithEmail(customer.email, password));
  await d.changePassword(customer, {
    currentPassword: password,
    password: "Changed2!",
    confirmPassword: "Changed2!",
  });
  assert.equal(
    (await d.signInWithEmail(customer.email, "Changed2!")).user.id,
    customer.id,
  );
});

test("resends are limited and superseded mail is redacted without weakening the current password", async (t) => {
  const { db, d, customer } = await fixture(t);
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  await recover(d, customer);
  const first = (await db.list<Job>("jobs")).find(
    (job) => job.data?.kind === "password-recovery",
  )!;
  await d.requestPasswordRecovery(customer.email, "https://cafe.example.com");
  assert.equal(
    (await db.list<Job>("jobs")).filter(
      (job) => job.data?.kind === "password-recovery",
    ).length,
    1,
  );
  for (let n = 0; n < 2; n++) {
    clock += 61000;
    await recover(d, customer);
  }
  const superseded = (await db.get<Job>("jobs", first.id))!;
  assert.ok(superseded.sentAt);
  assert.equal(superseded.html, undefined);
  assert.match(superseded.message, /Content removed/);
  clock += 61000;
  assert.equal(
    (
      await d.requestPasswordRecovery(
        customer.email,
        "https://cafe.example.com",
      )
    ).developmentEmail,
    undefined,
  );
  assert.equal(
    (await db.list<Job>("jobs")).filter(
      (job) => job.data?.kind === "password-recovery",
    ).length,
    3,
  );
  clock += 3600000;
  await recover(d, customer);
  assert.equal((await db.list<any>("passwordRecoveryLimits"))[0].count, 1);
  await processJobs(d);
  for (const job of (await db.list<Job>("jobs")).filter(
    (job) => job.data?.kind === "password-recovery",
  )) {
    assert.ok(job.sentAt);
    assert.equal(job.html, undefined);
    assert.ok(!/Temporary password: [0-9]{7}/.test(job.message));
  }
  assert.equal(
    (await d.signInWithEmail(customer.email, original)).user.id,
    customer.id,
  );
});

test("recovery queue failures roll back challenges and request counters and keep sessions working", async (t) => {
  const { db, d, customer } = await fixture(t);
  const login = await d.signInWithEmail(customer.email, original);
  const saved = await db.get("passwords", customer.id),
    put = db.put.bind(db);
  db.put = (async (kind: string, value: any) => {
    if (kind === "jobs") throw Error("Queue failed");
    return put(kind, value);
  }) as typeof db.put;
  try {
    await assert.rejects(
      d.requestPasswordRecovery(customer.email, "https://cafe.example.com"),
      /Queue failed/,
    );
  } finally {
    db.put = put;
  }
  assert.equal(await db.get("passwordResets", customer.id), undefined);
  assert.equal(await db.get("passwordRecoveryLimits", customer.id), undefined);
  assert.deepEqual(await db.get("passwords", customer.id), saved);
  assert.ok(await d.authenticate(login.token));
});

test("pending business accounts get verification instructions and cannot bypass verification through recovery", async (t) => {
  const { db, d } = await fixture(t);
  const registration = await d.registerBusiness(
    {
      shopName: "New Cafe",
      address: "Sydney NSW 2000",
      ownerName: "New Owner",
      email: "new-owner@example.com",
    },
    "https://cafe.example.com",
  );
  const user = (await db.list<User>("users")).find(
    (user) => user.email === "new-owner@example.com",
  )!;
  const password = await recover(d, user);
  assert.equal(
    (await db.list("businessVerifications")).length,
    2,
    "original verification link stays available",
  );
  const mail = (await db.list<Job>("jobs")).find(
    (job) => job.data?.kind === "password-recovery",
  )!;
  assert.match(mail.message, /business email still needs verification/);
  await assert.rejects(
    d.signInWithEmail(user.email, password),
    /Verify your email/,
  );
  assert.ok(await db.get("passwordResets", user.id));
  const token = new URLSearchParams(
    new URL(registration.verificationUrl).hash.slice(1),
  ).get("verify-business");
  await d.verifyBusinessEmail(token);
  assert.equal(
    (await d.signInWithEmail(user.email, password)).user.role,
    "owner",
  );
});

test("Admin resets and profile password changes supersede pending recovery credentials", async (t) => {
  const { db, d, customer, admin } = await fixture(t);
  await recover(d, customer);
  await d.adminResetPassword(admin, customer.id, "https://cafe.example.com");
  assert.equal(await db.get("passwordResets", customer.id), undefined);
  const resetMail = (await db.list<Job>("jobs")).find(
    (job) => job.data?.kind === "password-reset",
  )!;
  const temporary = /Temporary password: (\S+)/.exec(resetMail.message)![1];
  await db.delete("passwordRecoveryLimits", customer.id);
  await recover(d, customer);
  await d.changePassword(customer, {
    currentPassword: temporary,
    password: "Changed3!",
    confirmPassword: "Changed3!",
  });
  assert.equal(await db.get("passwordResets", customer.id), undefined);
});

test("recovery emails escape user text, include an app sign-in link, and keep the password out of the URL", () => {
  const mail = passwordRecoveryEmail({
    name: "<img src=x>",
    email: "alex@example.com",
    password: "1234567",
    appUrl: "https://cafe.example.com/cafe?ignore=value#private",
  });
  assert.equal(mail.signInUrl, "https://cafe.example.com/cafe?signin=1");
  assert.match(mail.message, /Temporary password: 1234567/);
  assert.ok(mail.html.includes("&lt;img src=x&gt;"));
  assert.ok(!mail.html.includes("<img src=x>"));
  assert.ok(!mail.signInUrl.includes("1234567"));
  assert.match(mail.html, /Sign in to My Local Cafe/);
  assert.throws(() =>
    passwordRecoveryEmail({
      name: "",
      email: "x@example.com",
      password: "1234567",
      appUrl: "javascript:alert(1)",
    }),
  );
});

test("HTTP recovery never returns credentials in production, does not sign the requester in, and is rate limited", async (t) => {
  const { db, d, customer } = await fixture(t);
  const server = createApp(d, {
    production: true,
    origin: "https://cafe.example.com",
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (path: string, body: unknown) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Cafe-Client": "native",
      },
      body: JSON.stringify(body),
    });
  const response = await post("/auth/forgot-password", {
    email: customer.email,
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.deepEqual(await response.json(), {
    ok: true,
    message: PASSWORD_RECOVERY_MESSAGE,
  });
  const unknown = await post("/auth/forgot-password", {
    email: "unknown@example.com",
  });
  assert.deepEqual(await unknown.json(), {
    ok: true,
    message: PASSWORD_RECOVERY_MESSAGE,
  });
  const mail = (await db.list<Job>("jobs")).find(
    (job) => job.data?.kind === "password-recovery",
  )!;
  const password = /Temporary password: (\S+)/.exec(mail.message)![1];
  const wrong = await post("/auth/request", {
    email: customer.email,
    password: "wrong",
  });
  assert.equal(wrong.status, 403);
  assert.deepEqual(await wrong.json(), {
    error: "Incorrect email or password.",
  });
  const login = await post("/auth/request", {
    email: customer.email,
    password,
  });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.id, customer.id);
  for (let n = 0; n < 3; n++)
    assert.equal(
      (await post("/auth/forgot-password", { email: "unknown@example.com" }))
        .status,
      200,
    );
  assert.equal(
    (await post("/auth/forgot-password", { email: customer.email })).status,
    429,
  );
});

test("expired recovery emails are discarded before delivery", async (t) => {
  const { db, d, customer } = await fixture(t);
  await recover(d, customer);
  const job = (await db.list<Job>("jobs")).find(
    (job) => job.data?.kind === "password-recovery",
  )!;
  await db.put("jobs", {
    ...job,
    data: { ...job.data, expiresAt: String(Date.now() - 1) },
  });
  await processJobs(d);
  const discarded = (await db.get<Job>("jobs", job.id))!;
  assert.ok(discarded.sentAt);
  assert.equal(discarded.html, undefined);
  assert.equal(
    discarded.message,
    "Expired password-recovery email. Content removed.",
  );
});
