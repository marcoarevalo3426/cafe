import type { MenuItem, Order, OrderLine } from "./types";
export const DEFAULT_COFFEE_REWARD_TARGET = 5;
export const MAX_COFFEE_REWARD_TARGET = 10;
export const coffeeRewardTarget = (value: number | undefined) =>
  Number.isInteger(value) && value! >= 1
    ? Math.min(value!, MAX_COFFEE_REWARD_TARGET)
    : DEFAULT_COFFEE_REWARD_TARGET;
export const isCoffeeItem = (item?: Pick<MenuItem, "category">) =>
  item?.category.trim().toLowerCase() === "coffee";
export function purchasedCoffees(
  order: Pick<Order, "coffeePurchased" | "storeId" | "lines">,
  menu: MenuItem[],
) {
  if (Number.isInteger(order.coffeePurchased) && order.coffeePurchased! >= 0)
    return order.coffeePurchased!;
  return order.lines.reduce((count, line) => {
    const item = menu.find(
      (m) => m.id === line.itemId && m.storeId === order.storeId,
    );
    const eligible =
      line.coffeeEligible ??
      (item
        ? isCoffeeItem(item)
        : menu.some(
            (m) =>
              m.storeId === order.storeId &&
              m.subcategory === line.name &&
              isCoffeeItem(m),
          ));
    return (
      count +
      (eligible &&
      line.unitAmount > 0 &&
      Number.isSafeInteger(line.quantity) &&
      line.quantity > 0
        ? line.quantity
        : 0)
    );
  }, 0);
}
export function coffeeRewardDiscount(
  lines: Pick<OrderLine, "unitAmount" | "quantity" | "coffeeEligible">[],
  available: number,
) {
  if (available < 1) return 0;
  const prices = lines
    .filter((l) => l.coffeeEligible && l.quantity > 0 && l.unitAmount > 0)
    .map((l) => l.unitAmount);
  return prices.length ? Math.min(...prices) : 0;
}
