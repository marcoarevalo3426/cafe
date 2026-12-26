import { randomUUID } from "node:crypto";
import type { Checkout, Domain } from "./domain";
import type { Order } from "../src/types";

export const SQUARE_ORDER_LOCATION = "L107N115R739E";
export const SQUARE_WEBHOOK_SUBSCRIPTION =
  "wbhk_bd90d9d7caa94b7a93d1e0ab46806c06";
export const SQUARE_WEBHOOK_NAME = "my-local-cafe-webhook";
export const SQUARE_WEBHOOK_URL = "https://mylocalcafe.online/hooks";
export type SquareOrderState = "COMPLETED" | "CANCELED";
export interface SquareOrderJob {
  id: string;
  storeId: string;
  environment: "production" | "sandbox";
  body: any;
  payKey: string;
  squareId?: string;
  localOrderId?: string;
  observedVersion?: number;
  observedFulfillmentState?: string;
  desiredState?: SquareOrderState;
  appliedState?: SquareOrderState;
  updateAttempt?: {
    key: string;
    version: number;
    state: SquareOrderState;
    uid: string;
  };
  attempts: number;
  nextAttempt?: number;
  syncedAt?: number;
}

// Called in the checkout transaction: the immutable payload and UUID survive
// timeouts, process restarts and simultaneous worker/API retries.
export async function queueSquareOrder(
  d: Domain,
  c: Checkout,
  localOrder?: Order,
) {
  if (c.type !== "order") return;
  const previous = await d.db.get<SquareOrderJob>("squareOrders", c.id);
  if (previous) {
    if (localOrder && !previous.localOrderId) {
      const linked = await d.db.put("squareOrders", {
        ...previous,
        localOrderId: localOrder.id,
      });
      // A POS update can arrive after capture but before local fulfillment.
      if (linked.appliedState || linked.observedFulfillmentState === "PREPARED")
        await d.squareOrderStatus(
          localOrder.id,
          linked.appliedState === "CANCELED"
            ? "cancelled"
            : linked.appliedState === "COMPLETED"
              ? "done"
              : "ready",
        );
      return linked;
    }
    return previous;
  }
  const integration = await d.db.get<any>("paymentIntegrations", c.storeId);
  if (
    !integration ||
    integration.locationId !== SQUARE_ORDER_LOCATION ||
    (d.demo && integration.environment === "production")
  )
    return;
  // Legacy hosted checkouts already have a Square order. Never create a second
  // merchant order for an already-paid hosted checkout.
  if (c.square?.linkId) return;
  const user = await d.account(c.userId);
  const currency = c.currency.toUpperCase();
  const p = c.payload;
  const phone = String(p.customerPhone ?? user?.phone ?? "").trim();
  const discounts = [
    ["voucher-credit", "Voucher credit", p.voucherAmount ?? 0],
    ["coffee-reward", "Free coffee reward", p.coffeeRewardAmount ?? 0],
  ]
    .filter((entry) => Number(entry[2]) > 0)
    .map(([uid, name, amount]) => ({
      uid,
      name,
      scope: "ORDER",
      type: "FIXED_AMOUNT",
      amount_money: { amount, currency },
    }));
  const notes = p.lines
    .filter((l: any) => l.note)
    .map((l: any) => `${l.name}: ${l.note}`)
    .join("\n")
    .slice(0, 500);
  const job: SquareOrderJob = {
    id: c.id,
    storeId: c.storeId,
    environment: integration.environment,
    body: {
      idempotency_key: randomUUID(),
      order: {
        location_id: SQUARE_ORDER_LOCATION,
        reference_id: c.orderNumber,
        line_items: p.lines.map((l: any) => ({
          name: l.name,
          quantity: String(l.quantity),
          ...(l.description || l.note
            ? {
                note: [l.description, l.note]
                  .filter(Boolean)
                  .join(" · ")
                  .slice(0, 2000),
              }
            : {}),
          base_price_money: { amount: l.unitAmount, currency },
        })),
        ...(discounts.length ? { discounts } : {}),
        fulfillments: [
          {
            uid: "my-local-cafe-pickup",
            type: "PICKUP",
            state: "PROPOSED",
            pickup_details: {
              recipient: {
                display_name: p.orderName || user?.name || "Customer",
                ...(phone ? { phone_number: phone } : {}),
              },
              schedule_type: "ASAP",
              prep_time_duration: "PT0S",
              ...(notes ? { note: notes } : {}),
            },
          },
        ],
      },
    },
    payKey: randomUUID(),
    attempts: 0,
    ...(localOrder ? { localOrderId: localOrder.id } : {}),
  };
  return d.db.put("squareOrders", job);
}

export async function requestSquareOrderState(
  d: Domain,
  order: Order,
  state: SquareOrderState,
) {
  const job = (await d.db.list<SquareOrderJob>("squareOrders")).find(
    (j) => j.localOrderId === order.id,
  );
  if (job && job.desiredState !== state)
    await d.db.put("squareOrders", {
      ...job,
      desiredState: state,
      updateAttempt: undefined,
      attempts: 0,
      nextAttempt: 0,
    });
}
