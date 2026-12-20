import { cafeTimeZone } from "./cafe-timezone";
import type { Storage } from "./storage";
import type { Order, Store } from "../src/types";
import type { Checkout } from "./domain";
import { reportDateRange } from "../src/order-reports";
import type { CustomerActivityReport } from "../src/customer-activity";
export interface CustomerActivityEvent {
  id: string;
  storeId: string;
  userId: string;
  type: "guest-conversion" | "order-again";
  createdAt: number;
}
export async function buildCustomerActivity(
  db: Storage,
  store: Store,
  startDate: string,
  endDate: string,
  resolvedTimeZone?: string,
): Promise<CustomerActivityReport> {
  const timeZone = resolvedTimeZone ?? (await cafeTimeZone(db, store));
  const range = reportDateRange(startDate, endDate, timeZone);
  const users = await db.list<{ id: string; email: string }>("users");
  const guests = await db.list<{ id: string; email: string }>("guests");
  const addresses = new Map(
    [...users, ...guests].map((user) => [user.id, user.email]),
  );
  const purchases = (await db.list<Order>("orders"))
    .filter((order) => order.storeId === store.id)
    .map((order) => ({
      userId: order.userId,
      email: order.customerEmail,
      createdAt: order.createdAt,
    }));
  for (const checkout of await db.list<Checkout>("checkouts")) {
    if (
      checkout.storeId === store.id &&
      checkout.type === "vouchers" &&
      checkout.status === "fulfilled" &&
      !checkout.payload?.ownerPurchase
    )
      purchases.push({
        userId: checkout.userId,
        email: addresses.get(checkout.userId),
        createdAt: checkout.createdAt,
      });
  }
  const customers = new Map<string, number[]>();
  for (const purchase of purchases) {
    if (purchase.createdAt >= range.endExclusive) continue;
    const identity = (
      purchase.email ||
      addresses.get(purchase.userId) ||
      purchase.userId
    )
      .trim()
      .toLowerCase();
    const times = customers.get(identity) ?? [];
    times.push(purchase.createdAt);
    customers.set(identity, times);
  }
  let newCustomers = 0,
    returningCustomers = 0;
  for (const times of customers.values()) {
    const inPeriod = times.filter((time) => time >= range.start);
    if (!inPeriod.length) continue;
    if (times.every((time) => time >= range.start)) newCustomers++;
    if (times.length > inPeriod.length || inPeriod.length > 1)
      returningCustomers++;
  }
  const events = (
    await db.list<CustomerActivityEvent>("customerActivity")
  ).filter(
    (event) =>
      event.storeId === store.id &&
      event.createdAt >= range.start &&
      event.createdAt < range.endExclusive,
  );
  return {
    timeZone,
    storeId: store.id,
    storeName: store.name,
    startDate,
    endDate,
    newCustomers,
    returningCustomers,
    guestConversions: new Set(
      events
        .filter((event) => event.type === "guest-conversion")
        .map((event) => event.userId),
    ).size,
    orderAgainUses: events.filter((event) => event.type === "order-again")
      .length,
  };
}
