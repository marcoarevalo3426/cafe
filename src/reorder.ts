import type { CartLine, MenuItem, Order } from "./types";
import { variationIds } from "./menu-selections";

export function reorderCart(order: Order, menu: MenuItem[]) {
  const lines: CartLine[] = [];
  const unavailable: string[] = [];
  for (const line of order.lines) {
    const item = menu.find(
      (item) =>
        item.id === line.itemId &&
        item.storeId === order.storeId &&
        !item.template,
    );
    if (
      !item ||
      !item.groups.length ||
      item.groups.some((group, index) => {
        const ids = variationIds(line.selections[group.id]);
        return (
          (index === 0 && !ids.length) ||
          (group.allowMultiple !== true && ids.length > 1) ||
          ids.some(
            (id) => !group.variations.some((variation) => variation.id === id),
          )
        );
      })
    ) {
      unavailable.push(line.name);
      continue;
    }
    lines.push({
      itemId: item.id,
      selections: Object.fromEntries(
        item.groups
          .filter((group) => line.selections[group.id] !== undefined)
          .map((group) => {
            const selected = line.selections[group.id];
            return [
              group.id,
              Array.isArray(selected) ? [...selected] : selected,
            ];
          }),
      ),
      quantity: line.quantity,
      note: line.note,
    });
  }
  return { lines, unavailable };
}
