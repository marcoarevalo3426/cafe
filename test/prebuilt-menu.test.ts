import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import catalog from "../server/prebuilt-menu-data.json";
import { prebuiltMenuCategories } from "../src/prebuilt-menu-categories";
import type { MenuItem, User } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  const createOwner = async (email: string) => {
    const otp = await d.requestCode(email);
    const login = await d.verify(email, otp.developmentCode);
    return d.chooseAccount(login.user, "owner", login.token);
  };
  const owner = await createOwner("catalog-owner@cafe.test");
  return { db, d, owner, createOwner };
}

test("pre-built catalog contains the four saved menus with valid groups, prices and selection settings", () => {
  assert.deepEqual(Object.keys(catalog), [...prebuiltMenuCategories]);
  assert.deepEqual(
    prebuiltMenuCategories.map((name) => catalog[name].length),
    [14, 4, 2, 2],
  );
  assert.deepEqual(
    catalog.Food.map((item) => item.subcategory),
    ["Avocado Toast", "Banana Bread"],
  );
  assert.ok(catalog.Coffee[0].groups.some((group) => group.name === "Milk"));
  assert.ok(
    catalog.Coffee[0].groups.some(
      (group) => group.name === "Extras" && group.allowMultiple,
    ),
  );
  for (const category of prebuiltMenuCategories) {
    for (const item of catalog[category]) {
      assert.deepEqual(Object.keys(item).sort(), ["groups", "subcategory"]);
      assert.ok(item.subcategory.trim());
      assert.ok(item.groups.length >= 1 && item.groups.length <= 10);
      for (const group of item.groups) {
        assert.deepEqual(Object.keys(group).sort(), [
          "allowMultiple",
          "name",
          "variations",
        ]);
        assert.ok(group.name.trim());
        assert.equal(typeof group.allowMultiple, "boolean");
        assert.ok(
          group.variations.length >= 1 && group.variations.length <= 30,
        );
        for (const variation of group.variations) {
          assert.deepEqual(Object.keys(variation).sort(), ["amount", "name"]);
          assert.ok(variation.name.trim());
          assert.ok(
            Number.isInteger(variation.amount) &&
              variation.amount >= 0 &&
              variation.amount <= 100000,
          );
        }
      }
    }
  }
});

test("adding each pre-built category copies its complete data with fresh IDs and cafe ownership", async (t) => {
  const { db, d, owner, createOwner } = await setup(t);
  const second = await createOwner("second-catalog-owner@cafe.test");
  const before = JSON.stringify(catalog);
  const ids = new Set<string>();
  for (const cafeOwner of [owner, second]) {
    for (const category of prebuiltMenuCategories) {
      await db.atomic(() => d.addTemplate(cafeOwner, category));
      const items = (await db.list<MenuItem>("menu")).filter(
        (item) =>
          item.storeId === cafeOwner.storeId && item.category === category,
      );
      assert.deepEqual(
        items.map((item) => ({
          subcategory: item.subcategory,
          groups: item.groups.map((group) => ({
            name: group.name,
            allowMultiple: group.allowMultiple,
            variations: group.variations.map(({ name, amount }) => ({
              name,
              amount,
            })),
          })),
        })),
        catalog[category],
      );
      for (const item of items) {
        for (const id of [
          item.id,
          ...item.groups.flatMap((group) => [
            group.id,
            ...group.variations.map((variation) => variation.id),
          ]),
        ]) {
          assert.ok(!ids.has(id));
          ids.add(id);
        }
      }
    }
  }
  const first = (await db.list<MenuItem>("menu")).find(
    (item) => item.storeId === owner.storeId,
  )!;
  first.groups[0].variations[0].amount = 123;
  await db.put("menu", first);
  assert.equal(JSON.stringify(catalog), before);
  const secondItem = (await db.list<MenuItem>("menu")).find(
    (item) => item.storeId === second.storeId,
  )!;
  assert.equal(
    secondItem.groups[0].variations[0].amount,
    catalog.Coffee[0].groups[0].variations[0].amount,
  );
});

test("pre-built categories reject duplicates, removed categories and unauthorized cafe access", async (t) => {
  const { db, d, owner, createOwner } = await setup(t);
  await db.atomic(() => d.addTemplate(owner, "Coffee"));
  const before = await db.list<MenuItem>("menu");
  await assert.rejects(
    db.atomic(() => d.addTemplate(owner, "Coffee")),
    /already added/,
  );
  for (const name of [
    "Cold drinks",
    "Pies",
    "Sweets",
    "missing",
    "__proto__",
    "constructor",
  ]) {
    await assert.rejects(
      db.atomic(() => d.addTemplate(owner, name)),
      /Unknown template/,
    );
  }
  await assert.rejects(
    d.addTemplate({ ...owner, role: "customer" } as User, "Tea"),
    /access/,
  );
  const second = await createOwner("third-catalog-owner@cafe.test");
  await assert.rejects(
    d.addTemplate({ ...owner, storeId: second.storeId }, "Tea"),
    /Cafe not found/,
  );
  assert.deepEqual(await db.list<MenuItem>("menu"), before);
});
