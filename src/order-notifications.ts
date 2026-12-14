import type { Bootstrap } from "./types";

export function nextOrderReadyNotification(
  data: Pick<Bootstrap, "user" | "orders">,
  dismissed: ReadonlySet<string> = new Set(),
) {
  const user = data.user;
  if (!user || user.guest || user.disabled || !user.orderNotifications) return;
  return data.orders
    .filter(
      (order) =>
        order.userId === user.id &&
        order.status === "done" &&
        !!order.readyNotificationAt &&
        !order.readyNotificationReadAt &&
        !dismissed.has(order.id),
    )
    .sort((a, b) => a.readyNotificationAt! - b.readyNotificationAt!)[0];
}
