import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import type { Storage } from "./storage";
import { AppError, assert, type Domain, type Checkout } from "./domain";
import type { User, Voucher, Store, Order } from "../src/types";
import { calendarDateRange } from "../src/order-reports";
import { defaultPaymentDates, emptyPaymentCounts } from "../src/payment-trends";
import { requestContext, safeErrorDetails } from "./request-context";
import {
  ALERT_EMAIL,
  DEFAULT_MONITORING_POLICY,
  PAYMENT_STATES,
  type Actor,
  type ActivityLog,
  type MonitoringPolicy,
  type PaymentLog,
  type PaymentState,
  type PaymentTrendsReport,
  type OperationsReport,
  type ReportKind,
} from "../src/monitoring";

export const actorContext = new AsyncLocalStorage<Actor>();
export const actorFor = (user?: User | null): Actor =>
  user
    ? { id: user.id, email: user.email, role: user.role ?? "unassigned" }
    : { id: "system", email: "", role: "system" };
const key = (value: string) => createHash("sha256").update(value).digest("hex");
const collection = (kind: ReportKind) =>
  kind === "payments" ? "paymentLogs" : "activityLogs";
const isAccountActivity = (row: ActivityLog) =>
  row.actor?.role === "customer" || row.actor?.role === "owner";
function paymentStates(value: unknown): PaymentState[] | undefined {
  if (value === undefined) return;
  assert(
    Array.isArray(value) &&
      value.length <= PAYMENT_STATES.length &&
      new Set(value).size === value.length &&
      value.every((state: unknown) =>
        PAYMENT_STATES.includes(state as PaymentState),
      ),
    "Choose valid payment statuses.",
  );
  return value as PaymentState[];
}
export class Monitoring {
  constructor(private domain: Domain) {}
  get db() {
    return this.domain.db;
  }
  async policy(): Promise<MonitoringPolicy> {
    return {
      ...DEFAULT_MONITORING_POLICY,
      ...(
        await this.db.get<{ value: MonitoringPolicy }>("monitoring", "policy")
      )?.value,
    };
  }
  async savePolicy(user: User, body: any) {
    this.domain.require(user, ["admin"]);
    const value: MonitoringPolicy = { ...DEFAULT_MONITORING_POLICY };
    for (const name of ["enabled", "alertOnSensitiveChanges"] as const) {
      assert(typeof body?.[name] === "boolean", "Choose valid alert settings.");
      value[name] = body[name];
    }
    for (const name of Object.keys(value).filter(
      (name) => !["enabled", "alertOnSensitiveChanges"].includes(name),
    ) as Exclude<
      keyof MonitoringPolicy,
      "enabled" | "alertOnSensitiveChanges"
    >[]) {
      const n = body?.[name];
      assert(
        Number.isInteger(n) &&
          n >= 1 &&
          n <=
            (name === "responseTimeMs"
              ? 120000
              : name === "budgetPercent"
                ? 100
                : 1440),
        "Choose valid alert thresholds.",
      );
      value[name] = n;
    }
    await this.db.atomic(async () => {
      await this.db.put("monitoring", { id: "policy", value });
      await this.activity(
        "monitoring_settings_change",
        "An administrator changed alert thresholds.",
        { actor: actorFor(user), target: "monitoring" },
      );
    });
    return { value, recipient: ALERT_EMAIL };
  }
  async anomaly(
    id: string,
    title: string,
    summary: string,
    category = "activity",
  ) {
    const policy = await this.policy();
    if (!policy.enabled) return;
    await this.db.atomic(async () => {
      const recordId = key(id),
        previous = await this.db.get<{ at: number }>(
          "monitoringAlerts",
          recordId,
        );
      if (previous && Date.now() - previous.at < policy.cooldownMinutes * 60000)
        return;
      await this.db.put("monitoringAlerts", {
        id: recordId,
        at: Date.now(),
        category,
        title,
        summary,
      });
      const message = `My Local Cafe monitoring alert\n\n${title}\n${summary}\nTime: ${new Date().toISOString()}\n\nReview the Admin portal Reports or AWS tab. This alert does not change accounts, orders or payments.`;
      await this.domain.queue(
        "email",
        ALERT_EMAIL,
        `My Local Cafe alert: ${title}`,
        message,
        { kind: "monitoring-alert", category },
      );
    });
  }
  async activity(
    action: string,
    summary: string,
    options: {
      actor?: Actor;
      storeId?: string;
      target?: string;
      id?: string;
    } = {},
  ) {
    const actor = options.actor ?? actorContext.getStore() ?? actorFor();
    const row: ActivityLog = {
      id: options.id ?? randomUUID(),
      createdAt: Date.now(),
      actor,
      action,
      summary,
      ...(options.storeId ? { storeId: options.storeId } : {}),
      target: options.target ?? "",
    };
    await this.db.put("activityLogs", row);
    const policy = await this.policy();
    if (action === "failed_sign_in") {
      const count = (await this.db.list<ActivityLog>("activityLogs")).filter(
        (item) =>
          item.action === action &&
          item.actor.email === actor.email &&
          item.createdAt >= Date.now() - policy.activityWindowMinutes * 60000,
      ).length;
      if (count >= policy.failedSignIns)
        await this.anomaly(
          `signin:${actor.email}`,
          "Repeated failed sign-ins",
          `${count} failed attempts within ${policy.activityWindowMinutes} minutes for ${actor.email || "an unrecognised address"}.`,
        );
    } else if (actor.role !== "system") {
      if (
        policy.alertOnSensitiveChanges &&
        [
          "email_change",
          "payment_settings_change",
          "budget_change",
          "monitoring_settings_change",
        ].includes(action)
      )
        await this.anomaly(
          `${action}:${row.target}`,
          "Sensitive account or admin change",
          `${actor.email} (${actor.role}): ${summary}`,
        );
      if (
        ["voucher_assignment", "report_export", "logs_delete"].includes(action)
      ) {
        const count = (await this.db.list<ActivityLog>("activityLogs")).filter(
          (item) =>
            item.action === action &&
            item.actor.id === actor.id &&
            item.createdAt >= Date.now() - policy.activityWindowMinutes * 60000,
        ).length;
        if (count >= policy.bulkActions)
          await this.anomaly(
            `${action}:${actor.id}`,
            "Unusual account or admin activity",
            `${actor.email}: ${count} ${action.replaceAll("_", " ")} events within ${policy.activityWindowMinutes} minutes.`,
          );
      }
    }
    return row;
  }
  async capture(kind: string, before: any, after: any) {
    const actor = actorContext.getStore();
    if (
      kind === "checkouts" &&
      after &&
      (!before ||
        before.status !== after.status ||
        before.square?.paymentId !== after.square?.paymentId)
    ) {
      const c = after as Checkout;
      await this.payment({
        id: `checkout:${c.id}`,
        createdAt: c.createdAt,
        updatedAt: Date.now(),
        storeId: c.storeId,
        provider: "app",
        providerId: c.id,
        checkoutId: c.id,
        kind: "payment",
        state:
          c.status === "fulfilled"
            ? "successful"
            : c.status === "cancelled"
              ? "cancelled"
              : "pending",
        amount: c.amount,
        currency: c.currency,
        method:
          c.payment ??
          (c.square
            ? `square/${c.square.method ?? "card"}`
            : c.stripeId
              ? "stripe"
              : "checkout"),
        orderNumber: c.orderNumber,
        issues: [],
      });
    }
    if (!actor || actor.role === "system" || !after) return;
    if (kind === "users" && before && before.email !== after.email)
      await this.activity("email_change", "Account email address changed.", {
        target: after.id,
        storeId: after.storeId,
      });
    if (
      kind === "vouchers" &&
      after.email &&
      ((before && before.email !== after.email) ||
        (!before && ["owner", "admin"].includes(actor.role)))
    )
      await this.activity(
        "voucher_assignment",
        "Voucher assigned to another account.",
        { target: after.id, storeId: after.storeId },
      );
    if (
      kind === "paymentIntegrations" ||
      (kind === "stores" &&
        before &&
        ["onlinePaymentsEnabled", "paymentProvider", "currency"].some(
          (field) => before[field] !== after[field],
        ))
    )
      await this.activity(
        "payment_settings_change",
        "Cafe payment settings changed.",
        { target: after.id, storeId: kind === "stores" ? after.id : after.id },
      );
  }
  async payment(row: PaymentLog) {
    assert(
      Number.isSafeInteger(row.amount) &&
        row.amount >= 0 &&
        /^[A-Z]{3}$/i.test(row.currency),
      "Invalid payment observation.",
    );
    await this.db.atomic(async () => {
      const previous = await this.db.get<PaymentLog>("paymentLogs", row.id);
      await this.db.put("paymentLogs", {
        ...row,
        currency: row.currency.toUpperCase(),
        createdAt: previous?.createdAt ?? row.createdAt,
      });
    });
  }
  async reconcile() {
    return this.db.atomic(() => this.reconcileAtomic());
  }
  private async reconcileAtomic() {
    const policy = await this.policy();
    const checkouts = await this.db.list<Checkout>("checkouts"),
      orders = await this.db.list<Order>("orders");
    for (const c of checkouts)
      if (!(await this.db.get("paymentLogs", `checkout:${c.id}`)))
        await this.capture("checkouts", null, c);
    const rows = await this.db.list<PaymentLog>("paymentLogs");
    for (const row of rows) {
      const issues: string[] = [];
      const c = checkouts.find((c) => c.id === row.checkoutId);
      if (row.attribution === "unattributed")
        issues.push("Unattributed provider payment; ownership needs review");
      if (row.kind === "payment" && row.state === "successful") {
        if (
          !c &&
          row.provider !== "app" &&
          row.attribution !== "unattributed" &&
          Date.now() - row.createdAt > policy.paymentGraceMinutes * 60000
        )
          issues.push("Payment received without an app checkout");
        if (
          c &&
          Date.now() - row.createdAt > policy.paymentGraceMinutes * 60000 &&
          ((c.type === "order" &&
            !orders.some((order) => order.id === c.result?.id)) ||
            c.status !== "fulfilled")
        )
          issues.push(
            "Payment received without completed order or voucher purchase",
          );
        if (
          c &&
          row.provider !== "app" &&
          (c.amount !== row.amount || c.currency.toUpperCase() !== row.currency)
        )
          issues.push("Payment amount or currency mismatch");
        if (
          row.provider !== "app" &&
          c &&
          rows.some(
            (other) =>
              other.id !== row.id &&
              other.provider !== "app" &&
              other.kind === "payment" &&
              other.state === "successful" &&
              other.checkoutId === c.id &&
              other.providerId !== row.providerId,
          )
        )
          issues.push("Possible duplicate charge for one checkout");
      }
      if (row.kind === "refund" && row.state === "failed")
        issues.push("Refund failed");
      if (
        row.kind === "payment" &&
        row.state === "pending" &&
        Date.now() - row.createdAt > policy.pendingPaymentMinutes * 60000 &&
        c?.payload.cashPending !== true
      )
        issues.push("Payment has remained pending beyond the alert threshold");
      if (JSON.stringify(issues) !== JSON.stringify(row.issues))
        await this.db.put("paymentLogs", { ...row, issues });
      for (const issue of issues)
        await this.anomaly(
          `payment:${issue.includes("duplicate") ? row.checkoutId : row.id}:${issue}`,
          "Payment anomaly",
          `${issue}. Cafe: ${row.storeId ?? "unassigned"}. Checkout: ${row.checkoutId ?? "missing"}. Provider reference: ${row.providerId}.`,
          "payments",
        );
    }
  }
  private filter(body: any) {
    let range: { start: number; endExclusive: number } | undefined;
    if (body?.startDate || body?.endDate) {
      try {
        range = calendarDateRange(body.startDate, body.endDate, "UTC");
      } catch {
        throw new AppError("Choose valid start and end dates.");
      }
      assert(
        range.endExclusive - range.start <= 366 * 86400000,
        "Choose a date range of no more than 12 months.",
      );
    }
    assert(
      body?.storeId === undefined || typeof body.storeId === "string",
      "Choose a cafe.",
    );
    return { range, storeId: body?.storeId as string | undefined };
  }
  async report(
    user: User,
    kind: ReportKind,
    body: any,
    all = false,
  ): Promise<OperationsReport<any>> {
    this.domain.require(user, ["admin"]);
    const { range, storeId } = this.filter(body);
    const states =
      kind === "payments" ? paymentStates(body?.states) : undefined;
    const tombstones = new Set(
      (await this.db.list<{ id: string }>("reportDeletions")).map((r) => r.id),
    );
    let rows = await this.db.list<PaymentLog | ActivityLog>(collection(kind));
    if (kind === "payments") {
      const paid = rows as PaymentLog[];
      const observed = new Set(
        paid
          .filter(
            (r) => r.provider !== "app" && r.kind === "payment" && r.checkoutId,
          )
          .map((r) => r.checkoutId),
      );
      rows = paid.filter(
        (r) => r.provider !== "app" || !observed.has(r.checkoutId),
      );
    } else {
      // Scope the table, pagination and CSV to the actor's recorded account role.
      // Keep the full audit stream available to anomaly detection.
      rows = (rows as ActivityLog[]).filter(isAccountActivity);
    }
    rows = rows
      .filter(
        (r) =>
          !tombstones.has(`${kind}:${r.id}`) &&
          (!storeId || r.storeId === storeId) &&
          (!range ||
            (r.createdAt >= range.start && r.createdAt < range.endExclusive)) &&
          (!body?.state || ("state" in r && r.state === body.state)) &&
          (states === undefined || ("state" in r && states.includes(r.state))),
      )
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
    const page = body?.page ?? 1;
    assert(Number.isInteger(page) && page >= 1, "Choose a valid report page.");
    return {
      rows: all ? rows : rows.slice((page - 1) * 50, page * 50),
      total: rows.length,
      page,
      pages: Math.max(1, Math.ceil(rows.length / 50)),
      pageSize: 50,
      timeZone: "UTC",
      ...(kind === "payments"
        ? {
            coverage:
              "App checkout history and verified provider observations. Provider sync status is shown separately; missing provider data is not a zero balance.",
          }
        : {}),
    };
  }
  async paymentTrends(user: User, body: any): Promise<PaymentTrendsReport> {
    this.domain.require(user, ["admin"]);
    assert(
      typeof body?.storeId === "string" && body.storeId.length > 0,
      "Select a cafe to generate the payments graph.",
    );
    const store = await this.db.get<Store>("stores", body.storeId);
    assert(store, "Select an existing cafe.");
    const defaults = defaultPaymentDates();
    const startDate = body.startDate ?? defaults.startDate;
    const endDate = body.endDate ?? defaults.endDate;
    const filters = {
      storeId: store.id,
      startDate,
      endDate,
      states: paymentStates(body.states) ?? [...PAYMENT_STATES],
    };
    // Validate the full range and statuses before reconciling or generating data.
    const { range } = this.filter(filters);
    await this.reconcile();
    const report = await this.report(user, "payments", filters, true);
    const points: PaymentTrendsReport["points"] = [];
    for (let at = range!.start; at < range!.endExclusive; at += 86400000)
      points.push({
        date: new Date(at).toISOString().slice(0, 10),
        counts: emptyPaymentCounts(),
      });
    const byDate = new Map(points.map((point) => [point.date, point.counts]));
    const totals = emptyPaymentCounts();
    for (const row of report.rows as PaymentLog[]) {
      const counts = byDate.get(
        new Date(row.createdAt).toISOString().slice(0, 10),
      );
      if (counts) {
        counts[row.state]++;
        totals[row.state]++;
      }
    }
    return {
      storeId: store.id,
      storeName: store.name,
      startDate,
      endDate,
      timeZone: "UTC",
      states: filters.states,
      points,
      totals,
      total: report.total,
      coverage: report.coverage,
    };
  }
  async deleteLogs(user: User, kind: ReportKind, body: any) {
    this.domain.require(user, ["admin"]);
    assert(body?.confirm === true, "Confirm removal of these report logs.");
    assert(
      Array.isArray(body.ids) &&
        new Set(body.ids).size === body.ids.length &&
        body.ids.length > 0 &&
        body.ids.length <= 500 &&
        body.ids.every((id: unknown) => typeof id === "string"),
      "Select up to 500 report logs.",
    );
    return this.db.atomic(async () => {
      const available = (await this.report(user, kind, body, true)).rows;
      assert(
        body.ids.every((id: string) => available.some((r) => r.id === id)),
        "Some selected logs no longer match the report.",
        409,
      );
      for (const id of body.ids)
        await this.db.put("reportDeletions", {
          id: `${kind}:${id}`,
          deletedAt: Date.now(),
          actorId: user.id,
        });
      await this.activity(
        "logs_delete",
        `${body.ids.length} ${kind} report logs removed from view.`,
        { actor: actorFor(user), target: kind },
      );
      return { removed: body.ids.length };
    });
  }
  async deleteAllAccountActivity(user: User, body: any) {
    this.domain.require(user, ["admin"]);
    assert(
      body?.confirm === true,
      "Confirm deletion of all Account activity logs.",
    );
    return this.db.atomic(async () => {
      // Read the raw collection so filters, pagination and previous report
      // removals cannot leave Customer/Owner activity behind.
      const rows = (await this.db.list<ActivityLog>("activityLogs")).filter(
        isAccountActivity,
      );
      for (const row of rows) {
        await this.db.delete("activityLogs", row.id);
        await this.db.delete("reportDeletions", `activity:${row.id}`);
      }
      await this.activity(
        "logs_delete",
        `${rows.length} Account activity logs permanently deleted across all cafes and dates.`,
        { actor: actorFor(user), target: "activity" },
      );
      return { deleted: rows.length };
    });
  }
  async export(user: User, kind: ReportKind, body: any) {
    const report = await this.report(user, kind, body, true);
    const rows =
      kind === "payments"
        ? [
            [
              "Time (UTC)",
              "Cafe ID",
              "Provider",
              "Reference",
              "Checkout",
              "Kind",
              "Status",
              "Amount (minor units)",
              "Currency",
              "Anomalies",
            ],
            ...report.rows.map((r: PaymentLog) => [
              new Date(r.createdAt).toISOString(),
              r.storeId ?? "",
              r.provider,
              r.providerId,
              r.checkoutId ?? "",
              r.kind,
              r.state,
              r.amount,
              r.currency,
              r.issues.join("; "),
            ]),
          ]
        : [
            [
              "Time (UTC)",
              "Cafe ID",
              "Actor",
              "Actor ID",
              "Role",
              "Action",
              "Target",
              "Summary",
            ],
            ...report.rows.map((r: ActivityLog) => [
              new Date(r.createdAt).toISOString(),
              r.storeId ?? "",
              r.actor.email,
              r.actor.id,
              r.actor.role,
              r.action,
              r.target,
              r.summary,
            ]),
          ];
    const csv =
      "\uFEFF" +
      rows
        .map((row) =>
          row
            .map((cell: any) => {
              let value = String(cell);
              if (/^[\s]*[=+@-]/.test(value)) value = "'" + value;
              return '"' + value.replaceAll('"', '""') + '"';
            })
            .join(","),
        )
        .join("\r\n") +
      "\r\n";
    await this.activity(
      "report_export",
      `${kind} report exported (${report.total} rows).`,
      {
        actor: actorFor(user),
        storeId: body.storeId || undefined,
        target: kind,
      },
    );
    return { csv, filename: `my-cafe-${kind}-${Date.now()}.csv` };
  }
}

// Selected business mutations and their audit entry commit in one transaction.
// No request bodies, passwords, voucher codes or payment credentials enter logs.
export class AuditedStorage implements Storage {
  readScope<T>(fn: () => T): T {
    return this.base.readScope ? this.base.readScope(fn) : fn();
  }
  getAsset(hash: string): Promise<Buffer | undefined> {
    return this.watch("asset-read", "menuAssets", async () =>
      this.base.getAsset
        ? this.base.getAsset(hash)
        : this.base
            .get<{ data: string }>("menuAssets", hash)
            .then((row) => (row ? Buffer.from(row.data, "base64") : undefined)),
    );
  }
  async putAsset(hash: string, bytes: Buffer) {
    await this.watch("asset-write", "menuAssets", () =>
      this.base.putAsset
        ? this.base.putAsset(hash, bytes)
        : this.base
            .put("menuAssets", { id: hash, data: bytes.toString("base64") })
            .then(() => {}),
    );
  }
  private failures = new WeakSet<object>();
  private async watch<T>(
    operation: string,
    kind: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= 500) {
        if (typeof error === "object" && error && !this.failures.has(error)) {
          this.failures.add(error);
          if (process.env.MONITORING_TELEMETRY === "1")
            process.stderr.write(
              JSON.stringify({
                kind: "database_failure",
                operation,
                collection: kind,
                requestId: requestContext.getStore()?.requestId,
                ...safeErrorDetails(error),
                at: Date.now(),
              }) + "\n",
            );
        }
      }
      throw error;
    }
  }
  constructor(
    private base: Storage,
    private monitor: Monitoring,
  ) {}
  initialize() {
    return this.watch("initialize", "database", () => this.base.initialize());
  }
  list<T>(kind: string) {
    return this.watch("list", kind, () => this.base.list<T>(kind));
  }
  get<T>(kind: string, id: string) {
    return this.watch("get", kind, () => this.base.get<T>(kind, id));
  }
  atomic<T>(fn: () => Promise<T>) {
    return this.watch("transaction", "database", () =>
      this.base.atomic(async () => {
        try {
          return await fn();
        } catch (error) {
          if (typeof error === "object" && error) this.failures.add(error);
          throw error;
        }
      }),
    );
  }
  delete(kind: string, id: string) {
    return this.watch("delete", kind, () => this.base.delete(kind, id));
  }
  close() {
    return this.base.close();
  }
  async put<T extends { id: string }>(kind: string, row: T): Promise<T> {
    if (
      ![
        "checkouts",
        "users",
        "vouchers",
        "stores",
        "paymentIntegrations",
      ].includes(kind)
    )
      return this.watch("put", kind, () => this.base.put(kind, row));
    return this.atomic(async () => {
      const previous = await this.get(kind, row.id);
      const result = await this.watch("put", kind, () =>
        this.base.put(kind, row),
      );
      await this.monitor.capture(kind, previous, result);
      return result;
    });
  }
}
