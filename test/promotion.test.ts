import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import jsQR from "jsqr";
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFString } from "pdf-lib";
import {
  buildCafePromotion,
  buildPromotionFlyer,
  promotionLinks,
} from "../server/promotion";
import { PROMOTION_TITLE } from "../src/promotion";
import { Domain } from "../server/domain";
import { Database } from "./support/database";
import { createApp } from "../server/app";
import type { User, Store } from "../src/types";

test("test promotion links distinguish platforms, use a phone-accessible URL locally, and preserve hosted base paths", () => {
  for (const local of [
    "http://localhost:8080",
    "http://127.0.0.1:8108/cafe",
    "http://[::1]:8080",
  ]) {
    for (const code of promotionLinks(local))
      assert.equal(
        new URL(code.url).origin,
        "https://test.d2kzvdmp17kwpy.amplifyapp.com",
      );
  }
  const links = promotionLinks("https://cafe.example.com/my-cafe");
  assert.deepEqual(
    links.map((code) => code.platform),
    ["ios", "android"],
  );
  for (const code of links) {
    const url = new URL(code.url);
    assert.equal(url.pathname, "/my-cafe/");
    assert.equal(url.searchParams.get("platform"), code.platform);
    assert.equal(url.searchParams.get("source"), "my-cafe-test-qr");
  }
  assert.notEqual(links[0].url, links[1].url);
  for (const url of [
    "javascript:alert(1)",
    "http://remote.example.com",
    "https://secret@example.com/",
    "https://cafe.example.com/?private=value",
    "https://cafe.example.com/#token",
  ])
    assert.throws(() => promotionLinks(url));
});

test("both screen QR images decode to their intended public test links with an independent decoder", async () => {
  const promotion = await buildCafePromotion(
    "cafe-id",
    "https://cafe.example.com",
  );
  assert.equal(promotion.testMode, true);
  assert.equal(promotion.storeId, "cafe-id");
  for (const code of promotion.codes) {
    assert.match(code.qrCode, /^data:image\/png;base64,/);
    const png = Buffer.from(code.qrCode.split(",")[1], "base64");
    const { data, info } = await sharp(png)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const result = jsQR(new Uint8ClampedArray(data), info.width, info.height);
    assert.equal(result?.data, code.url);
    assert.equal(
      new URL(result!.data).searchParams.get("platform"),
      code.platform,
    );
    // Four-module quiet zones stay white and opaque.
    assert.deepEqual([...data.subarray(0, 4)], [255, 255, 255, 255]);
  }
});

test("promotion flyer is a one-page A4 PDF with both clickable QR destinations and the requested title", async () => {
  const flyer = await buildPromotionFlyer("https://cafe.example.com/cafe");
  assert.equal(flyer.fileName, "my-cafe-test-promotion.pdf");
  const bytes = Buffer.from(flyer.base64, "base64");
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 1);
  assert.equal(doc.getTitle(), PROMOTION_TITLE);
  const page = doc.getPages()[0];
  assert.ok(
    Math.abs(page.getWidth() - 595.28) < 0.1 &&
      Math.abs(page.getHeight() - 841.89) < 0.1,
  );
  const annotations = page.node.lookup(PDFName.of("Annots"), PDFArray);
  assert.equal(annotations.size(), 2);
  const links = Array.from({ length: 2 }, (_, index) => {
    const annotation = annotations.lookup(index, PDFDict);
    return annotation
      .lookup(PDFName.of("A"), PDFDict)
      .lookup(PDFName.of("URI"), PDFString)
      .decodeText();
  });
  assert.deepEqual(
    links,
    promotionLinks("https://cafe.example.com/cafe").map((code) => code.url),
  );
  assert.ok(
    bytes.length < 200000,
    "vector flyer remains small enough to email",
  );
});

test("only the current cafe owner can get promotion codes or a flyer, and these reads do not create jobs", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = (await db.get<User>("users", "demo-owner"))!,
    store = (await db.get<Store>("stores", "demo-cafe"))!;
  const other = await db.put<User>("users", {
    ...owner,
    id: "other-owner",
    email: "other-owner@example.com",
    storeId: "other-cafe",
  });
  await db.put("stores", { ...store, id: "other-cafe", ownerId: other.id });
  const ownerLogin = await d.testingLogin("owner"),
    customer = await d.testingLogin("customer"),
    admin = await d.localTestingSignIn("marco.arevalo3426@gmail.com");
  const server = createApp(d, { origin: "https://cafe.example.com" }).listen(
    0,
    "127.0.0.1",
  );
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/cafes/`;
  const request = (kind: string, token: string, id = store.id) =>
    fetch(base + id + "/promotion" + (kind === "flyer" ? "/flyer" : ""), {
      method: kind === "flyer" ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(kind === "flyer" ? { "Content-Type": "application/json" } : {}),
      },
      ...(kind === "flyer"
        ? { body: JSON.stringify({ appUrl: "https://untrusted.example.com" }) }
        : {}),
    });
  const before = await db.list("jobs");
  for (const kind of ["codes", "flyer"]) {
    for (const [token, status] of [
      ["invalid", 401],
      [customer.token, 403],
      [admin.token, 403],
    ] as const)
      assert.equal((await request(kind, token)).status, status);
    assert.equal(
      (await request(kind, ownerLogin.token, other.storeId)).status,
      404,
    );
    const response = await request(kind, ownerLogin.token);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    const data = await response.json();
    if (kind === "codes")
      assert.ok(
        data.codes.every(
          (code: any) =>
            new URL(code.url).origin === "https://cafe.example.com",
        ),
      );
    else
      assert.equal(
        (
          await PDFDocument.load(Buffer.from(data.base64, "base64"))
        ).getPageCount(),
        1,
      );
  }
  assert.deepEqual(await db.list("jobs"), before);
  await db.put("stores", { ...store, ownerId: other.id });
  assert.equal((await request("codes", ownerLogin.token)).status, 404);
});
