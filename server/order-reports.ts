import { cafeTimeZone } from "./cafe-timezone";
import type { Storage } from "./storage";
import type { Store, Order, MenuItem, User } from "../src/types";
import type { Checkout } from "./domain";
import {
  reportDateRange,
  type OwnerOrderReport,
  type OrderReportRow,
} from "../src/order-reports";

export async function buildOrderReport(
  db: Storage,
  store: Store,
  startDate: string,
  endDate: string,
  resolvedTimeZone?: string,
): Promise<OwnerOrderReport> {
  const timeZone = resolvedTimeZone ?? (await cafeTimeZone(db, store));
  const range = reportDateRange(startDate, endDate, timeZone);
  const within = (time: number) =>
    time >= range.start && time < range.endExclusive;
  const users = [
    ...(await db.list<User>("users")),
    ...(await db.list<User>("guests")),
  ];
  const menu = await db.list<MenuItem>("menu");
  const rows: OrderReportRow[] = (await db.list<Order>("orders"))
    .filter((order) => order.storeId === store.id && within(order.createdAt))
    .map((order) => {
      const user = users.find((user) => user.id === order.userId);
      const items = order.lines.map((line) => ({
        name: line.name,
        category:
          line.category ??
          menu.find(
            (item) => item.id === line.itemId && item.storeId === store.id,
          )?.category ??
          (line.coffeeEligible ? "Coffee" : "Menu item"),
        description: line.description,
        note: line.note,
        quantity: line.quantity,
        unitAmount: line.unitAmount,
      }));
      return {
        reference: order.orderNumber ?? order.id,
        placedAt: order.createdAt,
        type: "Cafe order",
        customer: order.customer,
        email: order.customerEmail ?? user?.email ?? "",
        items,
        subtotal: items.reduce(
          (sum, item) => sum + item.quantity * item.unitAmount,
          0,
        ),
        rewardAmount: order.coffeeRewardAmount ?? 0,
        voucherAmount: order.voucherAmount ?? 0,
        otherPayment: Math.max(0, order.total - (order.voucherAmount ?? 0)),
        total: order.total,
        payment: order.payment,
        status: order.status === "done" ? "Completed" : "Ready for preparation",
      };
    });
  for (const checkout of await db.list<Checkout>("checkouts")) {
    if (
      checkout.storeId !== store.id ||
      checkout.type !== "vouchers" ||
      checkout.status !== "fulfilled" ||
      !within(checkout.createdAt)
    )
      continue;
    const user = users.find((user) => user.id === checkout.userId),
      payload = checkout.payload;
    const total = payload.total ?? payload.quantity * payload.amount;
    rows.push({
      reference: checkout.orderNumber ?? checkout.id,
      placedAt: checkout.createdAt,
      type: "Voucher purchase",
      customer: user?.name ?? "",
      email: payload.assignedEmail ?? user?.email ?? "",
      items: [
        {
          name: "Cafe voucher",
          category: "Vouchers",
          description: `Valid until ${new Date(payload.expiresAt - 1).toLocaleDateString("en-AU", { timeZone: "UTC" })}`,
          note: "",
          quantity: payload.quantity,
          unitAmount: payload.amount,
        },
      ],
      subtotal: payload.quantity * payload.amount,
      rewardAmount: 0,
      voucherAmount: payload.voucherAmount ?? 0,
      otherPayment: checkout.amount,
      total,
      payment:
        checkout.payment ??
        (payload.cashConfirmedBy
          ? "Cash in store"
          : checkout.amount === 0
            ? "Voucher"
            : "Not recorded"),
      status: "Processed",
    });
  }
  rows.sort(
    (a, b) => b.placedAt - a.placedAt || a.reference.localeCompare(b.reference),
  );
  return {
    storeId: store.id,
    storeName: store.name,
    currency: store.currency,
    timeZone,
    startDate,
    endDate,
    rows,
    totals: rows.reduce(
      (total, row) => ({
        orders: total.orders + 1,
        quantity:
          total.quantity +
          row.items.reduce((sum, item) => sum + item.quantity, 0),
        subtotal: total.subtotal + row.subtotal,
        rewards: total.rewards + row.rewardAmount,
        voucherPayment: total.voucherPayment + row.voucherAmount,
        otherPayment: total.otherPayment + row.otherPayment,
        total: total.total + row.total,
      }),
      {
        orders: 0,
        quantity: 0,
        subtotal: 0,
        rewards: 0,
        voucherPayment: 0,
        otherPayment: 0,
        total: 0,
      },
    ),
  };
}
