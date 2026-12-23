import { randomUUID } from "node:crypto";
import { assert, type Domain, type Checkout } from "./domain";
import type { User } from "../src/types";
import type { PaymentLog } from "../src/monitoring";
import type { SquarePayments } from "./square";
import { calendarDateRange } from "../src/order-reports";
import { actorFor } from "./monitoring";
interface Task {
  provider: "square" | "stripe";
  kind: "payments" | "refunds" | "session" | "refund-parent";
  refund?: {
    id: string;
    payment_id: string;
    status: string;
    created_at: string;
    amount_money: { amount: number; currency: string };
  };
  storeId?: string;
  sessionId?: string;
  checkoutId?: string;
  cursor?: string;
  attempts?: number;
}
interface SyncState {
  id: string;
  startedAt: number;
  completedAt?: number;
  start: string;
  end: string;
  tasks: Task[];
  completed: number;
  imported: number;
  warnings: string[];
  lease?: string;
  leaseUntil?: number;
}
export class PaymentMonitoring {
  constructor(
    private domain: Domain,
    private square: SquarePayments,
    private stripe: any,
  ) {}
  private get db() {
    return this.domain.db;
  }
  async status() {
    const value = await this.db.get<SyncState>("monitoring", "provider-sync");
    return value
      ? {
          startedAt: value.startedAt,
          completedAt: value.completedAt,
          remaining: value.tasks.length,
          completed: value.completed,
          imported: value.imported,
          warnings: value.warnings,
        }
      : null;
  }
  async start(user: User, body: any) {
    this.domain.require(user, ["admin"]);
    return this.begin(body, actorFor(user));
  }
  private async begin(body: any, actor: import("../src/monitoring").Actor) {
    let range = { start: Date.now() - 30 * 86400000, endExclusive: Date.now() };
    if (body?.startDate || body?.endDate) {
      try {
        range = calendarDateRange(body.startDate, body.endDate, "UTC");
      } catch {
        assert(false, "Choose valid sync dates.");
      }
      assert(
        range.endExclusive - range.start <= 366 * 86400000,
        "Sync at most 12 months at a time.",
      );
    }
    assert(
      body?.storeId === undefined || typeof body.storeId === "string",
      "Choose a cafe.",
    );
    const existing = await this.db.get<SyncState>(
      "monitoring",
      "provider-sync",
    );
    if (existing?.tasks.length) return this.run(10000);
    const integrations = await this.db.list<{
        id: string;
        configured: boolean;
      }>("paymentIntegrations"),
      checkouts = await this.db.list<Checkout>("checkouts");
    const tasks: Task[] = integrations
      .filter((c) => c.configured && (!body?.storeId || body.storeId === c.id))
      .flatMap((c) =>
        (["payments", "refunds"] as const).map((kind) => ({
          provider: "square" as const,
          storeId: c.id,
          kind,
        })),
      );
    if (this.stripe) {
      for (const c of checkouts.filter(
        (c) =>
          c.stripeId &&
          c.createdAt >= range.start &&
          c.createdAt < range.endExclusive &&
          (!body?.storeId || body.storeId === c.storeId),
      ))
        tasks.push({
          provider: "stripe",
          kind: "session",
          storeId: c.storeId,
          sessionId: c.stripeId,
          checkoutId: c.id,
        });
      tasks.push(
        { provider: "stripe", kind: "payments" },
        { provider: "stripe", kind: "refunds" },
      );
    }
    await this.db.put("monitoring", {
      id: "provider-sync",
      startedAt: Date.now(),
      start: new Date(range.start).toISOString(),
      end: new Date(Math.min(range.endExclusive, Date.now())).toISOString(),
      tasks,
      completed: 0,
      imported: 0,
      warnings: [],
      ...(!tasks.length ? { completedAt: Date.now() } : {}),
    } as SyncState);
    await this.domain.monitoring.activity(
      "payment_sync",
      "Payment provider reconciliation requested.",
      { actor, storeId: body?.storeId, target: "providers" },
    );
    return this.run(10000);
  }
  async scheduled() {
    const state = await this.db.get<SyncState>("monitoring", "provider-sync");
    if (state?.tasks.length) return this.run(20000);
    // The service actor schedules a fresh overlap window without changing business records.
    return this.begin({}, actorFor());
  }
  async run(budgetMs = 10000) {
    const lease = randomUUID(),
      now = Date.now();
    const claimed = await this.db.atomic(async () => {
      const state = await this.db.get<SyncState>("monitoring", "provider-sync");
      if (!state || !state.tasks.length || (state.leaseUntil ?? 0) > now)
        return false;
      await this.db.put("monitoring", {
        ...state,
        lease,
        leaseUntil: now + 60000,
      });
      return true;
    });
    if (!claimed) return this.status();
    const deadline = now + budgetMs;
    try {
      do {
        const state = (await this.db.get<SyncState>(
          "monitoring",
          "provider-sync",
        ))!;
        if (!state.tasks.length) break;
        const task = state.tasks[0];
        let cursor: string | undefined;
        let imported = 0;
        let error = false;
        const parentTasks: Task[] = [];
        try {
          const result = await this.page(task, state.start, state.end);
          cursor = result.cursor;
          assert(
            !cursor || cursor !== task.cursor,
            "Provider pagination did not advance.",
          );
          await this.db.atomic(async () => {
            const checkouts = await this.db.list<Checkout>("checkouts");
            for (const raw of result.rows) {
              const row = await this.observation(
                task,
                raw,
                checkouts,
                result.applicationId,
              );
              if (row) {
                await this.domain.monitoring.payment(row);
                imported++;
              } else if (
                task.provider === "square" &&
                task.kind === "refunds" &&
                typeof raw.payment_id === "string" &&
                typeof raw.id === "string"
              ) {
                parentTasks.push({
                  provider: "square",
                  kind: "refund-parent",
                  storeId: task.storeId,
                  refund: {
                    id: raw.id,
                    payment_id: raw.payment_id,
                    status: String(raw.status),
                    created_at: String(raw.created_at),
                    amount_money: {
                      amount: raw.amount_money?.amount,
                      currency: raw.amount_money?.currency,
                    },
                  },
                });
              }
            }
          });
        } catch {
          imported = 0;
          error = true;
        }
        await this.db.atomic(async () => {
          const current = (await this.db.get<SyncState>(
            "monitoring",
            "provider-sync",
          ))!;
          if (current.lease !== lease) return;
          const tasks = [...current.tasks];
          let completed = current.completed;
          const warnings = [...current.warnings];
          if (error) {
            const attempts = (task.attempts ?? 0) + 1;
            if (attempts < 3) tasks[0] = { ...task, attempts };
            else {
              tasks.shift();
              completed++;
              warnings.push(
                `${task.provider} ${task.kind} sync unavailable${task.storeId ? ` for cafe ${task.storeId}` : ""}; coverage is incomplete.`,
              );
            }
          } else if (cursor) tasks[0] = { ...task, cursor, attempts: 0 };
          else {
            tasks.shift();
            completed++;
          }
          if (!error) tasks.push(...parentTasks);
          await this.db.put("monitoring", {
            ...current,
            tasks,
            completed,
            imported: current.imported + imported,
            warnings,
            ...(!tasks.length ? { completedAt: Date.now() } : {}),
          });
        });
        if (error) break;
      } while (Date.now() < deadline);
    } finally {
      await this.db.atomic(async () => {
        const state = await this.db.get<SyncState>(
          "monitoring",
          "provider-sync",
        );
        if (state?.lease === lease)
          await this.db.put("monitoring", { ...state, leaseUntil: 0 });
      });
    }
    await this.domain.monitoring.reconcile();
    return this.status();
  }
  private async page(
    task: Task,
    start: string,
    end: string,
  ): Promise<{ rows: any[]; cursor?: string; applicationId?: string }> {
    if (task.provider === "square" && task.kind === "refund-parent") {
      const result = await this.square.monitoringPayment(
        task.storeId!,
        task.refund!.payment_id,
      );
      assert(result.payment, "Provider refund payment is unavailable.");
      return {
        applicationId: result.applicationId,
        rows: [
          { ...result.payment, __kind: "payment" },
          {
            ...task.refund,
            __kind: "refund",
            application_details: result.payment.application_details,
            reference_id: result.payment.reference_id,
            order_id: result.payment.order_id,
          },
        ],
      };
    }
    if (task.provider === "square")
      return this.square.monitoringPage(
        task.storeId!,
        task.kind as "payments" | "refunds",
        start,
        end,
        task.cursor,
      );
    if (task.kind === "session") {
      const session = await this.stripe.checkout.sessions.retrieve(
        task.sessionId,
        {},
        { timeout: 8000, maxNetworkRetries: 1 },
      );
      const intent =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id;
      if (intent)
        await this.db.put("stripeLinks", {
          id: intent,
          checkoutId: task.checkoutId,
          storeId: task.storeId,
        });
      return { rows: [] };
    }
    const options = {
      limit: 100,
      created: {
        gte: Math.floor(Date.parse(start) / 1000),
        lte: Math.floor(Date.parse(end) / 1000),
      },
      ...(task.cursor ? { starting_after: task.cursor } : {}),
    };
    const result =
      task.kind === "payments"
        ? await this.stripe.charges.list(options, {
            timeout: 8000,
            maxNetworkRetries: 1,
          })
        : await this.stripe.refunds.list(
            {
              ...options,
              expand: ["data.charge"],
            },
            { timeout: 8000, maxNetworkRetries: 1 },
          );
    return {
      rows: result.data,
      cursor: result.has_more ? result.data.at(-1)?.id : undefined,
    };
  }
  private async observation(
    task: Task,
    raw: any,
    checkouts: Checkout[],
    applicationId?: string,
  ): Promise<PaymentLog | null> {
    const refund =
      task.kind === "refunds" ||
      (task.kind === "refund-parent" && raw.__kind !== "payment");
    let c: Checkout | undefined;
    let parentPaymentId: string | undefined;
    let attributable = false;
    if (task.provider === "square") {
      parentPaymentId = refund ? raw.payment_id : undefined;
      c = checkouts.find(
        (c) =>
          c.storeId === task.storeId &&
          (c.id === raw.reference_id ||
            c.square?.paymentId === (refund ? raw.payment_id : raw.id) ||
            (!!raw.order_id && c.square?.orderId === raw.order_id)),
      );
      if (refund && !c) {
        const parent = (await this.db.list<PaymentLog>("paymentLogs")).find(
          (p) =>
            p.provider === "square" &&
            p.storeId === task.storeId &&
            p.providerId === raw.payment_id,
        );
        c = checkouts.find((c) => c.id === parent?.checkoutId);
      }
      attributable =
        !!c || raw.application_details?.application_id === applicationId;
      // A location may also process ordinary POS sales; don't mark those as orphan app orders.
      if (!attributable) return null;
    } else {
      const charge =
        refund && typeof raw.charge === "object" ? raw.charge : raw;
      const intent =
        typeof charge.payment_intent === "string"
          ? charge.payment_intent
          : charge.payment_intent?.id;
      const link = intent
        ? await this.db.get<{ checkoutId: string }>("stripeLinks", intent)
        : undefined;
      c = checkouts.find(
        (c) =>
          c.id === charge.metadata?.checkoutId ||
          (c.stripePaymentIntent === intent && !!intent) ||
          c.id === link?.checkoutId,
      );
      parentPaymentId = refund
        ? typeof raw.charge === "string"
          ? raw.charge
          : raw.charge?.id
        : undefined;
      attributable = !!c || charge.metadata?.application === "my-cafe";
    }
    const status = String(raw.status).toUpperCase();
    const fullyRefunded =
      !refund &&
      (raw.refunded === true ||
        (raw.refunded_money?.amount >= raw.amount_money?.amount &&
          raw.amount_money?.amount > 0));
    const state = fullyRefunded
      ? "refunded"
      : refund
        ? status === "COMPLETED" || status === "SUCCEEDED"
          ? "refunded"
          : status === "FAILED" ||
              status === "REJECTED" ||
              status === "CANCELED"
            ? "failed"
            : "pending"
        : status === "COMPLETED" || status === "SUCCEEDED"
          ? "successful"
          : status === "FAILED"
            ? "failed"
            : status === "CANCELED"
              ? "cancelled"
              : "pending";
    const amount = raw.amount_money?.amount ?? raw.amount;
    const currency = raw.amount_money?.currency ?? raw.currency;
    if (
      !Number.isSafeInteger(amount) ||
      typeof currency !== "string" ||
      typeof raw.id !== "string"
    )
      throw Error("Invalid provider payment data");
    const createdAt =
      typeof raw.created === "number"
        ? raw.created * 1000
        : Date.parse(raw.created_at);
    if (!Number.isFinite(createdAt))
      throw Error("Invalid provider payment time");
    return {
      id: `${task.provider}:${task.storeId ?? "platform"}:${raw.id}`,
      createdAt,
      updatedAt: Date.now(),
      storeId: c?.storeId ?? task.storeId ?? raw.metadata?.storeId,
      provider: task.provider,
      providerId: raw.id,
      checkoutId: c?.id ?? raw.reference_id ?? raw.metadata?.checkoutId,
      kind: refund ? "refund" : "payment",
      state,
      amount,
      currency,
      orderNumber: c?.orderNumber,
      issues: [],
      parentPaymentId,
      attribution: attributable ? "app" : "unattributed",
    };
  }
}
