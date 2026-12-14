import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import {
  selectedVariations,
  selectVariation,
  hasRequiredVariation,
} from "../src/menu-selections";
import { reorderCart } from "../src/reorder";
import type { CartLine, MenuItem, Order, User } from "../src/types";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const item: MenuItem = {
    id: "multi-coffee",
    storeId: "demo-cafe",
    category: "Coffee",
    subcategory: "Coffee",
    groups: [
      {
        id: "size",
        name: "Size",
        variations: [{ id: "regular", name: "Regular", amount: 520 }],
      },
      {
        id: "extras",
        name: "Extras",
        allowMultiple: true,
        variations: [
          { id: "shot", name: "Extra shot", amount: 70 },
          { id: "oat", name: "Oat milk", amount: 50 },
          { id: "hot", name: "Extra hot", amount: 0 },
        ],
      },
    ],
  };
  await db.put("menu", item);
  const line: CartLine = {
    itemId: item.id,
    quantity: 2,
    note: "Please use my cup",
    selections: { size: ["regular"], extras: ["shot", "oat", "hot"] },
  };
  const draft = (selections: unknown, key: string) =>
    db.atomic(() =>
      d.orderDraft(
        customer,
        {
          storeId: item.storeId,
          orderName: "Alice",
          useVouchers: true,
          total: 1,
          lines: [{ ...line, selections, unitAmount: 1 }],
        },
        key,
      ),
    );
  return { db, d, customer, owner, item, line, draft };
}

test("multiple variations are priced from the menu and survive checkout, history and Order again", async (t) => {
  const { db, d, customer, item, line, draft } = await setup(t);
  const unit = selectedVariations(item, line.selections).reduce(
    (sum, v) => sum + v.amount,
    0,
  );
  assert.equal(unit, 640);
  const checkout = await draft(line.selections, "multi");
  assert.equal(checkout.payload.total, unit * line.quantity);
  assert.equal(checkout.payload.lines[0].unitAmount, 640);
  assert.equal(
    checkout.payload.lines[0].description,
    "Regular, Extra shot, Oat milk, Extra hot",
  );
  assert.deepEqual(checkout.payload.lines[0].selections, line.selections);
  const order: Order = await d.fulfill(checkout.id, "voucher");
  assert.equal(order.total, 1280);
  assert.deepEqual(
    (await db.get<Order>("orders", order.id))!.lines[0].selections,
    line.selections,
  );
  assert.deepEqual(
    (await d.bootstrap(customer)).orders.find((o) => o.id === order.id)!
      .lines[0].selections,
    line.selections,
  );
  const again = reorderCart(order, [item]);
  assert.deepEqual(again, { lines: [line], unavailable: [] });
  assert.notEqual(
    again.lines[0].selections.extras,
    order.lines[0].selections.extras,
  );
  (again.lines[0].selections.extras as string[]).pop();
  assert.deepEqual(order.lines[0].selections.extras, ["shot", "oat", "hot"]);
  const unavailable = {
    ...item,
    groups: item.groups.map((group) => ({
      ...group,
      variations: group.variations.filter((v) => v.id !== "oat"),
    })),
  };
  assert.deepEqual(reorderCart(order, [unavailable]), {
    lines: [],
    unavailable: ["Coffee"],
  });
});

test("variation selection replaces choices by default and toggles choices only for enabled groups", async (t) => {
  const { item } = await setup(t);
  const group = item.groups[1];
  assert.deepEqual(
    selectVariation({ ...group, allowMultiple: undefined }, ["shot"], "oat"),
    ["oat"],
  );
  assert.deepEqual(
    selectVariation({ ...group, allowMultiple: false }, ["shot"], "oat"),
    ["oat"],
  );
  assert.deepEqual(
    selectVariation({ ...group, allowMultiple: false }, "shot", "shot"),
    ["shot"],
  );
  assert.deepEqual(selectVariation(group, "shot", "oat"), ["shot", "oat"]);
  assert.deepEqual(selectVariation(group, ["shot", "oat"], "shot"), ["oat"]);
  assert.deepEqual(selectVariation(group, ["shot"], "shot"), []);
  assert.deepEqual(
    selectVariation(
      { ...group, allowMultiple: false },
      ["shot"],
      "shot",
      false,
    ),
    [],
  );
  assert.deepEqual(
    selectVariation({ ...group, allowMultiple: false }, ["shot"], "oat", false),
    ["oat"],
  );
});

test("only the first item group is required and optional groups can be absent or cleared", async (t) => {
  const { db, d, draft, item } = await setup(t);
  assert.equal(hasRequiredVariation(item, {}), false);
  assert.equal(hasRequiredVariation(item, { extras: ["shot"] }), false);
  assert.equal(hasRequiredVariation(item, { size: ["missing"] }), false);
  assert.equal(hasRequiredVariation(item, { size: ["regular"] }), true);
  const cases: CartLine["selections"][] = [
    { size: "regular" },
    { size: ["regular"], extras: [] },
  ];
  for (const [index, selections] of cases.entries()) {
    const checkout = await draft(selections, `first-only-${index}`);
    assert.equal(checkout.payload.total, 1040);
    assert.equal(checkout.payload.lines[0].description, "Regular");
    assert.equal(checkout.payload.lines[0].unitAmount, 520);
    assert.deepEqual(selectedVariations(item, selections), [
      item.groups[0].variations[0],
    ]);
    const order: Order = await d.fulfill(checkout.id, "voucher");
    assert.equal(order.total, 1040);
    assert.deepEqual(order.lines[0].selections, { size: selections.size });
    const again = reorderCart(order, [item]);
    assert.deepEqual(again.unavailable, []);
    assert.deepEqual(again.lines[0].selections, { size: selections.size });
  }
  await db.put("menu", {
    ...item,
    groups: item.groups.map((group) => ({ ...group, allowMultiple: false })),
  });
  const single = await draft(
    { size: "regular", extras: [] },
    "single-optional-empty",
  );
  assert.equal(single.payload.total, 1040);
  await d.cancelCheckout(single.id);
});

test("menu saves, templates and bootstrap retain the per-group multiple selection setting", async (t) => {
  const { db, d, owner, item } = await setup(t);
  const saved = await d.saveMenu(owner, { ...item, template: true });
  assert.equal(saved.groups[0].allowMultiple, false);
  assert.equal(saved.groups[1].allowMultiple, true);
  assert.equal(
    (await db.get<MenuItem>("menu", item.id))!.groups[1].allowMultiple,
    true,
  );
  const data = await d.bootstrap(owner);
  assert.equal(
    data.menu.find((entry) => entry.id === item.id)!.groups[1].allowMultiple,
    true,
  );
  assert.equal(
    data.templates.find((entry) => entry.subcategory === item.subcategory)!
      .groups[1].allowMultiple,
    true,
  );
  for (const allowMultiple of ["true", 1, null]) {
    await assert.rejects(
      d.saveMenu(owner, {
        ...item,
        groups: [{ ...item.groups[1], allowMultiple }],
      }),
      /setting must be on or off/,
    );
  }
});

test("checkout enforces default and disabled groups, accepts enabled groups and blocks invalid reorders", async (t) => {
  const { db, d, owner, item, line, draft } = await setup(t);
  for (const allowMultiple of [undefined, false]) {
    await db.put("menu", {
      ...item,
      groups: item.groups.map((group) => ({ ...group, allowMultiple })),
    });
    await assert.rejects(
      draft(line.selections, `disabled-${allowMultiple}`),
      /Select only one variation for Extras/,
    );
    const single = await draft(
      { size: "regular", extras: ["shot"] },
      `single-${allowMultiple}`,
    );
    assert.equal(single.payload.total, 1180);
    await d.cancelCheckout(single.id);
  }
  await d.saveMenu(owner, item);
  const checkout = await draft(line.selections, "enabled");
  const order: Order = await d.fulfill(checkout.id, "voucher");
  assert.equal(order.total, 1280);
  const disabled = {
    ...item,
    groups: item.groups.map((group) => ({ ...group, allowMultiple: false })),
  };
  assert.deepEqual(reorderCart(order, [disabled]), {
    lines: [],
    unavailable: ["Coffee"],
  });
  assert.deepEqual(order.lines[0].selections, line.selections);
});

test("existing single selections and mixed single/multiple selections remain supported", async (t) => {
  const { d, draft, item } = await setup(t);
  for (const selections of [
    { size: "regular", extras: "shot" },
    { size: "regular", extras: ["shot", "hot"] },
  ]) {
    const checkout = await draft(selections, JSON.stringify(selections));
    assert.equal(checkout.payload.total, 1180);
    assert.equal(
      selectedVariations(item, selections).reduce(
        (sum, v) => sum + v.amount,
        0,
      ),
      590,
    );
    assert.deepEqual(checkout.payload.lines[0].selections, selections);
    await d.cancelCheckout(checkout.id);
  }
});

test("checkout rejects empty, duplicate, foreign and malformed variations before creating a checkout", async (t) => {
  const { db, draft } = await setup(t);
  const before = await db.list("checkouts");
  const invalid = [
    {},
    { size: [], extras: ["shot"] },
    { extras: ["shot"] },
    { size: ["regular"], extras: ["shot", "shot"] },
    { size: ["regular"], extras: ["missing"] },
    { size: ["regular"], extras: ["regular"] },
    { size: ["regular"], extras: ["shot", 50] },
    { size: ["regular"], extras: { shot: true } },
    { size: ["regular"], extras: null },
  ];
  for (const [index, selections] of invalid.entries()) {
    await assert.rejects(draft(selections, `invalid-${index}`), /variation/i);
  }
  assert.deepEqual(await db.list("checkouts"), before);
});
