import { test } from "node:test";
import assert from "node:assert/strict";
import { searchCafes, distanceKm } from "../src/cafe-search";
import { navigationItems, homePage } from "../src/navigation";
import { cafeLocations } from "../server/cafe-locations";
import { Database } from "./support/database";
import type { Store, User } from "../src/types";
const store = (id: string, name: string, address: string): Store => ({
  id,
  name,
  address,
  ownerId: "owner",
  phone: "",
  currency: "AUD",
  logo: "",
  tier: "free",
  subscription: "Free",
});
test("cafe search includes all cafes and suburbs, sorts mapped cafes by distance and retains unmapped cafes", () => {
  const stores = [
    store("a", "Alpha", "Sydney"),
    store("m", "Morning", "Melbourne"),
    store("z", "Zoo", ""),
  ];
  assert.deepEqual(
    searchCafes(stores, " MELBOURNE ").map((r) => r.store.id),
    ["m"],
  );
  const results = searchCafes(
    stores,
    "",
    { latitude: -37.81, longitude: 144.96 },
    [
      { id: "a", latitude: -33.86, longitude: 151.2 },
      { id: "m", latitude: -37.8, longitude: 144.95 },
    ],
  );
  assert.deepEqual(
    results.map((r) => r.store.id),
    ["m", "a", "z"],
  );
  assert.ok(results[0].distance! < 2);
  assert.equal(results[2].distance, undefined);
  assert.equal(
    distanceKm({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 0 }),
    0,
  );
  assert.deepEqual(searchCafes(stores, "missing"), []);
});
test("customer navigation keeps Vouchers accessible without credit and moves Buy Vouchers off the customer and owner side menus", () => {
  assert.equal(homePage({ user: null }), "My Cafe");
  assert.deepEqual(navigationItems({ user: null, vouchers: [] }), [
    "My Cafe",
    "Buy Vouchers",
  ]);
  for (const role of ["owner", "customer", "admin"] as const) {
    const user = { role } as User;
    const noCredit = navigationItems({ user, vouchers: [] });
    assert.equal(noCredit.includes("Vouchers"), role === "customer");
    assert.equal(noCredit.includes("Buy Vouchers"), role === "admin");
    if (role === "admin")
      assert.ok(noCredit.indexOf("Buy Vouchers") < noCredit.indexOf("Settings"));
    assert.ok(
      navigationItems({ user, vouchers: [{} as any] }).includes("Vouchers"),
    );
  }
});
test("cafe geocoding caches public addresses, invalidates changed addresses and tolerates provider outages", async (t) => {
  const db = new Database();
  t.after(() => db.close());
  await db.put("stores", store("a", "Alpha", "Melbourne"));
  let calls = 0;
  const request: typeof fetch = async (input) => {
    calls++;
    assert.equal(new URL(String(input)).searchParams.get("q"), "Melbourne");
    return Response.json({
      features: [{ geometry: { coordinates: [144.96, -37.81] } }],
    });
  };
  assert.deepEqual(await cafeLocations(db, request), [
    { id: "a", latitude: -37.81, longitude: 144.96 },
  ]);
  await cafeLocations(db, request);
  assert.equal(calls, 1);
  await db.put("stores", store("a", "Alpha", "Another address"));
  assert.deepEqual(
    await cafeLocations(db, async () => {
      throw new Error("offline");
    }),
    [],
  );
});
