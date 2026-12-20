import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregateOrderTrends, defaultTrendDates } from "../src/order-trends";
import { reportDateRange } from "../src/order-reports";

test("daily and monthly trends fill gaps, include boundary dates and average zero periods", () => {
  const range = reportDateRange("2026-01-30", "2026-03-02");
  const report = aggregateOrderTrends(
    [
      range.start - 1,
      range.start,
      range.start + 1,
      Date.UTC(2026, 2, 1, 13),
      range.endExclusive - 1,
      range.endExclusive,
      NaN,
      Infinity,
    ],
    "2026-01-30",
    "2026-03-02",
  );
  assert.equal(report.totalOrders, 4);
  assert.equal(report.totalDays, 32);
  assert.equal(report.totalMonths, 3);
  assert.equal(report.averagePerDay, 4 / 32);
  assert.equal(report.averagePerMonth, 4 / 3);
  assert.deepEqual(report.monthly, [
    { period: "2026-01", orders: 2 },
    { period: "2026-02", orders: 0 },
    { period: "2026-03", orders: 2 },
  ]);
  assert.equal(report.daily[0].orders, 2);
  assert.equal(report.daily.at(-1)!.orders, 2);
  assert.equal(report.daily[1].orders, 0);
});

test("DST days have one calendar bucket even when their elapsed hours differ", () => {
  for (const day of ["2026-04-05", "2026-10-04"]) {
    const range = reportDateRange(day, day);
    const report = aggregateOrderTrends(
      [range.start, range.endExclusive - 1],
      day,
      day,
    );
    assert.deepEqual(report.daily, [{ period: day, orders: 2 }]);
    assert.equal(report.averagePerDay, 2);
    assert.equal(report.averagePerMonth, 2);
  }
});

test("twelve-month trends handle leap days and reject longer or invalid ranges", () => {
  const report = aggregateOrderTrends([], "2024-01-01", "2024-12-31");
  assert.equal(report.daily.length, 366);
  assert.equal(report.monthly.length, 12);
  assert.equal(report.averagePerDay, 0);
  assert.equal(report.averagePerMonth, 0);
  assert.ok(report.daily.some((point) => point.period === "2024-02-29"));
  for (const [start, end] of [
    ["2024-01-01", "2025-01-01"],
    ["2026-02-29", "2026-03-01"],
    ["2026-12-01", "2026-11-30"],
  ]) {
    assert.throws(() => aggregateOrderTrends([], start, end));
  }
});

test("default trends use the current Melbourne date and twelve calendar months across years", () => {
  assert.deepEqual(defaultTrendDates(Date.UTC(2026, 11, 31, 14)), {
    startDate: "2026-02-01",
    endDate: "2027-01-01",
  });
  assert.deepEqual(defaultTrendDates(Date.UTC(2026, 10, 13)), {
    startDate: "2025-12-01",
    endDate: "2026-11-13",
  });
});
