import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { prepareCafeBanner } from "../server/cafe-banner";
import { createApp } from "../server/app";
import { Domain } from "../server/domain";
import { Database } from "./support/database";
import { BANNER_STORED_BYTES, BANNER_UPLOAD_BYTES } from "../src/cafe-banner";
import type { Store, User } from "../src/types";

const uri = (data: Buffer, format = "png") =>
  `data:image/${format};base64,${data.toString("base64")}`;
const source = (width = 1200, height = 300) =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 80, g: 45, b: 20, alpha: 0.8 },
    },
  });

test("PNG, JPEG/JPG and WebP banners become small 200px-high WebP images without metadata", async () => {
  for (const format of ["png", "jpeg", "jpg", "webp"]) {
    const encoded = await source()
      .withExif({ IFD0: { Artist: "Do not retain this metadata" } })
      .toFormat(format === "jpg" ? "jpeg" : (format as "png" | "jpeg" | "webp"))
      .toBuffer();
    const result = await prepareCafeBanner(uri(encoded, format));
    const output = Buffer.from(result.image.split(",")[1], "base64");
    const metadata = await sharp(output).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.height, 200);
    assert.equal(metadata.width, 800);
    assert.equal(metadata.exif, undefined);
    assert.ok(result.bytes <= BANNER_STORED_BYTES);
    assert.equal(result.bytes, output.length);
    assert.equal(result.originalBytes, encoded.length);
  }
});

test("HEIC is decoded and optimized without depending on browser HEIC support", async () => {
  const input = await readFile(
    new URL("./fixtures/cafe-banner.heic", import.meta.url),
  );
  const result = await prepareCafeBanner(uri(input, "heic"));
  const metadata = await sharp(
    Buffer.from(result.image.split(",")[1], "base64"),
  ).metadata();
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.height, 200);
  assert.equal(metadata.width, 400);
});

test("banner limits reject oversized dimensions, unsafe or corrupt content, and oversized files", async () => {
  for (const [width, height] of [
    [2001, 5],
    [5, 2001],
  ])
    await assert.rejects(
      prepareCafeBanner(uri(await source(width, height).png().toBuffer())),
      /2000px/,
    );
  await assert.rejects(
    prepareCafeBanner("data:image/svg+xml;base64,PHN2Zy8+"),
    /WebP/,
  );
  await assert.rejects(
    prepareCafeBanner(
      uri(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>',
        ),
      ),
    ),
    /WebP/,
  );
  await assert.rejects(
    prepareCafeBanner(uri(Buffer.from("broken image"))),
    /could not be read/,
  );
  await assert.rejects(
    prepareCafeBanner(uri(Buffer.alloc(BANNER_UPLOAD_BYTES + 1))),
    /4 MB/,
  );
  await assert.rejects(prepareCafeBanner(undefined), /Choose/);
});

test("orientation is respected and very wide images are capped at 2000px with an exact 200px height", async () => {
  const rotated = await prepareCafeBanner(
    uri(
      await source(800, 200).withMetadata({ orientation: 6 }).jpeg().toBuffer(),
      "jpeg",
    ),
  );
  assert.equal(rotated.width, 50);
  assert.equal(rotated.height, 200);
  const wide = await prepareCafeBanner(
    uri(await source(2000, 1).png().toBuffer()),
  );
  assert.equal(wide.width, 2000);
  assert.equal(wide.height, 200);
  const actual = await sharp(
    Buffer.from(wide.image.split(",")[1], "base64"),
  ).metadata();
  assert.equal(actual.width, 2000);
  assert.equal(actual.height, 200);
});

test("only cafe owners prepare banners; preview does not save, and profile saves affect only the owner's cafe", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = await d.testingLogin("owner");
  const customer = await d.testingLogin("customer");
  const cafe = (await db.get<Store>("stores", "demo-cafe"))!;
  await db.put("stores", {
    ...cafe,
    id: "other-cafe",
    ownerId: "other-owner",
    banner: "unchanged",
  });
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (path: string, body: unknown, token?: string) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  const image = uri(await source().png().toBuffer());
  assert.equal((await post("/profile/banner/prepare", { image })).status, 401);
  assert.equal(
    (await post("/profile/banner/prepare", { image }, customer.token)).status,
    403,
  );
  const response = await post(
    "/profile/banner/prepare",
    { image },
    owner.token,
  );
  assert.equal(response.status, 200);
  const prepared = await response.json();
  assert.deepEqual(await db.get("stores", cafe.id), cafe);
  const profile = {
    name: owner.user.name || "Owner",
    phone: "",
    storeName: cafe.name,
    address: cafe.address,
    currency: cafe.currency,
    logo: cafe.logo,
  };
  assert.equal(
    (
      await post(
        "/profile",
        { ...profile, banner: prepared.image, storeId: "other-cafe" },
        customer.token,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await post(
        "/profile",
        { ...profile, banner: prepared.image, storeId: "other-cafe" },
        owner.token,
      )
    ).status,
    200,
  );
  const saved = (await db.get<Store>("stores", cafe.id))!;
  assert.match(saved.banner!, /^data:image\/webp;base64,/);
  assert.equal(
    (await db.get<Store>("stores", "other-cafe"))!.banner,
    "unchanged",
  );
  const bootstrap = await (
    await fetch(base + "/bootstrap", {
      headers: { Authorization: `Bearer ${customer.token}` },
    })
  ).json();
  assert.equal(
    bootstrap.stores.find((store: Store) => store.id === cafe.id).banner,
    saved.banner,
  );
  assert.equal(
    (
      await post(
        "/profile",
        { ...profile, name: "Should roll back", banner: "bad" },
        owner.token,
      )
    ).status,
    400,
  );
  assert.equal(
    (await db.get<User>("users", owner.user.id))!.name,
    profile.name,
  );
  assert.equal((await post("/profile", profile, owner.token)).status, 200);
  assert.equal((await db.get<Store>("stores", cafe.id))!.banner, saved.banner);
  assert.equal(
    (await post("/profile", { ...profile, banner: saved.banner }, owner.token))
      .status,
    200,
  );
  assert.equal((await db.get<Store>("stores", cafe.id))!.banner, saved.banner);
  assert.equal(
    (await post("/profile", { ...profile, banner: "" }, owner.token)).status,
    200,
  );
  assert.equal((await db.get<Store>("stores", cafe.id))!.banner, "");
});

test("the owner upload route accepts a valid source larger than the normal JSON limit and returns only its compact preview", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = await d.testingLogin("owner");
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const data = await sharp(randomBytes(1200 * 450 * 3), {
    raw: { width: 1200, height: 450, channels: 3 },
  })
    .png()
    .toBuffer();
  assert.ok(data.length > 1024 * 1024);
  const response = await fetch(
    `http://127.0.0.1:${(server.address() as any).port}/api/profile/banner/prepare`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ image: uri(data) }),
    },
  );
  assert.equal(response.status, 200);
  const prepared = await response.json();
  assert.ok(prepared.bytes < data.length / 10);
  assert.ok(prepared.bytes <= BANNER_STORED_BYTES);
  assert.equal((await db.get<Store>("stores", "demo-cafe"))!.banner, undefined);
});
