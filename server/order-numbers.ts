import type { Storage } from "./storage";
const FIRST = 1000000,
  LAST = 9999999;
const valid = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9]\d{6}$/.test(value);
interface Numbered {
  id: string;
  orderNumber?: string;
  createdAt?: number;
  type?: string;
  result?: any;
}
interface Counter {
  id: string;
  value: number;
}
export async function nextOrderNumber(db: Storage): Promise<string> {
  return db.atomic(async () => {
    const counter = await db.get<Counter>("counters", "order-number");
    const maximum =
      counter?.value ??
      [
        ...(await db.list<Numbered>("orders")),
        ...(await db.list<Numbered>("checkouts")),
      ].reduce(
        (value, row) =>
          valid(row.orderNumber)
            ? Math.max(value, Number(row.orderNumber))
            : value,
        FIRST - 1,
      );
    if (
      !Number.isSafeInteger(maximum) ||
      maximum < FIRST - 1 ||
      maximum >= LAST
    )
      throw new Error("Order number range is unavailable. Contact support.");
    const value = maximum + 1;
    await db.put("counters", { id: "order-number", value });
    return String(value);
  });
}
export async function migrateOrderNumbers(db: Storage) {
  const migration = "seven-digit-order-numbers-v1";
  if (await db.get("migrations", migration)) return;
  await db.atomic(async () => {
    if (await db.get("migrations", migration)) return;
    const orders = (await db.list<Numbered>("orders")).sort(
      (a, b) =>
        (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id),
    );
    const checkouts = (await db.list<Numbered>("checkouts")).sort(
      (a, b) =>
        (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id),
    );
    const counter = await db.get<Counter>("counters", "order-number");
    const maximum = [...orders, ...checkouts].reduce(
      (max, row) =>
        valid(row.orderNumber) ? Math.max(max, Number(row.orderNumber)) : max,
      counter &&
        Number.isSafeInteger(counter.value) &&
        counter.value >= FIRST - 1 &&
        counter.value <= LAST
        ? counter.value
        : FIRST - 1,
    );
    await db.put("counters", { id: "order-number", value: maximum });
    const used = new Set<string>(),
      numbers = new Map<string, string>();
    for (const order of orders) {
      const orderNumber =
        valid(order.orderNumber) && !used.has(order.orderNumber)
          ? order.orderNumber
          : await nextOrderNumber(db);
      used.add(orderNumber);
      numbers.set(order.id, orderNumber);
      if (order.orderNumber !== orderNumber)
        await db.put("orders", { ...order, orderNumber });
    }
    for (const checkout of checkouts) {
      const linked =
        checkout.type === "order" && checkout.result?.id
          ? numbers.get(checkout.result.id)
          : undefined;
      const orderNumber =
        linked ??
        (valid(checkout.orderNumber) && !used.has(checkout.orderNumber)
          ? checkout.orderNumber
          : await nextOrderNumber(db));
      used.add(orderNumber);
      const result =
        checkout.result && typeof checkout.result === "object"
          ? { ...checkout.result, orderNumber }
          : checkout.result;
      if (
        checkout.orderNumber !== orderNumber ||
        (result && checkout.result.orderNumber !== orderNumber)
      )
        await db.put("checkouts", {
          ...checkout,
          orderNumber,
          ...(result ? { result } : {}),
        });
    }
    await db.put("migrations", { id: migration, completedAt: Date.now() });
  });
}
