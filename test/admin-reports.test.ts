import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import type { Feedback, User, Store } from "../src/types";
import { calendarDateRange, reportDateRange } from "../src/order-reports";
import { feedbackReportCSV, errorLogReportCSV } from "../src/admin-reports";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const adminLogin = await d.localTestingSignIn("marco.arevalo3426@gmail.com");
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const store = (await db.get<Store>("stores", "demo-cafe"))!;
  await db.put("stores", { ...store, id: "second-cafe", name: "Second cafe" });
  const dates = { startDate: "2026-11-01", endDate: "2026-12-31" };
  const range = calendarDateRange(dates.startDate, dates.endDate);
  const feedback: Feedback = {
    id: "first",
    userId: "customer",
    email: "customer@example.com",
    senderRole: "customer",
    storeId: store.id,
    storeName: store.name,
    rating: 5,
    subject: '=HYPERLINK("bad")',
    message: 'Friendly, "helpful"\nThank you!',
    createdAt: range.start,
  };
  await db.put("feedback", feedback);
  await db.put("feedback", {
    ...feedback,
    id: "second",
    storeId: "second-cafe",
    storeName: "Second cafe",
    senderRole: "owner",
    ownerDeletedAt: 1,
    createdAt: range.endExclusive - 1,
  });
  await db.put("feedback", {
    ...feedback,
    id: "unallocated",
    storeId: undefined,
    storeName: undefined,
  });
  await db.put("feedback", {
    ...feedback,
    id: "before",
    createdAt: range.start - 1,
  });
  await db.put("feedback", {
    ...feedback,
    id: "after",
    createdAt: range.endExclusive,
  });
  await db.put("feedback", { ...feedback, id: "hidden", adminDeletedAt: 1 });
  for (let i = 0; i < 25; i++)
    await db.put("logs", {
      id: `log-${i}`,
      message: i === 0 ? '+CMD("bad")\nRequest failed, "Error"' : `Error ${i}`,
      createdAt: range.start + i,
    });
  await db.put("logs", {
    id: "last-log",
    message: "Last inclusive day",
    createdAt: range.endExclusive - 1,
  });
  await db.put("logs", {
    id: "before-log",
    message: "Outside range",
    createdAt: range.start - 1,
  });
  await db.put("logs", {
    id: "after-log",
    message: "Outside range",
    createdAt: range.endExclusive,
  });
  return { db, d, adminLogin, owner, dates };
}
test("admin feedback reports filter multiple cafes and inclusive Melbourne dates, preserve inbox deletion rules and produce safe CSV", async (t) => {
  const { d, adminLogin, dates } = await setup(t);
  const all = await d.adminFeedbackReport(adminLogin.user, dates);
  assert.deepEqual(all.rows.map((r) => r.id).sort(), [
    "first",
    "second",
    "unallocated",
  ]);
  const selected = await d.adminFeedbackReport(adminLogin.user, {
    ...dates,
    storeIds: ["demo-cafe", "second-cafe"],
  });
  assert.deepEqual(
    selected.rows.map((r) => r.id),
    ["second", "first"],
  );
  const single = await d.adminFeedbackReport(adminLogin.user, {
    ...dates,
    storeIds: ["demo-cafe"],
  });
  assert.deepEqual(
    single.rows.map((r) => r.id),
    ["first"],
  );
  const csv = feedbackReportCSV(single);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'));
  assert.ok(csv.includes('Friendly, ""helpful""\nThank you!'));
  assert.ok(csv.includes('"01/11/2026, 00:00"'));
  assert.ok(!csv.includes("ownerDeletedAt") && !csv.includes("adminDeletedAt"));
  assert.equal(
    (
      await d.adminFeedbackReport(adminLogin.user, {
        startDate: "2026-01-01",
        endDate: "2026-01-01",
      })
    ).rows.length,
    0,
  );
});
test("error-log CSV includes every date-matching log while bootstrap exposes only the newest 20 to Admin", async (t) => {
  const { d, adminLogin, owner, dates } = await setup(t);
  const report = await d.adminErrorLogReport(adminLogin.user, dates);
  assert.equal(report.rows.length, 26);
  assert.equal(report.rows[0].id, "last-log");
  assert.equal(report.rows[25].id, "log-0");
  const csv = errorLogReportCSV(report);
  assert.ok(csv.includes('"\'+CMD(""bad"")\nRequest failed, ""Error"""'));
  assert.ok(!csv.includes("Outside range"));
  const bootstrap = await d.bootstrap(adminLogin.user);
  assert.equal(bootstrap.logs?.length, 20);
  assert.equal(bootstrap.logs?.[0].id, "after-log");
  assert.equal((await d.bootstrap(owner)).logs, undefined);
  assert.equal((await d.bootstrap(null)).logs, undefined);
});
test("admin report HTTP endpoints reject guests and other roles and validate dates and cafe selections", async (t) => {
  const { d, adminLogin, dates } = await setup(t);
  const owner = await d.testingLogin("owner");
  const customer = await d.testingLogin("customer");
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/admin/reports/`;
  const post = (kind: string, token: string, body: any = dates) =>
    fetch(base + kind, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  for (const kind of ["feedback", "error-logs"]) {
    for (const [token, status] of [
      ["invalid", 401],
      [owner.token, 403],
      [customer.token, 403],
    ] as const)
      assert.equal((await post(kind, token)).status, status);
    for (const body of [
      {},
      { ...dates, startDate: "bad" },
      { ...dates, endDate: "2026-02-30" },
      { ...dates, endDate: "2026-10-01" },
      null,
    ])
      assert.equal((await post(kind, adminLogin.token, body)).status, 400);
    assert.equal((await post(kind, adminLogin.token)).status, 200);
  }
  for (const storeIds of [[], ["not-a-cafe"], "demo-cafe", [1], [""]])
    assert.equal(
      (await post("feedback", adminLogin.token, { ...dates, storeIds })).status,
      400,
    );
  const valid = await post("feedback", adminLogin.token, {
    ...dates,
    storeIds: ["demo-cafe"],
  });
  assert.deepEqual(
    (await valid.json()).rows.map((r: Feedback) => r.id),
    ["first"],
  );
});
test("admin date ranges may span months, account for DST and leave the owner twelve-month limit intact", () => {
  assert.ok(calendarDateRange("2026-01-01", "2027-12-31"));
  assert.ok(reportDateRange("2026-01-01", "2026-12-31"));
  for (const [day, hours] of [
    ["2026-04-05", 25],
    ["2026-10-04", 23],
  ] as const) {
    const range = calendarDateRange(day, day);
    assert.equal((range.endExclusive - range.start) / 3600000, hours);
  }
  assert.throws(
    () => reportDateRange("2026-11-01", "2027-11-01"),
    /no more than 12 months/,
  );
});
