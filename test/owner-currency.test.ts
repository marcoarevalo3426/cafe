import { test } from "node:test";
import assert from "node:assert/strict";
import { Domain } from "../server/domain";
import { Database } from "./support/database";
import type { Store, User, MenuItem } from "../src/types";
import { createApp } from "../server/app";
async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = (await db.get<User>("users", "demo-owner"))!,
    customer = (await db.get<User>("users", "demo-customer-user"))!,
    store = (await db.get<Store>("stores", "demo-cafe"))!;
  for (const kind of ["orders", "vouchers", "checkouts"])
    for (const row of await db.list<any>(kind)) await db.delete(kind, row.id);
  return { db, d, owner, customer, store };
}
test("owners can set supported currencies on a cafe without changing menu amounts or unrelated settings", async (t) => {
  const { db, d, owner, store } = await fixture(t);
  const menu = await db.list<MenuItem>("menu");
  for (const currency of ["USD", "NZD", "GBP", "EUR", "AUD"]) {
    const updated = await d.saveCafeCurrency(owner, store.id, currency);
    assert.equal(updated.currency, currency);
    assert.deepEqual({ ...updated, currency: "AUD" }, store);
    assert.deepEqual(await db.list("menu"), menu);
  }
  for (const invalid of ["", null, "XYZ", "aud"])
    await assert.rejects(
      d.saveCafeCurrency(owner, store.id, invalid),
      /supported currency/,
    );
});
test("currency is locked by any order, voucher or checkout history and by active online payments", async (t) => {
  const { db, d, owner, store } = await fixture(t);
  for (const kind of ["orders", "vouchers", "checkouts"]) {
    await db.put(kind, { id: "history", storeId: store.id });
    await assert.rejects(
      d.saveCafeCurrency(owner, store.id, "EUR"),
      /Currency cannot change/,
    );
    assert.equal(
      (await d.saveCafeCurrency(owner, store.id, "AUD")).currency,
      "AUD",
    );
    await db.delete(kind, "history");
  }
  await db.put("stores", { ...store, onlinePaymentsEnabled: true });
  await assert.rejects(
    d.saveCafeCurrency(owner, store.id, "EUR"),
    /Deactivate online payments/,
  );
  assert.equal((await db.get<Store>("stores", store.id))!.currency, "AUD");
});
test("currency endpoint requires the owning account and rejects cross-cafe changes", async (t) => {
  const { db, d, store } = await fixture(t);
  const owner = await d.testingLogin("owner"),
    customer = await d.testingLogin("customer");
  await db.put("stores", {
    ...store,
    id: "other-cafe",
    ownerId: "other-owner",
  });
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const post = (token: string, storeId = store.id) =>
    fetch(
      `http://127.0.0.1:${(server.address() as any).port}/api/cafes/${storeId}/currency`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ currency: "GBP" }),
      },
    );
  assert.equal((await post("invalid")).status, 401);
  assert.equal((await post(customer.token)).status, 403);
  assert.equal((await post(owner.token, "other-cafe")).status, 404);
  assert.equal((await post(owner.token)).status, 200);
  assert.equal((await db.get<Store>("stores", store.id))!.currency, "GBP");
});
