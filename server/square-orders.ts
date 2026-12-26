import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { assert, type Checkout, type Domain } from "./domain";
import type { SquarePayments } from "./square";
import {
  queueSquareOrder,
  SQUARE_ORDER_LOCATION,
  SQUARE_WEBHOOK_URL,
  type SquareOrderJob,
  type SquareOrderState,
} from "./square-order-outbox";

interface WebhookJob {
  id: string;
  orderId: string;
  locationId: string;
  createdAt: number;
  processedAt?: number;
  attempts: number;
  nextAttempt?: number;
}

export class SquareOrders {
  constructor(
    private d: Domain,
    private square: SquarePayments,
    private signatureKey = () => process.env.SQUARE_WEBHOOK_SIGNATURE_KEY,
    private notificationUrl = () =>
      process.env.SQUARE_WEBHOOK_URL ?? SQUARE_WEBHOOK_URL,
  ) {}

  async acceptWebhook(raw: Buffer, signature: string) {
    const key = this.signatureKey();
    assert(key, "Square webhook is not configured.", 503);
    const expected = createHmac("sha256", key)
      .update(this.notificationUrl())
      .update(raw)
      .digest();
    const supplied = Buffer.from(signature, "base64");
    assert(
      supplied.length === expected.length &&
        timingSafeEqual(expected, supplied),
      "Invalid Square webhook signature.",
      403,
    );
    let event: any;
    try {
      event = JSON.parse(raw.toString("utf8"));
    } catch {
      assert(false, "Invalid Square event.");
    }
    assert(
      typeof event.event_id === "string" &&
        /^[A-Za-z0-9_-]{1,128}$/.test(event.event_id),
      "Invalid Square event ID.",
    );
    if (!["order.updated", "order.fulfillment.updated"].includes(event.type))
      return;
    const object = event.data?.object;
    const update = object?.order_updated ?? object?.order_fulfillment_updated;
    if (update?.location_id !== SQUARE_ORDER_LOCATION) return;
    assert(
      typeof update.order_id === "string" &&
        /^[A-Za-z0-9_-]{1,192}$/.test(update.order_id),
      "Invalid Square order ID.",
    );
    await this.d.db.atomic(async () => {
      if (await this.d.db.get("squareWebhookEvents", event.event_id)) return;
      await this.d.db.put<WebhookJob>("squareWebhookEvents", {
        id: event.event_id,
        orderId: update.order_id,
        locationId: update.location_id,
        createdAt: Date.now(),
        attempts: 0,
      });
    });
  }

  private async connection(job: SquareOrderJob) {
    const connection = await this.square.ordersConnection(
      job.storeId,
      job.environment,
    );
    assert(
      connection &&
        connection.locationId === SQUARE_ORDER_LOCATION &&
        connection.environment === job.environment &&
        connection.currency ===
          job.body.order.line_items[0].base_price_money.currency,
      "The cafe Square connection changed. Review order synchronization.",
      409,
    );
    return connection;
  }

  async ensureCheckout(c: Checkout) {
    const job = await this.d.db.atomic(() => queueSquareOrder(this.d, c));
    if (!job) return;
    if (job.squareId) return job.squareId;
    const connection = await this.connection(job);
    const { order } = await connection.call("/orders", "POST", job.body);
    assert(
      order?.id &&
        order.location_id === SQUARE_ORDER_LOCATION &&
        order.reference_id === c.orderNumber &&
        order.total_money?.amount === c.amount &&
        order.total_money?.currency === c.currency.toUpperCase(),
      "Square order does not match the cafe checkout.",
      409,
    );
    await this.d.db.atomic(async () => {
      const current = (await this.d.db.get<SquareOrderJob>(
        "squareOrders",
        c.id,
      ))!;
      assert(
        !current.squareId || current.squareId === order.id,
        "Square order identity changed.",
        409,
      );
      await this.d.db.put("squareOrders", { ...current, squareId: order.id });
    });
    return order.id as string;
  }

  private validateOrder(job: SquareOrderJob, remote: any) {
    assert(
      remote?.id === job.squareId &&
        remote.location_id === SQUARE_ORDER_LOCATION &&
        remote.reference_id === job.body.order.reference_id &&
        Number.isInteger(remote.version),
      "Square order identity mismatch.",
      409,
    );
    return remote;
  }

  private async observe(jobId: string, remote: any) {
    await this.d.db.atomic(async () => {
      const job = (await this.d.db.get<SquareOrderJob>("squareOrders", jobId))!;
      this.validateOrder(job, remote);
      if (remote.version <= (job.observedVersion ?? -1)) return;
      const pickup = remote.fulfillments?.find(
        (f: any) => f.uid === "my-local-cafe-pickup" && f.type === "PICKUP",
      );
      const state: SquareOrderState | undefined =
        remote.state === "CANCELED" || pickup?.state === "CANCELED"
          ? "CANCELED"
          : remote.state === "COMPLETED" || pickup?.state === "COMPLETED"
            ? "COMPLETED"
            : undefined;
      if (job.localOrderId && (state || pickup?.state === "PREPARED"))
        await this.d.squareOrderStatus(
          job.localOrderId,
          state === "CANCELED"
            ? "cancelled"
            : state === "COMPLETED"
              ? "done"
              : "ready",
        );
      await this.d.db.put("squareOrders", {
        ...job,
        observedVersion: remote.version,
        observedFulfillmentState: pickup?.state,
        ...(state
          ? {
              appliedState: state,
              desiredState: state,
              updateAttempt: undefined,
            }
          : {}),
      });
    });
  }

  private async syncJob(original: SquareOrderJob) {
    const c = await this.d.db.get<Checkout>("checkouts", original.id);
    if (!c || c.status === "pending") return;
    if (c.status === "cancelled" && !original.squareId) return;
    const squareId = original.squareId ?? (await this.ensureCheckout(c));
    let job = (await this.d.db.get<SquareOrderJob>(
      "squareOrders",
      original.id,
    ))!;
    const connection = await this.connection(job);
    if (c.status === "fulfilled" && c.amount === 0 && !job.syncedAt)
      await connection.call(
        `/orders/${encodeURIComponent(squareId!)}/pay`,
        "POST",
        { idempotency_key: job.payKey },
      );
    let { order } = await connection.call(
      `/orders/${encodeURIComponent(squareId!)}`,
    );
    this.validateOrder(job, order);
    // Observe the current provider version before deciding what to send. A newer
    // POS terminal status wins over a stale browser action.
    await this.observe(job.id, order);
    job = (await this.d.db.get<SquareOrderJob>("squareOrders", job.id))!;
    const desired = c.status === "cancelled" ? "CANCELED" : job.desiredState;
    const pickup = order.fulfillments?.find(
      (f: any) => f.uid === "my-local-cafe-pickup" && f.type === "PICKUP",
    );
    if (
      desired &&
      pickup?.state !== desired &&
      !["COMPLETED", "CANCELED"].includes(pickup?.state)
    ) {
      assert(pickup?.uid, "Square pickup fulfillment is missing.", 409);
      const attempt = await this.d.db.atomic(async () => {
        const current = (await this.d.db.get<SquareOrderJob>(
          "squareOrders",
          job.id,
        ))!;
        if (current.desiredState !== job.desiredState) return;
        const attempt = current.updateAttempt ?? {
          key: randomUUID(),
          version: order.version,
          state: desired,
          uid: pickup.uid,
        };
        await this.d.db.put("squareOrders", {
          ...current,
          updateAttempt: attempt,
        });
        return attempt;
      });
      if (!attempt) return;
      try {
        ({ order } = await connection.call(
          `/orders/${encodeURIComponent(squareId!)}`,
          "PUT",
          {
            idempotency_key: attempt.key,
            order: {
              location_id: SQUARE_ORDER_LOCATION,
              version: attempt.version,
              fulfillments: [{ uid: attempt.uid, state: attempt.state }],
            },
          },
        ));
      } catch (error) {
        if ((error as any).providerStatus === 409)
          await this.d.db.atomic(async () => {
            const current = (await this.d.db.get<SquareOrderJob>(
              "squareOrders",
              job.id,
            ))!;
            if (current.updateAttempt?.key === attempt.key)
              await this.d.db.put("squareOrders", {
                ...current,
                updateAttempt: undefined,
              });
          });
        throw error;
      }
      await this.observe(job.id, order);
    }
    await this.d.db.atomic(async () => {
      const current = (await this.d.db.get<SquareOrderJob>(
        "squareOrders",
        job.id,
      ))!;
      await this.d.db.put("squareOrders", {
        ...current,
        syncedAt: Date.now(),
        attempts: 0,
        nextAttempt: 0,
      });
    });
  }

  async process() {
    const now = Date.now();
    const deadline = now + 15000;
    for (const event of (
      await this.d.db.list<WebhookJob>("squareWebhookEvents")
    )
      .filter((e) => !e.processedAt && (e.nextAttempt ?? 0) <= now)
      .slice(0, 20)) {
      if (Date.now() >= deadline) break;
      try {
        const pending = await this.d.db.list<SquareOrderJob>("squareOrders");
        const job = pending.find((j) => j.squareId === event.orderId);
        if (!job) {
          if (
            pending.some((j) => !j.squareId) &&
            Date.now() - event.createdAt < 5 * 60000
          ) {
            await this.d.db.put("squareWebhookEvents", {
              ...event,
              nextAttempt: Date.now() + 30000,
            });
            continue;
          }
        } else {
          const { order } = await (
            await this.connection(job)
          ).call(`/orders/${encodeURIComponent(event.orderId)}`);
          await this.observe(job.id, order);
        }
        await this.d.db.put("squareWebhookEvents", {
          ...event,
          processedAt: Date.now(),
        });
      } catch {
        await this.d.db.put("squareWebhookEvents", {
          ...event,
          attempts: event.attempts + 1,
          nextAttempt:
            Date.now() +
            Math.min(3600000, 30000 * 2 ** Math.min(event.attempts, 7)),
        });
        await this.d.log(
          `Square order webhook requires attention: ${event.id}.`,
          "payments",
        );
      }
    }
    for (const job of (await this.d.db.list<SquareOrderJob>("squareOrders"))
      .filter(
        (j) =>
          (!j.syncedAt || j.desiredState !== j.appliedState) &&
          (j.nextAttempt ?? 0) <= now,
      )
      .slice(0, 20)) {
      if (Date.now() >= deadline) break;
      try {
        await this.syncJob(job);
      } catch {
        await this.d.db.atomic(async () => {
          const current = (await this.d.db.get<SquareOrderJob>(
            "squareOrders",
            job.id,
          ))!;
          await this.d.db.put("squareOrders", {
            ...current,
            attempts: current.attempts + 1,
            nextAttempt:
              Date.now() +
              Math.min(3600000, 30000 * 2 ** Math.min(current.attempts, 7)),
          });
        });
        await this.d.log(
          `Square order synchronization requires attention: ${job.id}.`,
          "payments",
        );
      }
    }
  }
}
