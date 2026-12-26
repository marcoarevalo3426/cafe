import React, { useState } from "react";
import { useApp } from "./context";
import { api } from "./api";
import { nextOrderStatusNotification } from "./order-notifications";
import { Btn, Copy, Dialog, ErrorText, Small } from "./ui";

export default function OrderReadyNotification() {
  const { data, refresh } = useApp();
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const order = nextOrderStatusNotification(data, dismissed);
  const cancelled = order?.status === "cancelled";
  const cafe = data.stores.find((store) => store.id === order?.storeId);
  async function dismiss() {
    if (!order || saving) return;
    setSaving(true);
    setError("");
    try {
      await api("/orders/ready/read", { id: order.id });
      setDismissed((current) => new Set([...current, order.id]));
      void refresh().catch(() => {});
    } catch {
      setError("Unable to dismiss this notification. Please try again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      visible={!!order}
      title={cancelled ? "Order cancelled" : "Order ready"}
      onClose={() => void dismiss()}
    >
      <Copy style={{ fontWeight: "600", textAlign: "center" }}>
        {cancelled
          ? "Your order has been cancelled. Please contact the cafe about any payment."
          : "Your order is ready to collect."}
      </Copy>
      {order && (
        <Small style={{ textAlign: "center" }}>
          {cafe?.name ? `${cafe.name} · ` : ""}
          {order.customer} · #{order.orderNumber ?? "—"}
        </Small>
      )}
      {!!error && <ErrorText>{error}</ErrorText>}
      <Btn disabled={saving} onPress={() => void dismiss()}>
        OK
      </Btn>
    </Dialog>
  );
}
