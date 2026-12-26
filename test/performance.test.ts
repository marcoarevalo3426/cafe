import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import sharp from "sharp";
import { DynamoDatabase } from "../server/dynamodb";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import {
  migrateMenuImages,
  menuAssetHash,
  readMenuImage,
  storeMenuImage,
} from "../server/menu-assets";
import { MenuImageQueue } from "../src/menu-image-queue";
import { assetRestoreTransactions } from "../scripts/account-migration.mjs";

test("Dynamo reads only the requested collection, deduplicates within a request and invalidates after writes", async () => {
  let revision = "r1";
  let rows = [{ id: "u", value: 1 }];
  const prefixes: string[] = [];
  const db = new DynamoDatabase("test", {
    send: async (command: any) => {
      if (command.constructor.name === "GetCommand")
        return { Item: { revision } };
      if (command.constructor.name === "QueryCommand") {
        const prefix = command.input.ExpressionAttributeValues[":prefix"];
        prefixes.push(prefix);
        return {
          Items: [
            {
              sk: "data#users#000000",
              payload: Buffer.from(JSON.stringify(rows)),
            },
          ],
        };
      }
      if (command.constructor.name === "TransactWriteCommand") {
        rows = JSON.parse(
          command.input.TransactItems[0].Put.Item.payload.toString(),
        );
        revision = "r2";
        return {};
      }
      throw Error("Unexpected command");
    },
  } as any);
  await db.readScope(async () => {
    const [a, b] = await Promise.all([
      db.get<any>("users", "u"),
      db.list<any>("users"),
    ]);
    assert.equal(prefixes.length, 1);
    assert.deepEqual(prefixes, ["data#users#"]);
    a.value = 99;
    assert.equal(b[0].value, 1);
    assert.equal((await db.get<any>("users", "u")).value, 1);
    await db.atomic(() => db.put("users", { id: "u", value: 2 }));
    assert.equal((await db.get<any>("users", "u")).value, 2);
  });
  const count = prefixes.length;
  await db.readScope(() => db.get("users", "u"));
  assert.equal(prefixes.length, count + 1);
});

test("Dynamo retries a changed multi-part collection rather than returning torn JSON", async () => {
  let revisionReads = 0,
    queries = 0;
  const db = new DynamoDatabase("test", {
    send: async (command: any) => {
      if (command.constructor.name === "GetCommand")
        return { Item: { revision: ++revisionReads === 1 ? "old" : "new" } };
      queries++;
      return { Items: [{ payload: Buffer.from('[{"id":"stable"}]') }] };
    },
  } as any);
  assert.deepEqual(await db.list("users"), [{ id: "stable" }]);
  assert.equal(queries, 2);
});

test("visible menu images finish before bounded background prefetch, and failures do not stall the queue", async () => {
  const started: string[] = [];
  const done = new Map<string, () => void>();
  const queue = new MenuImageQueue(
    ["offscreen", "visible-one", "visible-two"],
    (url) =>
      new Promise<void>((resolve) => {
        started.push(url);
        done.set(url, resolve);
      }),
    () => {},
  );
  queue.show("visible-one");
  queue.show("visible-two");
  queue.seal();
  assert.deepEqual(started, ["visible-one", "visible-two"]);
  done.get("visible-one")!();
  await new Promise(setImmediate);
  assert.equal(started.length, 2);
  done.get("visible-two")!();
  await new Promise(setImmediate);
  assert.deepEqual(started, ["visible-one", "visible-two", "offscreen"]);
  queue.stop();
  let calls = 0;
  const failed = new MenuImageQueue(
    ["a", "b", "c"],
    async () => {
      calls++;
      throw Error("Network");
    },
    () => {},
  );
  failed.show("b");
  failed.seal();
  await new Promise(setImmediate);
  assert.equal(calls, 3);
  failed.stop();
});

test("deferred bootstrap skips menu reads; on-demand menu respects cafe visibility and tier, images migrate to immutable URLs", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const login = await d.testingLogin("owner");
  await db.put("users", { ...login.user, tier: "premium" });
  const image = await sharp({
    create: { width: 30, height: 30, channels: 3, background: "white" },
  })
    .webp()
    .toBuffer();
  const item = (await db.list<any>("menu"))[0];
  await db.put("menu", {
    ...item,
    image: `data:image/webp;base64,${image.toString("base64")}`,
  });
  const original = d.db.list.bind(d.db);
  const reads: string[] = [];
  d.db.list = async (kind: string) => {
    reads.push(kind);
    return original(kind);
  };
  assert.deepEqual((await d.bootstrap(null, true)).menu, []);
  assert.ok(!reads.includes("menu"));
  assert.equal((await migrateMenuImages(d.db)).migrated, 1);
  assert.equal((await migrateMenuImages(d.db)).migrated, 0);
  const stored = (await db.get<any>("menu", item.id)).image;
  const hash = menuAssetHash(stored)!;
  assert.ok(hash);
  assert.deepEqual(await readMenuImage(d.db, hash), image);
  const app = createApp(d);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const get = await fetch(base + stored);
  assert.equal(get.status, 200);
  assert.match(get.headers.get("cache-control")!, /public.*immutable/);
  assert.equal(get.headers.get("content-type"), "image/webp");
  assert.deepEqual(Buffer.from(await get.arrayBuffer()), image);
  assert.equal(
    (await fetch(base + stored, { headers: { "If-None-Match": `"${hash}"` } }))
      .status,
    304,
  );
  assert.equal((await fetch(base + "/api/menu-assets/invalid")).status, 404);
  const menu = await (await fetch(base + "/api/cafes/demo-cafe/menu")).json();
  assert.equal(menu.menu[0].image, stored);
  await db.put("stores", {
    ...(await db.get<any>("stores", "demo-cafe")),
    registrationPending: true,
  });
  assert.equal((await fetch(base + "/api/cafes/demo-cafe/menu")).status, 404);
  assert.equal((await fetch(base + "/api/cafes/missing/menu")).status, 404);
});

test("migration bundles preserve referenced immutable menu image bytes and reject corruption", () => {
  const bytes = Buffer.from("image fixture"),
    hash = createHash("sha256").update(bytes).digest("hex");
  const rows = { menu: [{ id: "one", image: `/api/menu-assets/${hash}` }] };
  const items = [
    {
      pk: { S: `cafe:menu-asset:${hash}` },
      sk: { S: "000000" },
      payload: { B: bytes.toString("base64") },
    },
  ];
  const transactions = assetRestoreTransactions("new-table", items, rows);
  assert.equal(transactions.length, 1);
  assert.deepEqual(transactions[0].TransactItems[0].Put.Item, items[0]);
  assert.throws(
    () => assetRestoreTransactions("new-table", [], rows),
    /missing/,
  );
  items[0].payload.B = Buffer.from("corrupt").toString("base64");
  assert.throws(
    () => assetRestoreTransactions("new-table", items, rows),
    /checksum/,
  );
});
