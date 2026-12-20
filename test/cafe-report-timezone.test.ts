import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import type { Storage } from "../server/storage";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import { cafeLocationKey } from "../server/cafe-locations";
import { cafeTimeZone, cachedCafeTimeZone } from "../server/cafe-timezone";
import {
  reportDateRange,
  defaultReportDates,
  reportDate,
  orderReportCSV,
} from "../src/order-reports";
import { aggregateOrderTrends, defaultTrendDates } from "../src/order-trends";
import { activityDates } from "../src/customer-activity";
import { reportTimeZoneLabel } from "../src/report-timezone";
import type { Store, User, Order } from "../src/types";

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  return {
    db,
    d,
    store: (await db.get<Store>("stores", "demo-cafe"))!,
    owner: (await db.get<User>("users", "demo-owner"))!,
  };
}
async function located(
  db: Storage,
  store: Store,
  latitude: number,
  longitude: number,
) {
  await db.put("cafeLocations", {
    id: cafeLocationKey(store),
    location: { id: store.id, latitude, longitude },
    expires: Date.now() + 86400000,
  });
}
test("cafe timezone lookup uses address coordinates, including Australian half-hour and regional zones", async (t) => {
  const { db, store } = await fixture(t);
  for (const [city, latitude, longitude, timeZone] of [
    ["Sydney", -33.8688, 151.2093, "Australia/Sydney"],
    ["Melbourne", -37.8136, 144.9631, "Australia/Melbourne"],
    ["Brisbane", -27.4698, 153.0251, "Australia/Brisbane"],
    ["Perth", -31.9523, 115.8613, "Australia/Perth"],
    ["Adelaide", -34.9285, 138.6007, "Australia/Adelaide"],
    ["Darwin", -12.4634, 130.8456, "Australia/Darwin"],
    ["Hobart", -42.8821, 147.3272, "Australia/Hobart"],
    ["Broken Hill", -31.9539, 141.4539, "Australia/Broken_Hill"],
    ["Lord Howe Island", -31.5553, 159.0821, "Australia/Lord_Howe"],
    ["Eucla", -31.677, 128.887, "Australia/Eucla"],
    ["Auckland", -36.8485, 174.7633, "Pacific/Auckland"],
  ] as const) {
    const cafe = { ...store, address: city };
    await located(db, cafe, latitude, longitude);
    assert.equal(await cafeTimeZone(db, cafe), timeZone, city);
  }
  assert.equal(reportTimeZoneLabel("Australia/Perth"), "Perth time");
  assert.equal(
    reportTimeZoneLabel("Australia/Broken_Hill"),
    "Broken Hill time",
  );
});
test("cafe timezone resolution caches address matches, invalidates edited addresses and reports geocoder failure", async (t) => {
  const { db, store } = await fixture(t);
  let calls = 0;
  const request: typeof fetch = async (input) => {
    calls++;
    const q = new URL(String(input)).searchParams.get("q");
    assert.equal(q, "Perth test address");
    return Response.json({
      features: [{ geometry: { coordinates: [115.8613, -31.9523] } }],
    });
  };
  const cafe = { ...store, address: "Perth test address" };
  assert.equal(await cachedCafeTimeZone(db, cafe), undefined);
  assert.equal(await cafeTimeZone(db, cafe, request), "Australia/Perth");
  assert.equal(await cafeTimeZone(db, cafe, request), "Australia/Perth");
  assert.equal(calls, 1);
  const changed = { ...cafe, address: "Changed address" };
  assert.equal(await cachedCafeTimeZone(db, changed), undefined);
  const offline: typeof fetch = async () => {
    throw Error("offline");
  };
  await assert.rejects(
    cafeTimeZone(db, changed, offline),
    /Check the shop address/,
  );
  // A transient lookup failure can be retried immediately from Reports.
  assert.equal(
    await cafeTimeZone(db, changed, async () =>
      Response.json({
        features: [{ geometry: { coordinates: [153.0251, -27.4698] } }],
      }),
    ),
    "Australia/Brisbane",
  );
  await assert.rejects(
    cafeTimeZone(db, { ...store, address: "" }, offline),
    /Check the shop address/,
  );
});
test("report dates, trend buckets and activity months use cafe-local midnight and daylight saving", () => {
  const now = Date.UTC(2026, 10, 30, 14);
  assert.equal(
    defaultReportDates(now, "Australia/Melbourne").endDate,
    "2026-12-01",
  );
  assert.equal(
    defaultReportDates(now, "Australia/Perth").endDate,
    "2026-11-30",
  );
  assert.deepEqual(activityDates("month", now, "Australia/Perth"), {
    startDate: "2026-11-01",
    endDate: "2026-11-30",
  });
  assert.deepEqual(defaultTrendDates(now, "Australia/Perth"), {
    startDate: "2025-12-01",
    endDate: "2026-11-30",
  });
  const range = reportDateRange("2026-12-01", "2026-12-01", "Australia/Perth");
  assert.equal(range.start, Date.UTC(2026, 10, 30, 16));
  assert.equal(range.endExclusive, Date.UTC(2026, 11, 1, 16));
  const points = [
    range.start - 1,
    range.start,
    range.endExclusive - 1,
    range.endExclusive,
  ];
  assert.equal(
    aggregateOrderTrends(points, "2026-12-01", "2026-12-01", "Australia/Perth")
      .totalOrders,
    2,
  );
  assert.equal(reportDate(range.start, "Australia/Perth"), "01/12/2026, 00:00");
  for (const [zone, day, hours] of [
    ["Australia/Perth", "2026-10-04", 24],
    ["Australia/Brisbane", "2026-10-04", 24],
    ["Australia/Adelaide", "2026-10-04", 23],
    ["Australia/Adelaide", "2026-04-05", 25],
    ["Australia/Lord_Howe", "2026-10-04", 23.5],
  ] as const) {
    const bounds = reportDateRange(day, day, zone);
    assert.equal((bounds.endExclusive - bounds.start) / 3600000, hours, zone);
  }
});
test("owner report APIs and CSV use the cafe timezone and ignore a client-supplied timezone", async (t) => {
  const { db, d, store, owner } = await fixture(t);
  const cafe = { ...store, address: "Perth cafe" };
  await db.put("stores", cafe);
  await located(db, cafe, -31.9523, 115.8613);
  const base = (await db.list<Order>("orders"))[0];
  for (const row of await db.list<Order>("orders"))
    await db.delete("orders", row.id);
  const boundary = Date.UTC(2026, 10, 30, 16);
  for (const [id, createdAt] of [
    ["before-perth-midnight", boundary - 1],
    ["perth-midnight", boundary],
    ["end-perth-day", boundary + 86400000 - 1],
    ["next-perth-day", boundary + 86400000],
  ] as const)
    await db.put("orders", { ...base, id, orderNumber: undefined, createdAt });
  const login = await d.testingLogin("owner"),
    customer = await d.testingLogin("customer");
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/reports/`;
  const post = (path: string, body: unknown = {}, token = login.token) =>
    fetch(url + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  assert.equal((await post("time-zone", {}, "invalid")).status, 401);
  assert.equal((await post("time-zone", {}, customer.token)).status, 403);
  const metadata = await post("time-zone", {
    storeId: "foreign",
    timeZone: "Australia/Melbourne",
  });
  assert.deepEqual(await metadata.json(), {
    storeId: store.id,
    timeZone: "Australia/Perth",
  });
  const dates = {
    startDate: "2026-12-01",
    endDate: "2026-12-01",
    timeZone: "Australia/Melbourne",
  };
  const report = await (await post("orders", dates)).json();
  assert.equal(report.timeZone, "Australia/Perth");
  assert.equal(report.rows.length, 2);
  assert.ok(
    report.rows.every((row: any) =>
      ["perth-midnight", "end-perth-day"].includes(row.reference),
    ),
  );
  const csv = orderReportCSV(report);
  assert.match(csv, /Order date \(Perth time\)/);
  assert.match(csv, /01\/12\/2026, 00:00/);
  assert.ok(!csv.includes("Melbourne"));
  const graph = await (await post("order-trends", dates)).json();
  assert.equal(graph.timeZone, "Australia/Perth");
  assert.equal(graph.totalOrders, 2);
  const activity = await (
    await post("customer-activity", {
      period: "month",
      timeZone: "Australia/Melbourne",
    })
  ).json();
  assert.equal(activity.timeZone, "Australia/Perth");
  assert.equal(
    (await d.bootstrap(owner)).stores.find((s) => s.id === store.id)
      ?.reportTimeZone,
    "Australia/Perth",
  );
});
