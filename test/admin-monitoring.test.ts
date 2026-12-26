import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Database } from "./support/database";
import { Domain, AppError, type Checkout, type Job } from "../server/domain";
import { actorContext, actorFor } from "../server/monitoring";
import {
  AwsMonitoring,
  type AwsMonitoringConfig,
} from "../server/aws-monitoring";
import { PaymentMonitoring } from "../server/payment-monitoring";
import {
  monitoringAlarmEmail,
  markAlarmDelivered,
} from "../server/monitoring-alarm";
import { createApp } from "../server/app";
import type { User, Voucher } from "../src/types";
import { defaultPaymentDates } from "../src/payment-trends";
import {
  ALERT_EMAIL,
  DEFAULT_MONITORING_POLICY,
  PAYMENT_STATES,
  type PaymentLog,
  type ActivityLog,
} from "../src/monitoring";

async function fixture(t: { after: (fn: () => Promise<void> | void) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const admin = await d.localTestingSignIn("marco.arevalo3426@gmail.com");
  const owner = (await db.get<User>("users", "demo-owner"))!,
    customer = (await db.get<User>("users", "demo-customer-user"))!;
  return { db, d, admin, owner, customer };
}
const payment = (id: string, patch: Partial<PaymentLog> = {}): PaymentLog => ({
  id,
  createdAt: Date.now() - 3600000,
  updatedAt: Date.now(),
  storeId: "demo-cafe",
  provider: "square",
  providerId: id,
  kind: "payment",
  state: "successful",
  amount: 500,
  currency: "AUD",
  issues: [],
  attribution: "app",
  ...patch,
});
const config: AwsMonitoringConfig = {
  account: "337221602016",
  region: "ap-southeast-2",
  stack: "cafe-fixture",
  apiId: "api-fixture",
  table: "table-fixture",
  budgetName: "My Monthly Cost Budget",
};
function awsFixture(
  options: { wrongAccount?: boolean; unavailable?: boolean } = {},
) {
  const calls: any[] = [];
  let budget: any = {
    BudgetName: config.budgetName,
    BudgetType: "COST",
    TimeUnit: "MONTHLY",
    BudgetLimit: { Amount: "30.0", Unit: "USD" },
    CostFilters: { Service: ["AWS Lambda"] },
    CostTypes: { IncludeCredit: false, IncludeTax: true },
    TimePeriod: { Start: new Date("2026-01-01"), End: new Date("2030-01-01") },
    CalculatedSpend: {
      ActualSpend: { Amount: "29.0", Unit: "USD" },
      ForecastedSpend: { Amount: "35.0", Unit: "USD" },
    },
    LastUpdatedTime: new Date(),
    HealthStatus: { Status: "HEALTHY" },
  };
  const original = structuredClone(budget);
  const send = async (command: any) => {
    const name = command.constructor.name;
    calls.push({ name, input: command.input });
    if (name === "GetCallerIdentityCommand")
      return {
        Account: options.wrongAccount ? "000000000000" : config.account,
      };
    if (options.unavailable) throw new Error("PRIVATE_PROVIDER_DETAIL");
    if (name === "DescribeBudgetCommand")
      return { Budget: structuredClone(budget) };
    if (name === "UpdateBudgetCommand") {
      budget = { ...budget, ...command.input.NewBudget };
      return {};
    }
    if (name === "GetAnomaliesCommand")
      return {
        Anomalies: [
          {
            AnomalyId: "cost-anomaly",
            AnomalyStartDate: "2026-12-01",
            Impact: { TotalImpact: 10 },
            RootCauses: [{ Service: "AWS Lambda" }],
          },
        ],
      };
    if (name === "GetMetricDataCommand")
      return {
        MetricDataResults: command.input.MetricDataQueries.map(
          (query: any) => ({
            Id: query.Id,
            StatusCode: "Complete",
            Timestamps:
              query.Id === "lambda_worker_errors"
                ? []
                : [new Date(Date.now() - 60000)],
            Values:
              query.Id === "lambda_worker_errors"
                ? []
                : [
                    query.Id === "api_errors"
                      ? 6
                      : query.Id === "api_p95"
                        ? 4000
                        : query.Id.includes("throttles")
                          ? 1
                          : 0,
                  ],
          }),
        ),
      };
    if (name === "FilterLogEventsCommand")
      return {
        events: [
          {
            eventId: "incident-1",
            timestamp: Date.now(),
            message: JSON.stringify({ kind: "database_failure" }),
          },
        ],
      };
    throw new Error("Unexpected AWS command " + name);
  };
  const client = { send };
  return {
    monitor: new AwsMonitoring(config, {
      metrics: client,
      budgets: client,
      costs: client,
      logs: client,
      identity: client,
    }),
    calls,
    original,
  };
}

test("failed sign-ins commit safe activity records and deduplicated alerts only to the selected admin", async (t) => {
  const { db, d } = await fixture(t);
  for (let i = 0; i < 6; i++)
    await assert.rejects(
      d.signInWithEmail("target@example.invalid", "NeverLogThis7!", "main"),
    );
  const logs = await db.list<ActivityLog>("activityLogs");
  assert.equal(logs.filter((r) => r.action === "failed_sign_in").length, 6);
  assert.equal(logs[0].actor.role, "unverified");
  assert.equal(logs[0].actor.email, "target@example.invalid");
  const jobs = (await db.list<Job>("jobs")).filter(
    (j) => j.data?.kind === "monitoring-alert",
  );
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].to, ALERT_EMAIL);
  assert.ok(!JSON.stringify(logs).includes("NeverLogThis7!"));
  assert.ok(!JSON.stringify(jobs).includes("NeverLogThis7!"));
});

test("email changes, voucher assignments, payment setting changes and report exports retain actor and cafe without secrets", async (t) => {
  const { db, d, admin, owner } = await fixture(t);
  await actorContext.run(actorFor(admin.user), async () => {
    await d.adminChangeEmail(admin.user, owner.id, "new-owner@example.invalid");
    const voucher = (await db.list<Voucher>("vouchers")).find(
      (v) => v.balance > 0 && !v.reservedBy,
    )!;
    await d.assignVoucher(admin.user, {
      id: voucher.id,
      email: "recipient@example.invalid",
    });
    await d.db.put("paymentIntegrations", {
      id: "demo-cafe",
      encryptedToken: "PRIVATE_ACCESS_TOKEN",
      configured: true,
    });
    await d.monitoring.export(admin.user, "activity", {});
  });
  const logs = await db.list<ActivityLog>("activityLogs");
  for (const action of [
    "email_change",
    "voucher_assignment",
    "payment_settings_change",
    "report_export",
  ]) {
    const row = logs.find((r) => r.action === action)!;
    assert.ok(row, action);
    assert.equal(row.actor.id, admin.user.id);
    assert.equal(row.actor.email, admin.user.email);
    assert.ok(Number.isFinite(row.createdAt));
  }
  assert.ok(logs.find((r) => r.action === "payment_settings_change")!.storeId);
  assert.ok(!JSON.stringify(logs).includes("PRIVATE_ACCESS_TOKEN"));
  for (const job of (await db.list<Job>("jobs")).filter(
    (j) => j.data?.kind === "monitoring-alert",
  ))
    assert.equal(job.to, ALERT_EMAIL);
});

test("payment reconciliation distinguishes refunds and cancellations, identifies duplicates, missing orders and stale pending payments", async (t) => {
  const { db, d, admin } = await fixture(t);
  await db.put("orders", { id: "order-ok", storeId: "demo-cafe" });
  const c = {
    id: "checkout-paid",
    userId: admin.user.id,
    storeId: "demo-cafe",
    type: "order",
    status: "fulfilled",
    amount: 500,
    currency: "AUD",
    createdAt: Date.now() - 3600000,
    payload: {},
    result: { id: "order-ok" },
    key: "fixture",
  } as Checkout;
  await db.put("checkouts", c);
  await db.put("checkouts", {
    ...c,
    id: "voucher-checkout",
    type: "vouchers",
    result: { voucherCount: 1 },
  });
  await db.put("checkouts", {
    ...c,
    id: "cash-checkout",
    status: "pending",
    type: "vouchers",
    payload: { cashPending: true },
  });
  for (const row of [
    payment("charge-one", { checkoutId: c.id }),
    payment("charge-two", { checkoutId: c.id }),
    payment("orphan"),
    payment("refund-one", {
      kind: "refund",
      state: "refunded",
      parentPaymentId: "charge-one",
      checkoutId: c.id,
    }),
    payment("decline", { state: "failed", checkoutId: c.id }),
    payment("pending", { state: "pending", checkoutId: c.id }),
    payment("cancelled", { state: "cancelled", checkoutId: c.id }),
  ])
    await d.monitoring.payment(row);
  await d.monitoring.reconcile();
  const logs = await db.list<PaymentLog>("paymentLogs");
  assert.ok(
    logs
      .find((r) => r.id === "charge-one")!
      .issues.some((s) => s.includes("duplicate")),
  );
  assert.ok(
    logs
      .find((r) => r.id === "orphan")!
      .issues.some((s) => s.includes("without an app checkout")),
  );
  assert.ok(
    logs
      .find((r) => r.id === "pending")!
      .issues.some((s) => s.includes("pending")),
  );
  assert.deepEqual(
    logs.find((r) => r.id === "checkout:voucher-checkout")!.issues,
    [],
  );
  assert.deepEqual(
    logs.find((r) => r.id === "checkout:cash-checkout")!.issues,
    [],
  );
  assert.equal(logs.find((r) => r.id === "cancelled")!.state, "cancelled");
  const jobs = (await db.list<Job>("jobs")).filter(
    (j) => j.data?.kind === "monitoring-alert",
  );
  assert.equal(jobs.filter((j) => j.message.includes("duplicate")).length, 1);
  await d.monitoring.reconcile();
  assert.equal(
    (await db.list<Job>("jobs")).filter(
      (j) => j.data?.kind === "monitoring-alert",
    ).length,
    jobs.length,
  );
});

test("payment graph aggregates all daily statuses beyond one page, scopes cafes and dates, and matches multi-status CSV filters", async (t) => {
  const { db, d, admin } = await fixture(t);
  const day = 86400000,
    start = Date.parse("2026-01-01T00:00:00Z");
  for (let i = 0; i < 60; i++)
    await db.put(
      "paymentLogs",
      payment(`graph-${i}`, { provider: "app", createdAt: start + i }),
    );
  for (const [i, state] of PAYMENT_STATES.slice(1).entries())
    await db.put(
      "paymentLogs",
      payment(`graph-${state}`, {
        provider: "app",
        state,
        kind: state === "refunded" ? "refund" : "payment",
        createdAt: start + (i + 1) * day,
      }),
    );
  for (const row of [
    payment("graph-app", {
      provider: "app",
      checkoutId: "graph-linked",
      createdAt: start + 5 * day,
    }),
    payment("graph-square", {
      checkoutId: "graph-linked",
      createdAt: start + 5 * day,
    }),
    payment("graph-hidden", { provider: "app", createdAt: start + 6 * day }),
    payment("graph-before", { provider: "app", createdAt: start - 1 }),
    payment("graph-after", { provider: "app", createdAt: start + 7 * day }),
    payment("graph-foreign", {
      provider: "app",
      storeId: "other-cafe",
      createdAt: start,
    }),
  ])
    await db.put("paymentLogs", row);
  await db.put("reportDeletions", { id: "payments:graph-hidden" });
  const filters = {
    storeId: "demo-cafe",
    startDate: "2026-01-01",
    endDate: "2026-01-07",
  };
  const graph = await d.monitoring.paymentTrends(admin.user, filters);
  assert.equal(graph.storeId, "demo-cafe");
  assert.equal(
    graph.storeName,
    (await db.get<{ name: string }>("stores", "demo-cafe"))!.name,
  );
  assert.equal(graph.timeZone, "UTC");
  assert.deepEqual(graph.states, PAYMENT_STATES);
  assert.equal(graph.total, 65);
  assert.equal(graph.points.length, 7);
  assert.deepEqual(graph.totals, {
    successful: 61,
    failed: 1,
    pending: 1,
    cancelled: 1,
    refunded: 1,
  });
  assert.equal(graph.points[0].counts.successful, 60);
  assert.equal(graph.points[1].counts.failed, 1);
  assert.equal(graph.points[2].counts.pending, 1);
  assert.equal(graph.points[3].counts.cancelled, 1);
  assert.equal(graph.points[4].counts.refunded, 1);
  assert.equal(graph.points[5].counts.successful, 1);
  assert.ok(
    Object.values(graph.points[6].counts).every((value) => value === 0),
  );
  const selected = { ...filters, states: ["failed", "refunded"] };
  const filtered = await d.monitoring.paymentTrends(admin.user, selected);
  assert.equal(filtered.total, 2);
  assert.equal(filtered.totals.successful, 0);
  assert.equal(filtered.totals.failed, 1);
  assert.equal(filtered.totals.refunded, 1);
  const exported = await d.monitoring.export(admin.user, "payments", selected);
  assert.match(exported.csv, /graph-failed/);
  assert.match(exported.csv, /graph-refunded/);
  assert.doesNotMatch(exported.csv, /graph-0|graph-square|graph-foreign/);
  assert.equal(
    (await d.monitoring.paymentTrends(admin.user, { ...filters, states: [] }))
      .total,
    0,
  );
});

test("payment graph requires a cafe, validates filters, and defaults to exactly seven inclusive UTC days", async (t) => {
  const { d, admin, owner } = await fixture(t);
  assert.deepEqual(defaultPaymentDates(Date.parse("2027-01-02T23:59:59Z")), {
    startDate: "2026-12-27",
    endDate: "2027-01-02",
  });
  for (const storeId of [undefined, "", "missing-cafe"])
    await assert.rejects(
      d.monitoring.paymentTrends(admin.user, { storeId }),
      /cafe/,
    );
  for (const states of ["successful", null, ["invalid"], ["failed", "failed"]])
    await assert.rejects(
      d.monitoring.paymentTrends(admin.user, { storeId: "demo-cafe", states }),
      /valid payment statuses/,
    );
  for (const [startDate, endDate] of [
    ["bad", "2026-01-01"],
    ["2026-01-02", "2026-01-01"],
    ["2025-01-01", "2026-12-31"],
  ])
    await assert.rejects(
      d.monitoring.paymentTrends(admin.user, {
        storeId: "demo-cafe",
        startDate,
        endDate,
      }),
    );
  await assert.rejects(
    d.monitoring.paymentTrends(owner, { storeId: "demo-cafe" }),
    (error: AppError) => error.status === 403,
  );
  const expected = defaultPaymentDates();
  const graph = await d.monitoring.paymentTrends(admin.user, {
    storeId: "demo-cafe",
  });
  assert.equal(graph.startDate, expected.startDate);
  assert.equal(graph.endDate, expected.endDate);
  assert.equal(graph.points.length, 7);
  assert.equal(graph.total, 0);
  assert.ok(
    graph.points.every((point) =>
      Object.values(point.counts).every((count) => count === 0),
    ),
  );
});

test("Admin payments graph endpoint returns cafe-labelled daily series and rejects a missing cafe", async (t) => {
  const { d, admin } = await fixture(t);
  const server = createApp(d).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/admin/operations/payments/trends`;
  const request = (body: object) =>
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${admin.token}`,
      },
      body: JSON.stringify(body),
    });
  assert.equal((await request({})).status, 400);
  const response = await request({
    storeId: "demo-cafe",
    states: ["successful", "pending"],
  });
  assert.equal(response.status, 200);
  const graph = await response.json();
  assert.equal(graph.storeId, "demo-cafe");
  assert.ok(graph.storeName);
  assert.equal(graph.points.length, 7);
  assert.deepEqual(graph.states, ["successful", "pending"]);
});

test("reports default to all cafes, paginate and filter before pagination; log deletion preserves business and provider records", async (t) => {
  const { db, d, admin, owner } = await fixture(t);
  for (let i = 0; i < 55; i++)
    await db.put("activityLogs", {
      id: `activity-${i}`,
      createdAt: Date.parse("2026-12-10T10:00:00Z") + i,
      storeId: i === 0 ? "other-cafe" : "demo-cafe",
      actor: actorFor(owner),
      action: "report_export",
      target: "orders",
      summary: "Safe report",
    } as ActivityLog);
  const first = await d.monitoring.report(admin.user, "activity", {});
  assert.equal(first.total, 55);
  assert.equal(first.rows.length, 50);
  assert.equal(first.pages, 2);
  const scoped = await d.monitoring.report(admin.user, "activity", {
    storeId: "other-cafe",
    startDate: "2026-12-10",
    endDate: "2026-12-10",
  });
  assert.equal(scoped.total, 1);
  assert.equal(scoped.rows[0].id, "activity-0");
  await assert.rejects(
    d.monitoring.report(owner, "activity", {}),
    (e: AppError) => e.status === 403,
  );
  await assert.rejects(
    d.monitoring.report(admin.user, "activity", {
      startDate: "invalid",
      endDate: "2026-12-31",
    }),
  );
  await assert.rejects(
    d.monitoring.deleteLogs(admin.user, "activity", {
      ids: ["activity-0"],
      confirm: false,
    }),
  );
  const business = {
    orders: await db.list("orders"),
    vouchers: await db.list("vouchers"),
    users: await db.list("users"),
  };
  await d.monitoring.deleteLogs(admin.user, "activity", {
    storeId: "other-cafe",
    ids: ["activity-0"],
    confirm: true,
  });
  assert.equal(
    (
      await d.monitoring.report(admin.user, "activity", {
        storeId: "other-cafe",
      })
    ).total,
    0,
  );
  assert.ok(await db.get("activityLogs", "activity-0"));
  assert.deepEqual(
    {
      orders: await db.list("orders"),
      vouchers: await db.list("vouchers"),
      users: await db.list("users"),
    },
    business,
  );
  assert.ok(
    (await db.list<ActivityLog>("activityLogs")).some(
      (r) => r.action === "logs_delete" && r.actor.id === admin.user.id,
    ),
  );
});

test("account activity includes only customer and owner actors before pagination, filtering and CSV export", async (t) => {
  const { db, d, admin, owner, customer } = await fixture(t);
  const at = Date.parse("2026-12-10T10:00:00Z");
  for (let i = 0; i < 55; i++)
    await db.put<ActivityLog>("activityLogs", {
      id: `account-${i}`,
      createdAt: at + i,
      storeId: i === 0 ? "other-cafe" : "demo-cafe",
      actor: actorFor(i % 2 ? owner : customer),
      action: "email_change",
      target: customer.id,
      summary: "Account change",
    });
  for (const actor of [
    actorFor(admin.user),
    actorFor(),
    { id: "attempt", email: customer.email, role: "unverified" },
    { id: "legacy", email: "", role: "unassigned" },
  ])
    await db.put<ActivityLog>("activityLogs", {
      id: `hidden-${actor.role}`,
      createdAt: at + 1000,
      storeId: "other-cafe",
      actor,
      action: "email_change",
      target: customer.id,
      summary: `excluded-${actor.role}-marker`,
    });
  const first = await d.monitoring.report(admin.user, "activity", {});
  assert.equal(first.total, 55);
  assert.equal(first.rows.length, 50);
  assert.equal(first.pages, 2);
  assert(
    first.rows.every((row: ActivityLog) =>
      ["customer", "owner"].includes(row.actor.role),
    ),
  );
  const second = await d.monitoring.report(admin.user, "activity", { page: 2 });
  assert.equal(second.rows.length, 5);
  const scoped = await d.monitoring.report(admin.user, "activity", {
    storeId: "other-cafe",
    startDate: "2026-12-10",
    endDate: "2026-12-10",
  });
  assert.equal(scoped.total, 1);
  assert.equal(scoped.rows[0].id, "account-0");
  const exported = await d.monitoring.export(admin.user, "activity", {});
  assert.doesNotMatch(exported.csv, /excluded-[a-z]+-marker/);
  assert.match(exported.csv, /"customer"/);
  assert.match(exported.csv, /"owner"/);
  assert.equal(
    (await d.monitoring.report(admin.user, "activity", {})).total,
    55,
  );
  await assert.rejects(
    d.monitoring.deleteLogs(admin.user, "activity", {
      confirm: true,
      ids: ["hidden-admin"],
    }),
    /no longer match/,
  );
  assert.ok(await db.get("activityLogs", "hidden-admin"));
});

test("deleting all Account activity permanently removes every customer/owner log including hidden rows, while preserving other records", async (t) => {
  const { db, d, admin, owner, customer } = await fixture(t);
  for (let i = 0; i < 505; i++)
    await db.put<ActivityLog>("activityLogs", {
      id: `purge-${i}`,
      createdAt: Date.parse(i % 2 ? "2026-01-01" : "2026-12-10") + i,
      storeId: i % 2 ? "demo-cafe" : "other-cafe",
      actor: actorFor(i % 2 ? owner : customer),
      action: "report_export",
      target: "orders",
      summary: "Customer or Owner activity",
    });
  const retained: ActivityLog[] = [];
  for (const actor of [
    actorFor(admin.user),
    actorFor(),
    { id: "attempt", email: customer.email, role: "unverified" },
    { id: "legacy", email: "", role: "unassigned" },
  ]) {
    const row: ActivityLog = {
      id: `retained-${actor.role}`,
      createdAt: Date.now(),
      actor,
      action: "email_change",
      target: customer.id,
      summary: "Retained internal activity",
    };
    retained.push(row);
    await db.put("activityLogs", row);
  }
  for (const id of [
    "activity:purge-0",
    "activity:retained-admin",
    "payments:purge-0",
  ])
    await db.put("reportDeletions", {
      id,
      deletedAt: Date.now(),
      actorId: admin.user.id,
    });
  const retainedMarkers = (
    await db.list<{ id: string }>("reportDeletions")
  ).filter((row) => row.id !== "activity:purge-0");
  const preservedKinds = [
    "users",
    "orders",
    "vouchers",
    "checkouts",
    "paymentLogs",
    "paymentIntegrations",
    "monitoringAlerts",
  ];
  const preserved = await Promise.all(
    preservedKinds.map((kind) => db.list(kind)),
  );
  assert.equal(
    (await d.monitoring.report(admin.user, "activity", {})).total,
    504,
  );
  assert.deepEqual(
    await d.monitoring.deleteAllAccountActivity(admin.user, {
      confirm: true,
      storeId: "no-matching-cafe",
      startDate: "2026-12-01",
      endDate: "2026-12-01",
      page: 12,
      ids: ["purge-1"],
    }),
    { deleted: 505 },
  );
  const remaining = await db.list<ActivityLog>("activityLogs");
  assert.equal(remaining.length, retained.length + 1);
  for (const row of retained)
    assert.deepEqual(await db.get("activityLogs", row.id), row);
  assert.ok(
    !remaining.some((row) => ["customer", "owner"].includes(row.actor.role)),
  );
  assert.ok(
    remaining.some(
      (row) =>
        row.action === "logs_delete" &&
        row.actor.id === admin.user.id &&
        row.summary.includes("505"),
    ),
  );
  assert.deepEqual(await db.list("reportDeletions"), retainedMarkers);
  assert.deepEqual(
    await Promise.all(preservedKinds.map((kind) => db.list(kind))),
    preserved,
  );
  assert.equal(
    (await d.monitoring.report(admin.user, "activity", {})).total,
    0,
  );
  assert.deepEqual(
    await d.monitoring.deleteAllAccountActivity(admin.user, { confirm: true }),
    { deleted: 0 },
  );
});

test("Account activity purge requires confirmation and rolls back a failed deletion", async (t) => {
  const { db, d, admin, owner } = await fixture(t);
  for (const id of ["first", "second"])
    await db.put<ActivityLog>("activityLogs", {
      id,
      createdAt: Date.now(),
      actor: actorFor(owner),
      action: "report_export",
      target: "orders",
      summary: "Owner report",
    });
  await db.put("reportDeletions", { id: "activity:first" });
  const before = await db.list("activityLogs");
  for (const body of [undefined, {}, { confirm: false }, { confirm: "true" }])
    await assert.rejects(
      d.monitoring.deleteAllAccountActivity(admin.user, body),
      /Confirm deletion/,
    );
  assert.deepEqual(await db.list("activityLogs"), before);
  const originalDelete = db.delete.bind(db);
  db.delete = async (kind, id) => {
    if (kind === "activityLogs" && id === "second")
      throw new Error("Deletion failed");
    return originalDelete(kind, id);
  };
  try {
    await assert.rejects(
      d.monitoring.deleteAllAccountActivity(admin.user, { confirm: true }),
      /Deletion failed/,
    );
  } finally {
    db.delete = originalDelete;
  }
  assert.deepEqual(await db.list("activityLogs"), before);
  assert.ok(await db.get("reportDeletions", "activity:first"));
});

test("Admin Account activity delete-all endpoint requires confirmation and deletes stored logs", async (t) => {
  const { db, d, admin, customer } = await fixture(t);
  await db.put<ActivityLog>("activityLogs", {
    id: "http-purge",
    createdAt: Date.now(),
    actor: actorFor(customer),
    action: "email_change",
    target: customer.id,
    summary: "Customer update",
  });
  const server = createApp(d).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const url = `http://127.0.0.1:${(server.address() as any).port}/api/admin/operations/activity/delete-all`;
  const request = (body: object) =>
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${admin.token}`,
      },
      body: JSON.stringify(body),
    });
  assert.equal((await request({})).status, 400);
  assert.ok(await db.get("activityLogs", "http-purge"));
  const response = await request({ confirm: true });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { deleted: 1 });
  assert.equal(await db.get("activityLogs", "http-purge"), undefined);
});

test("CSV export prevents formula execution and records the actor; alert threshold validation is strict", async (t) => {
  const { db, d, admin, owner } = await fixture(t);
  await db.put("activityLogs", {
    id: "csv",
    createdAt: Date.now(),
    actor: {
      id: "customer-csv",
      email: "=FORMULA@example.invalid",
      role: "customer",
    },
    action: "failed_sign_in",
    target: "",
    summary: "@formula",
  } as ActivityLog);
  const report = await d.monitoring.export(admin.user, "activity", {});
  assert.match(report.csv, /'=FORMULA/);
  assert.match(report.csv, /'@formula/);
  await assert.rejects(
    d.monitoring.savePolicy(owner, DEFAULT_MONITORING_POLICY),
  );
  await assert.rejects(
    d.monitoring.savePolicy(admin.user, {
      ...DEFAULT_MONITORING_POLICY,
      failedSignIns: 0,
    }),
  );
  await d.monitoring.savePolicy(admin.user, {
    ...DEFAULT_MONITORING_POLICY,
    failedSignIns: 3,
  });
  assert.equal((await d.monitoring.policy()).failedSignIns, 3);
});

test("provider sync follows pages, imports genuine failures and refunds, excludes unrelated Square POS sales and stores no card data", async (t) => {
  const { db, d, admin } = await fixture(t);
  const c = {
    id: "checkout-square",
    storeId: "demo-cafe",
    userId: admin.user.id,
    type: "vouchers",
    amount: 500,
    currency: "AUD",
    status: "fulfilled",
    createdAt: Date.now() - 3600000,
    payload: {},
    result: { voucherCount: 1 },
    square: {
      integrationId: "demo-cafe",
      paymentId: "payment-1",
      returnUrl: "https://example.invalid",
    },
    key: "fixture",
  } as Checkout;
  await db.put("checkouts", c);
  await db.put("paymentIntegrations", { id: "demo-cafe", configured: true });
  const calls: string[] = [];
  const square: any = {
    monitoringPage: async (
      _store: string,
      kind: string,
      _start: string,
      _end: string,
      cursor?: string,
    ) => {
      calls.push(kind + ":" + (cursor ?? "first"));
      const common = {
        created_at: new Date(Date.now() - 3600000).toISOString(),
        amount_money: { amount: 500, currency: "AUD" },
        reference_id: c.id,
        application_details: { application_id: "app-fixture" },
        card_details: { PRIVATE_CARD_DETAIL: "never store this" },
      };
      if (kind === "refunds")
        return {
          applicationId: "app-fixture",
          rows: [
            {
              ...common,
              id: "refund-1",
              payment_id: "payment-1",
              status: "COMPLETED",
            },
          ],
        };
      return cursor
        ? {
            applicationId: "app-fixture",
            rows: [
              { ...common, id: "payment-failed", status: "FAILED" },
              {
                ...common,
                id: "pos",
                reference_id: undefined,
                application_details: { application_id: "square-pos" },
                status: "COMPLETED",
              },
            ],
          }
        : {
            applicationId: "app-fixture",
            cursor: "page-2",
            rows: [{ ...common, id: "payment-1", status: "COMPLETED" }],
          };
    },
  };
  const sync = new PaymentMonitoring(d, square, null);
  const result = await sync.start(admin.user, {});
  assert.equal(result!.remaining, 0);
  assert.deepEqual(calls, [
    "payments:first",
    "payments:page-2",
    "refunds:first",
  ]);
  const rows = await db.list<PaymentLog>("paymentLogs");
  assert.ok(rows.some((r) => r.state === "failed"));
  assert.ok(rows.some((r) => r.state === "refunded"));
  assert.ok(!rows.some((r) => r.providerId === "pos"));
  assert.ok(!JSON.stringify(rows).includes("PRIVATE_CARD_DETAIL"));
  await assert.rejects(sync.start({ role: "owner" } as User, {}));
});

test("AWS dashboard uses actual data, signals missing samples, caches billing and limits alerts to the selected recipient", async (t) => {
  const { db, d } = await fixture(t);
  const aws = awsFixture();
  const view = await aws.monitor.dashboard(d);
  assert.equal(view.budget!.amount, "30.0");
  assert.equal(view.budget!.actual, "29.0");
  assert.equal(view.costAnomalies[0].impact, 10);
  assert.equal(
    view.metrics.find((m) => m.id === "lambda_worker_errors")!.latest,
    null,
  );
  assert.equal(
    view.metrics.find((m) => m.id === "lambda_worker_errors")!.total,
    undefined,
  );
  const count = aws.calls.length;
  await aws.monitor.dashboard(d);
  assert.equal(aws.calls.length, count);
  const jobs = (await db.list<Job>("jobs")).filter(
    (j) => j.data?.kind === "monitoring-alert",
  );
  assert.ok(jobs.length >= 3);
  assert.ok(jobs.every((j) => j.to === ALERT_EMAIL));
  assert.ok(!JSON.stringify(view).includes("PRIVATE_PROVIDER_DETAIL"));
});

test("budget edits require Admin, explicit confirmation, correct AWS identity and unchanged expected limit; preserve filters and cost options", async (t) => {
  const { d, admin, owner } = await fixture(t);
  const aws = awsFixture();
  const body = {
    name: config.budgetName,
    currency: "USD",
    amount: "40.00",
    expectedAmount: "30.0",
    confirm: true,
  };
  await assert.rejects(aws.monitor.updateBudget(d, owner, body));
  assert.equal(aws.calls.length, 0);
  await assert.rejects(
    aws.monitor.updateBudget(d, admin.user, { ...body, confirm: false }),
  );
  assert.equal(aws.calls.length, 0);
  await assert.rejects(
    aws.monitor.updateBudget(d, admin.user, { ...body, expectedAmount: "20" }),
  );
  assert.equal(
    aws.calls.filter((c) => c.name === "UpdateBudgetCommand").length,
    0,
  );
  const result = await aws.monitor.updateBudget(d, admin.user, body);
  assert.equal(result.amount, "40.00");
  const update = aws.calls.find((c) => c.name === "UpdateBudgetCommand").input;
  assert.equal(update.AccountId, config.account);
  assert.equal(update.NewBudget.BudgetName, config.budgetName);
  assert.deepEqual(update.NewBudget.CostFilters, aws.original.CostFilters);
  assert.deepEqual(update.NewBudget.CostTypes, aws.original.CostTypes);
  assert.deepEqual(update.NewBudget.TimePeriod, aws.original.TimePeriod);
  assert.equal(update.NewBudget.CalculatedSpend, undefined);
  assert.equal(update.NewBudget.HealthStatus, undefined);
  const wrong = awsFixture({ wrongAccount: true });
  await assert.rejects(
    wrong.monitor.updateBudget(d, admin.user, body),
    /do not match/,
  );
  assert.ok(!wrong.calls.some((c) => c.name === "UpdateBudgetCommand"));
});

test("unavailable AWS sources remain unavailable and emergency alarm emails work without any database access", async (t) => {
  const { d } = await fixture(t);
  const aws = awsFixture({ unavailable: true });
  const view = await aws.monitor.dashboard(d);
  assert.equal(view.budget, null);
  assert.deepEqual(view.metrics, []);
  assert.ok(view.warnings.some((w) => w.includes("unavailable")));
  assert.ok(!JSON.stringify(view).includes("PRIVATE_PROVIDER_DETAIL"));
  const env = {
    MONITORING_ACCOUNT: config.account,
    MONITORING_STACK: config.stack,
    AWS_REGION: config.region,
  };
  const name = config.stack + "-monitor-database-errors";
  const event = {
    id: "unique-fixture-alarm",
    source: "aws.cloudwatch",
    "detail-type": "CloudWatch Alarm State Change",
    account: config.account,
    region: config.region,
    resources: [
      `arn:aws:cloudwatch:${config.region}:${config.account}:alarm:${name}`,
    ],
    detail: {
      alarmName: name,
      state: { value: "ALARM", timestamp: new Date().toISOString() },
    },
  };
  assert.equal(monitoringAlarmEmail(event, env)!.to, ALERT_EMAIL);
  assert.equal(
    monitoringAlarmEmail({ ...event, account: "000000000000" }, env),
    null,
  );
  assert.equal(
    monitoringAlarmEmail({ ...event, source: "untrusted" }, env),
    null,
  );
  markAlarmDelivered(event.id);
  assert.equal(monitoringAlarmEmail(event, env), null);
});

test("Admin monitoring routes reject owners, customers and guests before reading AWS or report data", async (t) => {
  const { d, owner, customer } = await fixture(t);
  const aws = awsFixture();
  const server = createApp(d, { awsMonitoring: aws.monitor }).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  for (const user of [null, owner, customer]) {
    const login = user ? await d.localExistingSignIn(user.email) : null;
    for (const [path, body] of [
      ["/admin/aws", undefined],
      ["/admin/operations/activity", {}],
      ["/admin/aws/budget", { confirm: true, amount: "40" }],
      ["/admin/operations/payments/delete", { confirm: true, ids: ["x"] }],
      ["/admin/operations/activity/delete-all", { confirm: true }],
      ["/admin/operations/payments/trends", { storeId: "demo-cafe" }],
    ] as const) {
      const response = await fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(login ? { Authorization: `Bearer ${login.token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      assert.equal(response.status, user ? 403 : 401);
    }
  }
  assert.equal(aws.calls.length, 0);
});

test("provider sync marks failed coverage explicitly and keeps financial records intact on retry", async (t) => {
  const { db, d, admin } = await fixture(t);
  await db.put("paymentIntegrations", { id: "demo-cafe", configured: true });
  const square: any = {
    monitoringPage: async () => {
      throw new Error("SECRET_PROVIDER_RESPONSE");
    },
  };
  const monitor = new PaymentMonitoring(d, square, null);
  for (let i = 0; i < 6; i++) await monitor.start(admin.user, {});
  const status = await monitor.status();
  assert.equal(status!.remaining, 0);
  assert.equal(status!.warnings.length, 2);
  assert.ok(status!.warnings.every((w) => w.includes("incomplete")));
  assert.ok(!JSON.stringify(status).includes("SECRET_PROVIDER_RESPONSE"));
});

test("refunds can resolve payments older than the requested payment history, and unrelated POS refunds remain excluded", async (t) => {
  const { db, d, admin } = await fixture(t);
  await db.put("paymentIntegrations", { id: "demo-cafe", configured: true });
  const date = new Date(Date.now() - 3600000).toISOString();
  let parents = 0;
  const square: any = {
    monitoringPage: async (_s: string, kind: string) => ({
      applicationId: "app-fixture",
      rows:
        kind === "payments"
          ? []
          : [
              {
                id: "older-refund",
                payment_id: "older-payment",
                status: "COMPLETED",
                created_at: date,
                amount_money: { amount: 500, currency: "AUD" },
              },
            ],
    }),
    monitoringPayment: async () => {
      parents++;
      return {
        applicationId: "app-fixture",
        payment: {
          id: "older-payment",
          status: "COMPLETED",
          created_at: new Date(Date.now() - 90 * 86400000).toISOString(),
          amount_money: { amount: 500, currency: "AUD" },
          refunded_money: { amount: 500, currency: "AUD" },
          application_details: { application_id: "app-fixture" },
        },
      };
    },
  };
  const sync = new PaymentMonitoring(d, square, null);
  const result = await sync.start(admin.user, {});
  assert.equal(result!.remaining, 0);
  assert.equal(parents, 1);
  const rows = await db.list<PaymentLog>("paymentLogs");
  assert.ok(
    rows.some((r) => r.providerId === "older-refund" && r.kind === "refund"),
  );
  assert.ok(
    rows.some(
      (r) => r.providerId === "older-payment" && r.state === "refunded",
    ),
  );
});

test("Stripe monitoring maps historical sessions and records provider refunds, failures and unassigned payments without payment secrets", async (t) => {
  const { db, d, admin } = await fixture(t);
  const c = {
    id: "stripe-checkout",
    userId: admin.user.id,
    storeId: "demo-cafe",
    type: "vouchers",
    amount: 700,
    currency: "AUD",
    status: "fulfilled",
    createdAt: Date.now() - 3600000,
    payload: {},
    result: { voucherCount: 1 },
    key: "stripe",
    stripeId: "cs_fixture",
  } as Checkout;
  await db.put("checkouts", c);
  const created = Math.floor(Date.now() / 1000) - 3600;
  const charge = {
    id: "ch_fixture",
    created,
    amount: 700,
    currency: "aud",
    payment_intent: "pi_fixture",
    status: "succeeded",
    metadata: {},
    source: { number: "NEVER_PERSIST_CARD_DATA" },
  };
  const stripe: any = {
    checkout: {
      sessions: { retrieve: async () => ({ payment_intent: "pi_fixture" }) },
    },
    charges: {
      list: async () => ({
        data: [
          charge,
          { ...charge, id: "ch_failed", status: "failed" },
          {
            ...charge,
            id: "ch_orphan",
            payment_intent: undefined,
            metadata: { application: "my-cafe", storeId: "demo-cafe" },
          },
        ],
        has_more: false,
      }),
    },
    refunds: {
      list: async () => ({
        data: [
          {
            id: "re_fixture",
            created,
            amount: 700,
            currency: "aud",
            status: "succeeded",
            charge,
          },
        ],
        has_more: false,
      }),
    },
  };
  const sync = new PaymentMonitoring(d, {} as any, stripe);
  await sync.start(admin.user, {});
  const rows = await db.list<PaymentLog>("paymentLogs");
  assert.equal(
    rows.find((r) => r.providerId === "ch_fixture")!.checkoutId,
    c.id,
  );
  assert.equal(rows.find((r) => r.providerId === "ch_failed")!.state, "failed");
  assert.equal(
    rows.find((r) => r.providerId === "re_fixture")!.state,
    "refunded",
  );
  assert.ok(
    rows
      .find((r) => r.providerId === "ch_orphan")!
      .issues.some((issue) => issue.includes("checkout")),
  );
  assert.ok(!JSON.stringify(rows).includes("NEVER_PERSIST_CARD_DATA"));
});

test("database failures emit safe independent telemetry, while normal validation errors do not masquerade as database outages", async (t) => {
  const { db, d } = await fixture(t);
  const old = process.env.MONITORING_TELEMETRY;
  process.env.MONITORING_TELEMETRY = "1";
  t.after(() => {
    if (old === undefined) delete process.env.MONITORING_TELEMETRY;
    else process.env.MONITORING_TELEMETRY = old;
  });
  let output = "";
  t.mock.method(process.stderr, "write", (value: any) => {
    output += String(value);
    return true;
  });
  t.mock.method(db, "list", async () => {
    throw new Error("MYSQL_PASSWORD=PRIVATE_DATABASE_SECRET");
  });
  await assert.rejects(d.db.list("users"));
  assert.match(output, /database_failure/);
  assert.ok(!output.includes("PRIVATE_DATABASE_SECRET"));
  const before = output;
  await assert.rejects(
    d.db.atomic(async () => {
      throw new AppError("Invalid request", 400);
    }),
  );
  assert.equal(output, before);
});
