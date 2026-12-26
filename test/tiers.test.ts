import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import sharp from "sharp";
import { randomBytes } from "node:crypto";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import { prepareMenuImage } from "../server/menu-image";
import {
  DEFAULT_TIER_PLANS,
  MENU_IMAGE_STORED_BYTES,
  normalizeTier,
} from "../src/tiers";
import type { MenuItem, Store, User } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const admin = await d.localTestingSignIn("marco.arevalo3426@gmail.com");
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const store = (await db.get<Store>("stores", owner.storeId!))!;
  for (const item of await db.list<MenuItem>("menu"))
    if (item.storeId === store.id) await db.delete("menu", item.id);
  const draft = (name: string, category = "Coffee", count = 1) => ({
    category,
    subcategory: name,
    groups: [
      {
        id: `group-${name}`,
        name: "Size",
        variations: Array.from({ length: count }, (_, index) => ({
          id: `v-${index}`,
          name: `Option ${index}`,
          amount: 450,
        })),
      },
    ],
  });
  return { db, d, admin, owner, store, draft };
}
test("tier defaults and legacy plans have the requested prices, limits and features", () => {
  assert.deepEqual(
    Object.values(DEFAULT_TIER_PLANS).map((p) => [
      p.monthlyPrice,
      p.menuItems,
      p.categories,
      p.variations,
      p.menuImages,
      p.brandedLogo,
    ]),
    [
      [0, 50, 20, 10, false, false],
      [799, 100, 25, 15, true, true],
      [15999, 150, 30, 20, true, true],
    ],
  );
  assert.equal(normalizeTier("free"), "basic");
  assert.equal(normalizeTier("paid"), "premium");
});
test("only Admin can edit plans and account tiers, and settings are preserved", async (t) => {
  const { d, db, admin, owner, store } = await setup(t);
  await db.put("settings", {
    id: "global",
    defaultLogo: "saved-logo",
    subscriptionPrice: 2900,
  });
  await assert.rejects(
    () => d.saveTierPlan(owner, "premium", DEFAULT_TIER_PLANS.premium),
    /access/,
  );
  await assert.rejects(
    () => d.setAccountTier(owner, owner.id, "vip"),
    /access/,
  );
  for (const invalid of [
    { ...DEFAULT_TIER_PLANS.premium, menuItems: 0 },
    { ...DEFAULT_TIER_PLANS.premium, variations: 101 },
    { ...DEFAULT_TIER_PLANS.premium, monthlyPrice: 7.99 },
    { ...DEFAULT_TIER_PLANS.premium, brandedLogo: "yes" },
  ])
    await assert.rejects(() =>
      db.atomic(() => d.saveTierPlan(admin.user, "premium", invalid)),
    );
  await db.atomic(() =>
    d.saveTierPlan(admin.user, "premium", {
      ...DEFAULT_TIER_PLANS.premium,
      monthlyPrice: 999,
      menuItems: 80,
    }),
  );
  assert.equal((await d.tierPlans()).premium.monthlyPrice, 999);
  assert.equal(
    (await db.get<any>("settings", "global")).defaultLogo,
    "saved-logo",
  );
  await db.atomic(() => d.setAccountTier(admin.user, owner.id, "premium"));
  assert.equal((await db.get<User>("users", owner.id))!.tier, "premium");
  assert.equal((await db.get<Store>("stores", store.id))!.tier, "premium");
  assert.equal((await d.storePlan(store)).menuItems, 80);
  await d.setAccountTier(admin.user, "demo-customer-user", "vip");
  assert.equal(
    (await db.get<User>("users", "demo-customer-user"))!.tier,
    "vip",
  );
});
test("menu saves and complete pre-built imports enforce cafe-specific item, category and variation limits", async (t) => {
  const { d, db, admin, owner, draft } = await setup(t);
  await d.saveTierPlan(admin.user, "basic", {
    ...DEFAULT_TIER_PLANS.basic,
    menuItems: 2,
    categories: 1,
    variations: 2,
  });
  await d.saveMenu(owner, draft("Flat white", "Coffee", 2));
  await assert.rejects(
    () => d.saveMenu(owner, draft("Tea", "Tea")),
    /categories/,
  );
  await assert.rejects(
    () => d.saveMenu(owner, draft("Latte", "Coffee", 3)),
    /variations/,
  );
  await assert.rejects(
    () => db.atomic(() => d.addTemplate(owner, "Food")),
    /menu (items|categories)/,
  );
  assert.equal((await db.list<MenuItem>("menu")).length, 1);
  await d.saveMenu(owner, draft("Latte"));
  await assert.rejects(
    () => d.saveMenu(owner, draft("Espresso")),
    /menu items/,
  );
  await d.setAccountTier(admin.user, owner.id, "premium");
  await d.saveMenu(owner, draft("Tea", "Tea", 15));
  await assert.rejects(
    () => d.saveMenu(owner, draft("Chai", "Tea", 16)),
    /variations/,
  );
  await d.setAccountTier(admin.user, owner.id, "vip");
  await d.saveMenu(owner, draft("Chai", "Tea", 20));
  await assert.rejects(
    () => d.saveMenu(owner, draft("Extra", "Tea", 21)),
    /variations/,
  );
});
test("downgrades preserve existing menus and branding, hide paid features publicly, and allow reducing oversized menus", async (t) => {
  const { d, db, admin, owner, store, draft } = await setup(t);
  await d.setAccountTier(admin.user, owner.id, "premium");
  const png = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  const image = `data:image/png;base64,${png.toString("base64")}`;
  const saved = await d.saveMenu(owner, {
    ...draft("Coffee", "Coffee", 15),
    image,
  });
  await db.put("stores", {
    ...(await db.get<Store>("stores", store.id))!,
    logo: image,
  });
  assert.ok((await d.bootstrap(null)).menu[0].image);
  assert.equal((await d.bootstrap(null)).stores[0].logo, image);
  await d.setAccountTier(admin.user, owner.id, "basic");
  const publicData = await d.bootstrap(null);
  assert.equal(publicData.menu[0].image, undefined);
  assert.equal(publicData.stores[0].logo, "");
  assert.ok(publicData.appLogo);
  assert.ok((await db.get<MenuItem>("menu", saved.id))!.image);
  assert.equal((await db.get<Store>("stores", store.id))!.logo, image);
  await d.saveMenu(owner, { ...saved, subcategory: "Renamed coffee" });
  await assert.rejects(
    () => d.saveMenu(owner, { ...draft("New"), image }),
    /not included/,
  );
  await assert.rejects(
    () =>
      d.saveProfile(owner, {
        name: owner.name,
        phone: "",
        storeName: store.name,
        address: store.address,
        currency: store.currency,
        logo: image.replace("image/png", "image/webp"),
      }),
    /not included/,
  );
  const trimmed = await d.saveMenu(owner, {
    ...saved,
    groups: saved.groups.map((g) => ({
      ...g,
      variations: g.variations.slice(0, 10),
    })),
  });
  assert.equal(trimmed.groups[0].variations.length, 10);
});
test("menu image conversion enforces 1 MB, strips metadata and rejects invalid files", async () => {
  const input = await sharp(randomBytes(1200 * 1200 * 3), {
    raw: { width: 1200, height: 1200, channels: 3 },
  })
    .png()
    .toBuffer();
  assert.ok(input.length > MENU_IMAGE_STORED_BYTES);
  const result = await prepareMenuImage(
    `data:image/png;base64,${input.toString("base64")}`,
  );
  assert.ok(result.bytes <= MENU_IMAGE_STORED_BYTES);
  const metadata = await sharp(
    Buffer.from(result.image.split(",")[1], "base64"),
  ).metadata();
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.exif, undefined);
  await assert.rejects(() => prepareMenuImage("https://example.com/photo.jpg"));
  await assert.rejects(() =>
    prepareMenuImage("data:image/png;base64,aGVsbG8="),
  );
  await assert.rejects(() =>
    prepareMenuImage(`data:image/png;base64,${"A".repeat(12 * 1024 * 1024)}`),
  );
});
test("HTTP tier edits are Admin-only, uploaded images cannot bypass tier checks, and account tier edits persist", async (t) => {
  const { d, db, admin, owner, draft } = await setup(t);
  const ownerLogin = await d.testingLogin("owner");
  const customerLogin = await d.testingLogin("customer");
  const server = createApp(d).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (path: string, token: string, body: unknown) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  for (const token of [ownerLogin.token, customerLogin.token]) {
    assert.equal(
      (
        await post("/admin", token, {
          action: "tier-plan",
          tier: "vip",
          plan: DEFAULT_TIER_PLANS.vip,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await post("/admin", token, {
          action: "user",
          id: owner.id,
          email: owner.email,
          tier: "vip",
        })
      ).status,
      403,
    );
  }
  assert.equal(
    (await post("/menu/image/prepare", ownerLogin.token, { image: "invalid" }))
      .status,
    403,
  );
  assert.equal(
    (
      await post("/admin", admin.token, {
        action: "user",
        id: owner.id,
        email: owner.email,
        tier: "premium",
      })
    ).status,
    200,
  );
  assert.equal((await db.get<User>("users", owner.id))!.tier, "premium");
  const png = await sharp(randomBytes(1200 * 1200 * 3), {
    raw: { width: 1200, height: 1200, channels: 3 },
  })
    .png()
    .toBuffer();
  const upload = await post("/menu/image/prepare", ownerLogin.token, {
    image: `data:image/png;base64,${png.toString("base64")}`,
  });
  assert.equal(upload.status, 200);
  const prepared = await upload.json();
  assert.ok(prepared.bytes <= MENU_IMAGE_STORED_BYTES);
  const saved = await post("/menu", ownerLogin.token, {
    ...draft("Uploaded coffee"),
    image: prepared.image,
  });
  assert.equal(saved.status, 200);
  const savedImage = (await saved.json()).image;
  assert.match(savedImage, /^\/api\/menu-assets\/[a-f0-9]{64}$/);
  const asset = await fetch(new URL(savedImage, base));
  assert.equal(asset.status, 200);
  assert.ok((await asset.arrayBuffer()).byteLength <= MENU_IMAGE_STORED_BYTES);
  assert.equal(
    (
      await post("/menu/image/prepare", customerLogin.token, {
        image: "invalid",
      })
    ).status,
    403,
  );
});
