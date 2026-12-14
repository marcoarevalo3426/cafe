import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { DynamoDatabase } from "../server/dynamodb";
import { digest } from "../server/domain";
import { BANNER_STORED_HEIGHT, BANNER_STORED_BYTES } from "../src/cafe-banner";
import type { User, Store } from "../src/types";
import type { Session } from "../server/storage";

async function main() {
  const deployment = JSON.parse(await readFile(".aws-deployment.json", "utf8"));
  const identity = JSON.parse(
    execFileSync("aws", ["sts", "get-caller-identity", "--output", "json"], {
      encoding: "utf8",
    }),
  );
  assert.equal(identity.Account, "375033595717");
  assert.equal(deployment.AppId, "d2kzvdmp17kwpy");
  assert.equal(deployment.Table, "nep-cafe-test-data");
  assert.equal(
    deployment.Website,
    "https://test.d2kzvdmp17kwpy.amplifyapp.com",
  );
  process.env.AWS_REGION = deployment.region;
  const db = new DynamoDatabase(deployment.Table);
  const email = `banner-smoke-${randomUUID()}@example.invalid`;
  const code = String(100000 + Math.floor(Math.random() * 900000));
  const salt = randomBytes(16).toString("hex");
  let cookie = "";
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`${deployment.Website}/api${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin: deployment.Website,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const session = response.headers.get("set-cookie");
    if (session) cookie = session.split(";")[0];
    assert.equal(
      response.status,
      200,
      `Banner smoke request ${path} failed (${response.status}).`,
    );
    return response.json();
  };
  try {
    // Seed only this synthetic OTP: no real email, customer photo or payment.
    await db.put("otp", {
      id: email,
      hash: digest(salt + code),
      salt,
      attempts: 0,
      created: Date.now(),
      expires: Date.now() + 180000,
    });
    await post("/auth/verify", { email, code });
    const owner = await post("/auth/role", { role: "owner" });
    assert.ok(owner.storeId);
    const png = await sharp({
      create: { width: 1800, height: 300, channels: 3, background: "#79573a" },
    })
      .png()
      .toBuffer();
    const inputs: { name: string; mime: string; data: Buffer }[] = [
      { name: "PNG", mime: "png", data: png },
      {
        name: "HEIC",
        mime: "heic",
        data: await readFile(
          new URL("../test/fixtures/cafe-banner.heic", import.meta.url),
        ),
      },
    ];
    if (process.argv[2])
      inputs.push({
        name: "2000px HEIC",
        mime: "heic",
        data: await readFile(process.argv[2]),
      });
    let prepared: any;
    for (const input of inputs) {
      prepared = await post("/profile/banner/prepare", {
        image: `data:image/${input.mime};base64,${input.data.toString("base64")}`,
      });
      const bytes = Buffer.from(prepared.image.split(",")[1], "base64");
      const metadata = await sharp(bytes).metadata();
      assert.equal(metadata.format, "webp");
      assert.equal(metadata.height, BANNER_STORED_HEIGHT);
      assert.ok(metadata.width && metadata.width <= 2000);
      assert.ok(bytes.length <= BANNER_STORED_BYTES);
      assert.equal(metadata.exif, undefined);
      console.log(
        `PASS: deployed ${input.name} conversion returns a compact 200px-high WebP.`,
      );
    }
    await post("/profile", {
      name: "Banner smoke owner",
      phone: "",
      storeName: "Banner release check",
      address: "",
      currency: "AUD",
      logo: "",
      banner: prepared.image,
    });
    const saved = await db.get<Store>("stores", owner.storeId);
    assert.ok(saved?.banner?.startsWith("data:image/webp;base64,"));
    const savedMetadata = await sharp(
      Buffer.from(saved!.banner!.split(",")[1], "base64"),
    ).metadata();
    assert.equal(savedMetadata.height, BANNER_STORED_HEIGHT);
    const publicState = await (
      await fetch(`${deployment.Website}/api/bootstrap`, {
        signal: AbortSignal.timeout(30000),
      })
    ).json();
    assert.ok(
      publicState.stores.find((store: Store) => store.id === owner.storeId)
        ?.banner === saved!.banner,
    );
    await post("/profile", {
      name: "Banner smoke owner",
      phone: "",
      storeName: "Banner release check",
      address: "",
      currency: "AUD",
      logo: "",
      banner: "",
    });
    assert.equal((await db.get<Store>("stores", owner.storeId))!.banner, "");
    await post("/auth/logout", {});
    console.log(
      "PASS: banner persistence, public cafe data and removal. No email or payment sent.",
    );
  } finally {
    await db.atomic(async () => {
      const users = (await db.list<User>("users")).filter(
        (user) => user.email === email,
      );
      for (const user of users) {
        for (const session of await db.list<Session>("sessions"))
          if (session.userId === user.id)
            await db.delete("sessions", session.id);
        for (const store of await db.list<Store>("stores"))
          if (store.ownerId === user.id) await db.delete("stores", store.id);
        await db.delete("users", user.id);
      }
      await db.delete("otp", email);
    });
    await db.close();
    console.log("Temporary banner test account, cafe and sessions removed.");
  }
}
void main().catch((error) => {
  console.error(
    error instanceof Error ? error.message : "AWS banner smoke test failed.",
  );
  process.exitCode = 1;
});
