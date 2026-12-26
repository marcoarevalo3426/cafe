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
        (order.status === "done" ||
          (order.status === "incoming" && !!order.readyAt)) &&
        !!order.readyNotificationAt &&
        !order.readyNotificationReadAt &&
        !dismissed.has(order.id),
    )
    .sort((a, b) => a.readyNotificationAt! - b.readyNotificationAt!)[0];
}

export function nextOrderStatusNotification(
  data: Pick<Bootstrap, "user" | "orders">,
  dismissed: ReadonlySet<string> = new Set(),
) {
  const ready = nextOrderReadyNotification(data, dismissed);
  const user = data.user;
  if (!user || user.guest || user.disabled || !user.orderNotifications) return;
  const cancelled = data.orders
    .filter(
      (order) =>
        order.userId === user.id &&
        order.status === "cancelled" &&
        !!order.cancelledNotificationAt &&
        !order.cancelledNotificationReadAt &&
        !dismissed.has(order.id),
    )
    .sort((a, b) => a.cancelledNotificationAt! - b.cancelledNotificationAt!)[0];
  return cancelled &&
    (!ready || cancelled.cancelledNotificationAt! < ready.readyNotificationAt!)
    ? cancelled
    : ready;
}
