import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import type { Store, User } from "../src/types";
import { APP_LOGO } from "../src/brand-logo";

const logo =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XWVYAAAAASUVORK5CYII=";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const adminLogin = await d.localTestingSignIn("marevalo@nepgroup.com");
  const admin = adminLogin.user;
  const customerLogin = await d.testingLogin("customer");
  const ownerLogin = await d.testingLogin("owner");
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
  return { db, d, customer, owner, admin, customerLogin, ownerLogin, post };
}

test("Admin saves a default logo for signed-in accounts without changing owner cafe logos", async (t) => {
  const { db, d, customer, owner, admin, post } = await setup(t);
  const store = (await db.get<Store>("stores", owner.storeId!))!;
  const ownLogo = logo.replace("image/png", "image/webp");
  await db.put("stores", { ...store, logo: ownLogo });
  const response = await post({ action: "branding", logo });
  assert.equal(response.status, 200);
  for (const user of [customer, owner, admin])
    assert.equal((await d.bootstrap(user)).appLogo, logo);
  assert.equal((await d.bootstrap(null)).appLogo, logo);
  assert.deepEqual(await db.get("stores", store.id), {
    ...store,
    logo: ownLogo,
  });
  assert.equal((await d.bootstrap(customer)).settings, undefined);
});

test("logo and subscription edits preserve each other's saved settings, and removing an override restores the app logo", async (t) => {
  const { db, d, customer, post } = await setup(t);
  assert.equal((await post({ action: "settings", price: 4500 })).status, 200);
  assert.equal((await post({ action: "branding", logo })).status, 200);
  let settings = (await db.get<any>("settings", "global"))!;
  assert.equal(settings.subscriptionPrice, 4500);
  assert.equal(settings.defaultLogo, logo);
  assert.equal((await post({ action: "settings", price: 5000 })).status, 200);
  settings = (await db.get<any>("settings", "global"))!;
  assert.equal(settings.defaultLogo, logo);
  assert.equal((await post({ action: "branding", logo: "" })).status, 200);
  settings = (await db.get<any>("settings", "global"))!;
  assert.equal(settings.subscriptionPrice, 5000);
  assert.equal(settings.defaultLogo, "");
  assert.equal((await d.bootstrap(customer)).appLogo, APP_LOGO);
});

test("the selected rebrand replaces legacy app branding without overwriting cafe logos or settings", async (t) => {
  const { db, d, customer } = await setup(t);
  const legacy = { id: "global", defaultLogo: logo, subscriptionPrice: 4500 };
  await db.put("settings", legacy);
  assert.equal((await d.bootstrap(null)).appLogo, APP_LOGO);
  assert.equal((await d.bootstrap(customer)).appLogo, APP_LOGO);
  assert.deepEqual(await db.get("settings", "global"), legacy);
});

test("only Admin can change the default app logo", async (t) => {
  const { db, customerLogin, ownerLogin, post } = await setup(t);
  for (const token of [
    customerLogin.token,
    ownerLogin.token,
    "invalid-session",
  ])
    assert.ok(
      [401, 403].includes(
        (await post({ action: "branding", logo }, token)).status,
      ),
    );
  assert.equal(await db.get("settings", "global"), undefined);
});

test("logo uploads reject unsupported formats, remote URLs and oversized payloads without overwriting the current logo", async (t) => {
  const { db, post } = await setup(t);
  await post({ action: "branding", logo });
  for (const value of [
    undefined,
    null,
    123,
    "https://example.com/logo.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "data:image/png;base64,!invalid",
    "data:image/png;base64," + "A".repeat(180000),
  ])
    assert.equal((await post({ action: "branding", logo: value })).status, 400);
  assert.equal((await db.get<any>("settings", "global"))!.defaultLogo, logo);
});
