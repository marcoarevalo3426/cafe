import { cafeTimeZone } from "./cafe-timezone";
import type { Storage } from "./storage";
import type { Order, Store } from "../src/types";
import type { Checkout } from "./domain";
import {
  aggregateOrderTrends,
  type OwnerOrderTrends,
} from "../src/order-trends";

export async function buildOrderTrends(
  db: Storage,
  store: Store,
  startDate: string,
  endDate: string,
  resolvedTimeZone?: string,
): Promise<OwnerOrderTrends> {
  const timeZone = resolvedTimeZone ?? (await cafeTimeZone(db, store));
  const orders = (await db.list<Order>("orders")).filter(
    (order) => order.storeId === store.id,
  );
  const vouchers = (await db.list<Checkout>("checkouts")).filter(
    (checkout) =>
      checkout.storeId === store.id &&
      checkout.type === "vouchers" &&
      checkout.status === "fulfilled",
  );
  return {
    storeId: store.id,
    storeName: store.name,
    ...aggregateOrderTrends(
      [
        ...orders.map((order) => order.createdAt),
        ...vouchers.map((checkout) => checkout.createdAt),
      ],
      startDate,
      endDate,
      timeZone,
    ),
  };
}
