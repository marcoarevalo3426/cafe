import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import type { User } from "../src/types";
import { calendarDateRange } from "../src/order-reports";
import { errorLogReportCSV } from "../src/admin-reports";
import {
  errorLogCategory,
  requestErrorCategory,
  type ErrorLog,
} from "../src/error-logs";

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const admin = await d.localTestingSignIn("marco.arevalo3426@gmail.com");
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const dates = { startDate: "2026-12-01", endDate: "2026-12-31" };
  const range = calendarDateRange(dates.startDate, dates.endDate);
  return { db, d, admin, owner, dates, range };
}

test("error categories preserve explicit context and classify legacy messages and request areas without recording request data", () => {
  for (const [message, category] of [
    ["email delivery failed for job test", "email"],
    ["SMTP delivery unavailable", "email"],
    ["Could not check push delivery receipts.", "notifications"],
    [
      "Payment reconciliation requires attention for checkout test.",
      "payments",
    ],
    ["Voucher expired", "vouchers"],
    ["Order failed", "orders"],
    ["Account password reset by admin for account test.", "accounts"],
    ["Sign-in failed", "authentication"],
    ["Request failed: Error", "system"],
  ] as const)
    assert.equal(errorLogCategory({ message }), category);
  assert.equal(
    errorLogCategory({ message: "Request failed: Error", category: "menu" }),
    "menu",
  );
  for (const [path, category] of [
    ["/api/auth/request?email=private@example.invalid", "authentication"],
    ["/api/checkout", "payments"],
    ["/api/vouchers/verify", "vouchers"],
    ["/api/orders/order-again", "orders"],
    ["/api/menu/template", "menu"],
    ["/api/admin/reports/error-logs", "reports"],
    ["/api/profile/password", "accounts"],
    ["/api/devices", "notifications"],
    ["/unknown", "system"],
  ] as const)
    assert.equal(requestErrorCategory(path), category);
});

test("category filtering happens before the 20-log limit, and CSV exports include matching older logs and category labels", async (t) => {
  const { db, d, admin, dates, range } = await fixture(t);
  for (let i = 0; i < 25; i++)
    await db.put("logs", {
      id: `payment-${i}`,
      message: "Request failed: Error",
      category: "payments",
      createdAt: range.start + 100 + i,
    });
  await db.put("logs", {
    id: "old-email",
    message: "email delivery failed for job test",
    createdAt: range.start,
  });
  await db.put("logs", {
    id: "outside-email",
    message: "SMTP delivery failed",
    createdAt: range.start - 1,
  });
  const all = await d.adminErrorLogs(admin.user);
  assert.equal(all.total, 27);
  assert.equal(all.matching, 27);
  assert.equal(all.rows.length, 20);
  assert.ok(all.rows.every((row) => row.category === "payments"));
  const emails = await d.adminErrorLogs(admin.user, "email");
  assert.equal(emails.total, 27);
  assert.equal(emails.matching, 2);
  assert.deepEqual(
    emails.rows.map((r) => r.id),
    ["old-email", "outside-email"],
  );
  const report = await d.adminErrorLogReport(admin.user, {
    ...dates,
    category: "email",
  });
  assert.deepEqual(
    report.rows.map((r) => r.id),
    ["old-email"],
  );
  const csv = errorLogReportCSV(report);
  assert.match(csv, /"Category"/);
  assert.match(csv, /"Email"/);
  assert.ok(!csv.includes("outside-email") && !csv.includes("payment-"));
  assert.equal(
    (await d.adminErrorLogReport(admin.user, dates)).rows.length,
    26,
  );
  assert.deepEqual((await d.adminErrorLogs(admin.user, "menu")).rows, []);
  for (const category of ["invalid", null, ["email"], { value: "email" }]) {
    await assert.rejects(
      d.adminErrorLogs(admin.user, category),
      /Choose an error category/,
    );
    await assert.rejects(
      d.adminErrorLogReport(admin.user, { ...dates, category }),
      /Choose an error category/,
    );
  }
});

test("delete all requires explicit Admin confirmation, clears every stored log and preserves business data and future logging", async (t) => {
  const { db, d, admin, owner, range } = await fixture(t);
  const categories = ["email", "payments", "system"] as const;
  for (let i = 0; i < 27; i++)
    await db.put("logs", {
      id: `log-${i}`,
      message: "Error",
      category: categories[i % categories.length],
      createdAt: range.start - i * 86400000,
    });
  const kinds = [
    "users",
    "orders",
    "vouchers",
    "stores",
    "passwords",
    "sessions",
    "jobs",
    "feedback",
  ];
  const before = await Promise.all(kinds.map((kind) => db.list(kind)));
  await assert.rejects(
    d.deleteAllErrorLogs(owner, { confirm: true }),
    /access/,
  );
  for (const body of [
    undefined,
    null,
    {},
    { confirm: false },
    { confirm: "true" },
  ])
    await assert.rejects(d.deleteAllErrorLogs(admin.user, body), /Confirm/);
  assert.equal((await db.list("logs")).length, 27);
  assert.deepEqual(await d.deleteAllErrorLogs(admin.user, { confirm: true }), {
    deleted: 27,
  });
  assert.deepEqual(await db.list("logs"), []);
  assert.deepEqual(
    await Promise.all(kinds.map((kind) => db.list(kind))),
    before,
  );
  assert.deepEqual(await d.deleteAllErrorLogs(admin.user, { confirm: true }), {
    deleted: 0,
  });
  await d.log("New delivery error", "email");
  assert.equal((await d.adminErrorLogs(admin.user, "email")).rows.length, 1);
});

test("bulk deletion rolls back if deleting a record fails", async (t) => {
  const { db, d, admin, range } = await fixture(t);
  for (const id of ["first", "second", "third"])
    await db.put("logs", { id, message: "Error", createdAt: range.start });
  const before = await db.list("logs");
  const original = db.delete.bind(db);
  let attempts = 0;
  db.delete = async (kind, id) => {
    if (kind === "logs" && ++attempts === 2) throw Error("Storage failure");
    return original(kind, id);
  };
  try {
    await assert.rejects(
      d.deleteAllErrorLogs(admin.user, { confirm: true }),
      /Storage failure/,
    );
  } finally {
    db.delete = original;
  }
  assert.deepEqual(await db.list("logs"), before);
});

test("HTTP log listing, filtering, exports and bulk deletion enforce Admin access and confirmation", async (t) => {
  const { db, d, admin, dates } = await fixture(t);
  await d.log("Email fixture failure", "email");
  const owner = await d.testingLogin("owner"),
    customer = await d.testingLogin("customer"),
    guest = await d.startGuest("guest@example.invalid");
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const request = (path: string, token: string, body?: unknown) =>
    fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  for (const [token, status] of [
    ["invalid", 401],
    [guest.token, 401],
    [owner.token, 403],
    [customer.token, 403],
  ] as const) {
    assert.equal(
      (await request("/admin/error-logs?category=email", token)).status,
      status,
    );
    assert.equal(
      (await request("/admin/error-logs/delete-all", token, { confirm: true }))
        .status,
      status,
    );
  }
  assert.equal((await db.list("logs")).length, 1);
  const list = await request("/admin/error-logs?category=email", admin.token);
  assert.equal(list.status, 200);
  assert.equal((await list.json()).rows[0].category, "email");
  assert.equal(
    (await request("/admin/error-logs?category=unknown", admin.token)).status,
    400,
  );
  assert.equal(
    (
      await request(
        "/admin/error-logs?category=email&category=payments",
        admin.token,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request("/admin/reports/error-logs", admin.token, {
        ...dates,
        category: "invalid",
      })
    ).status,
    400,
  );
  assert.equal(
    (await request("/admin/error-logs/delete-all", admin.token, {})).status,
    400,
  );
  const deleted = await request("/admin/error-logs/delete-all", admin.token, {
    confirm: true,
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { deleted: 1 });
  assert.deepEqual(
    (await (await request("/admin/error-logs", admin.token)).json()).rows,
    [],
  );
});

test("unexpected request failures record an area category without adding raw exception details", async (t) => {
  const { db, d, admin, dates } = await fixture(t);
  d.adminErrorLogReport = async () => {
    throw Error("private connection details");
  };
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const r = await fetch(
    `http://127.0.0.1:${(server.address() as any).port}/api/admin/reports/error-logs`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${admin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(dates),
    },
  );
  assert.equal(r.status, 500);
  const logs = await db.list<ErrorLog>("logs");
  assert.equal(logs.length, 1);
  assert.equal(logs[0].category, "reports");
  const requestId = r.headers.get("X-Request-ID");
  assert.ok(requestId);
  assert.equal(
    logs[0].message,
    `Request failed: Error [Request ID: ${requestId}]`,
  );
  assert.equal((await r.json()).requestId, requestId);
  assert.ok(!JSON.stringify(logs).includes("private connection details"));
});
