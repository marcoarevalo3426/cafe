import { test } from "node:test";
import assert from "node:assert/strict";
import { reorderCart } from "../src/reorder";
import type { MenuItem, Order } from "../src/types";

const item: MenuItem = {
  id: "coffee",
  storeId: "cafe",
  category: "Drinks",
  subcategory: "Coffee",
  groups: [
    {
      id: "size",
      name: "Size",
      variations: [{ id: "large", name: "Large", amount: 600 }],
    },
  ],
};
const order: Order = {
  id: "previous-order",
  storeId: "cafe",
  userId: "customer",
  customer: "Alice",
  lines: [
    {
      itemId: "coffee",
      selections: { size: "large" },
      quantity: 2,
      note: "Extra hot",
      name: "Coffee",
      description: "Large",
      unitAmount: 500,
    },
  ],
  total: 1000,
  voucherAmount: 1000,
  status: "done",
  createdAt: 1,
  payment: "voucher",
};

test("reorder copies quantities, notes and choices without historical prices or shared references", () => {
  const { lines, unavailable } = reorderCart(order, [item]);
  assert.deepEqual(unavailable, []);
  assert.deepEqual(lines, [
    {
      itemId: "coffee",
      selections: { size: "large" },
      quantity: 2,
      note: "Extra hot",
    },
  ]);
  assert.notEqual(lines[0], order.lines[0]);
  assert.notEqual(lines[0].selections, order.lines[0].selections);
  assert.equal(item.groups[0].variations[0].amount * lines[0].quantity, 1200);
});

test("reorder skips removed items, unavailable choices, newly required choices and other cafes", () => {
  for (const menu of [
    [],
    [{ ...item, groups: [{ ...item.groups[0], variations: [] }] }],
    [
      {
        ...item,
        groups: [
          {
            id: "milk",
            name: "Milk",
            variations: [{ id: "oat", name: "Oat", amount: 50 }],
          },
          ...item.groups,
        ],
      },
    ],
    [{ ...item, storeId: "another-cafe" }],
    [{ ...item, template: true }],
  ]) {
    assert.deepEqual(reorderCart(order, menu), {
      lines: [],
      unavailable: ["Coffee"],
    });
  }
});

test("reorder accepts newly added optional groups without selecting or charging for them", () => {
  const optional = {
    id: "milk",
    name: "Milk",
    variations: [{ id: "oat", name: "Oat", amount: 50 }],
  };
  const result = reorderCart(order, [
    { ...item, groups: [...item.groups, optional] },
  ]);
  assert.deepEqual(result.unavailable, []);
  assert.deepEqual(result.lines[0].selections, { size: "large" });
  assert.deepEqual(result.lines[0].quantity, 2);
});

test("reorder retains available lines and removes obsolete option groups", () => {
  const previous = {
    ...order,
    lines: [
      { ...order.lines[0], selections: { size: "large", retired: "old" } },
      { ...order.lines[0], itemId: "removed", name: "Cake" },
    ],
  };
  const { lines, unavailable } = reorderCart(previous, [item]);
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0].selections, { size: "large" });
  assert.deepEqual(unavailable, ["Cake"]);
  assert.deepEqual(previous.lines[0].selections, {
    size: "large",
    retired: "old",
  });
});
