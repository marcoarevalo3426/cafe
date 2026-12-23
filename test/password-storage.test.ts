import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import {
  passwordRecord,
  passwordMatches,
  passwordNeedsUpgrade,
  recoveryPasswordRecord,
  type PasswordRecord,
} from "../server/passwords";
import type { User } from "../src/types";

const derive = promisify(scrypt);
const password = "LegacyTest7!";
async function legacy(id: string, value = password): Promise<PasswordRecord> {
  const salt = randomBytes(16).toString("hex");
  return {
    id,
    salt,
    hash: ((await derive(value, salt, 64)) as Buffer).toString("hex"),
  };
}

test("new passwords and temporary recovery credentials use independently salted versioned scrypt hashes", async () => {
  const first = await passwordRecord("a", password),
    second = await passwordRecord("b", password);
  assert.equal(first.algorithm, "scrypt");
  assert.equal(first.version, 2);
  assert.equal(passwordNeedsUpgrade(first), false);
  assert.notEqual(first.salt, second.salt);
  assert.notEqual(first.hash, second.hash);
  assert.match(first.salt, /^[a-f0-9]{32}$/);
  assert.match(first.hash, /^[a-f0-9]{128}$/);
  assert.equal(await passwordMatches(first, password), true);
  assert.equal(await passwordMatches(first, "Wrong7!"), false);
  const expected = await new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      first.salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
  assert.equal(first.hash, expected.toString("hex"));
  assert.ok(!JSON.stringify(first).includes(password));
  const temporary = await recoveryPasswordRecord("a");
  assert.equal(temporary.record.version, 2);
  assert.equal(
    await passwordMatches(temporary.record, temporary.password),
    true,
  );
  assert.ok(!JSON.stringify(temporary.record).includes(temporary.password));
});

test("legacy admin, customer and owner hashes upgrade only after a successful sign-in without changing passwords or accounts", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const admin = (await d.localTestingSignIn("marco.arevalo3426@gmail.com"))
    .user;
  const customer = (await db.get<User>("users", "demo-customer-user"))!,
    owner = (await db.get<User>("users", "demo-owner"))!;
  for (const user of [admin, customer, owner]) {
    const original = await legacy(user.id);
    await db.put("passwords", original);
    assert.equal(await passwordMatches(original, password), true);
    await assert.rejects(d.signInWithEmail(user.email, "Wrong7!"));
    assert.deepEqual(await db.get("passwords", user.id), original);
    const login = await d.signInWithEmail(
      user.email,
      password,
      user.role === "admin" ? "admin" : "main",
    );
    assert.equal(login.user.id, user.id);
    assert.equal(login.user.role, user.role);
    const upgraded = (await db.get<PasswordRecord>("passwords", user.id))!;
    assert.equal(upgraded.version, 2);
    assert.notEqual(upgraded.salt, original.salt);
    assert.notEqual(upgraded.hash, original.hash);
    assert.equal(await passwordMatches(upgraded, password), true);
    assert.deepEqual(await db.get("users", user.id), user);
    assert.equal((await d.authenticate(login.token))?.id, user.id);
  }
});

test("legacy temporary-password upgrades retain expiry and attempt limits, and malformed/unknown hash formats fail closed", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const user = (await db.get<User>("users", "demo-customer-user"))!;
  const original = {
    ...(await legacy(user.id, "1234567")),
    temporary: true,
    recoveryExpiresAt: Date.now() + 600000,
    failedAttempts: 1,
  };
  await db.put("passwords", original);
  await d.signInWithEmail(user.email, "1234567", "main");
  const upgraded = (await db.get<PasswordRecord>("passwords", user.id))!;
  assert.equal(upgraded.version, 2);
  assert.equal(upgraded.temporary, true);
  assert.equal(upgraded.recoveryExpiresAt, original.recoveryExpiresAt);
  assert.equal(upgraded.failedAttempts, 1);
  for (const patch of [
    { hash: "invalid" },
    { salt: "invalid" },
    { version: 999 },
    { algorithm: "unknown" },
    { version: 2, algorithm: undefined },
  ])
    assert.equal(
      await passwordMatches(
        { ...upgraded, ...patch } as PasswordRecord,
        "1234567",
      ),
      false,
    );
  await db.put("passwords", { ...upgraded, recoveryExpiresAt: Date.now() - 1 });
  await assert.rejects(d.signInWithEmail(user.email, "1234567"));
});
