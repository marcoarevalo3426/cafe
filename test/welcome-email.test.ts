import { test } from "node:test";
import assert from "node:assert/strict";
import { welcomeEmail } from "../server/welcome-email";
import { APP_NAME } from "../src/brand";
import { Domain, type Job, type Checkout } from "../server/domain";
import { Database } from "./support/database";
import type { User } from "../src/types";
import type { PasswordRecord } from "../server/passwords";

test("welcome email includes sign-in details, a working sign-in link, gift, sharing and coffee reward benefits", () => {
  const email = welcomeEmail(
    { name: "Alex", email: "alex@example.com" },
    "https://cafe.example.com/cafe",
  );
  assert.equal(email.subject, `Welcome to ${APP_NAME}`);
  for (const content of [email.html, email.message]) {
    assert.ok(content.includes("Alex"));
    assert.ok(content.includes("alex@example.com"));
    assert.ok(content.includes("https://cafe.example.com/cafe?signin=1"));
    assert.match(content, /password you just created/);
    assert.match(content, /vouchers as a gift/);
    assert.match(content, /friend or colleagues/);
    assert.match(
      content,
      /Earn coffee stamps with eligible purchases towards a free coffee/,
    );
  }
  assert.match(email.html, /role="presentation"/);
  assert.match(email.html, /background:#000;color:#fff/);
  assert.match(email.message, /never include your password in emails/);
  const escaped = welcomeEmail(
    { name: '<img src=x onerror="oops">', email: "o'neil@example.com" },
    "https://cafe.example.com/?discard=this#private",
  );
  assert.ok(!escaped.html.includes("<img src=x"));
  assert.ok(escaped.html.includes("&lt;img"));
  assert.ok(escaped.html.includes("o&#39;neil@example.com"));
  assert.ok(!escaped.message.includes("discard=this"));
  assert.ok(!escaped.message.includes("#private"));
  for (const url of [
    "javascript:alert(1)",
    "http://remote.example.com",
    "https://user:secret@cafe.example.com",
  ])
    assert.throws(() => welcomeEmail({ email: "a@example.com" }, url));
  assert.ok(
    welcomeEmail(
      { email: "a@example.com" },
      "http://localhost:8080",
    ).message.includes("http://localhost:8080/?signin=1"),
  );
});

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const guest = await d.startGuest("welcome-customer@example.com");
  const draft = await d.generateDraft(guest.user, {
    storeId: "demo-cafe",
    quantity: 1,
    amount: 1000,
    month: 12,
    year: new Date().getUTCFullYear() + 1,
  });
  const checkout = await d.newCheckout(
    guest.user,
    "vouchers",
    draft.store,
    { ...draft.payload, cashPending: true },
    draft.total,
    "welcome-cash-order",
  );
  return { db, d, guest, checkout };
}

test("password registration queues exactly one welcome email with no password, hash or session token", async (t) => {
  const { db, d, guest } = await fixture(t);
  const password = "Private1!welcome-password";
  const account = await d.registerGuest(
    guest.user,
    password,
    "https://cafe.example.com/cafe",
  );
  const jobs = (await db.list<Job>("jobs")).filter(
    (j) => j.data?.kind === "account-welcome",
  );
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].to, guest.user.email);
  assert.equal(jobs[0].subject, `Welcome to ${APP_NAME}`);
  assert.ok(jobs[0].html);
  const credentials = (await db.get<PasswordRecord>(
    "passwords",
    account.user.id,
  ))!;
  const serialized = JSON.stringify(jobs[0]);
  for (const secret of [
    password,
    credentials.hash,
    credentials.salt,
    account.token,
  ])
    assert.ok(!serialized.includes(secret));
  assert.ok(jobs[0].html!.includes("https://cafe.example.com/cafe?signin=1"));
  await assert.rejects(
    d.registerGuest(guest.user, password, "https://cafe.example.com"),
  );
  assert.equal(
    (await db.list<Job>("jobs")).filter(
      (j) => j.data?.kind === "account-welcome",
    ).length,
    1,
  );
});

test("failure to persist the welcome job rolls back account creation and keeps the guest order available for retry", async (t) => {
  const { db, d, guest, checkout } = await fixture(t);
  const put = db.put.bind(db);
  db.put = (async (kind: string, value: any) => {
    if (kind === "jobs" && value.data?.kind === "account-welcome")
      throw new Error("Outbox write failed");
    return put(kind, value);
  }) as typeof db.put;
  await assert.rejects(
    d.registerGuest(
      guest.user,
      "Private1!retry-password",
      "https://cafe.example.com",
    ),
    /Outbox write failed/,
  );
  db.put = put;
  assert.ok(await d.authenticate(guest.token));
  assert.equal(
    (await db.list<User>("users")).some((u) => u.email === guest.user.email),
    false,
  );
  assert.equal((await db.list("passwords")).length, 0);
  assert.equal(
    (await db.get<Checkout>("checkouts", checkout.id))!.userId,
    guest.user.id,
  );
  assert.equal(
    (await db.list<Job>("jobs")).filter(
      (j) => j.data?.kind === "account-welcome",
    ).length,
    0,
  );
  await d.registerGuest(
    guest.user,
    "Private1!retry-password",
    "https://cafe.example.com",
  );
  assert.equal(
    (await db.list<Job>("jobs")).filter(
      (j) => j.data?.kind === "account-welcome",
    ).length,
    1,
  );
});
