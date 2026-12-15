import React, { useEffect, useState } from "react";
import { Switch } from "react-native";
import { Box, Row, Copy, Small, Select, Btn } from "./ui";
import { useApp } from "./context";
import { api } from "./api";
import type { Store, SquareIntegrationStatus } from "./types";

export default function OwnerCafeSettings({ store }: { store: Store }) {
  const { run, refresh, nav } = useApp();
  const [configured, setConfigured] = useState(false),
    [checking, setChecking] = useState(true),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setChecking(true);
    setFailed(false);
    void api<SquareIntegrationStatus>(
      `/cafes/${encodeURIComponent(store.id)}/square`,
    )
      .then((status) => {
        if (active) setConfigured(status.configured);
      })
      .catch(() => {
        if (active) {
          setConfigured(false);
          setFailed(true);
        }
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [store.id, store.currency]);
  return (
    <Box>
      <Copy style={{ fontWeight: "700" }}>Cafe payments</Copy>
      <Row>
        <Copy style={{ flex: 1 }}>Activate online payments</Copy>
        <Switch
          accessibilityLabel="Activate online payments"
          value={store.onlinePaymentsEnabled === true}
          disabled={!store.onlinePaymentsEnabled && (checking || !configured)}
          onValueChange={(enabled) =>
            void run(async () => {
              await api(`/cafes/${encodeURIComponent(store.id)}/payments`, {
                enabled,
              });
              await refresh();
            }, "Online payment settings updated.")
          }
          trackColor={{ false: "#b3b3b3", true: "#000" }}
        />
      </Row>
      <Small>
        {store.onlinePaymentsEnabled
          ? "Online payments active"
          : "Online payments inactive"}
      </Small>
      {checking ? (
        <Small>Checking payment integration…</Small>
      ) : (
        !configured && (
          <Small>
            {failed
              ? "Open payment integration to check your connection."
              : "Set up payment integration before activating online payments."}
          </Small>
        )
      )}
      <Btn outline onPress={() => nav("Payment integration")}>
        Modify payment integration
      </Btn>
    </Box>
  );
}

export function OwnerCurrencySettings({ store }: { store: Store }) {
  const { run, refresh } = useApp();
  const [currency, setCurrency] = useState(store.currency);
  useEffect(() => setCurrency(store.currency), [store.currency]);
  return (
    <Box
      style={{
        gap: 16,
        borderWidth: 1,
        borderColor: "#ddd",
        borderRadius: 12,
        padding: 20,
      }}
    >
      <Copy style={{ fontWeight: "700", fontSize: 20 }}>Currency</Copy>
      <Select
        label="Cafe currency"
        value={currency}
        onChange={setCurrency}
        options={[
          { value: "AUD", label: "AUD — Australian dollar" },
          { value: "USD", label: "USD — US dollar" },
          { value: "NZD", label: "NZD — New Zealand dollar" },
          { value: "GBP", label: "GBP — British pound" },
          { value: "EUR", label: "EUR — Euro" },
        ]}
      />
      <Small>
        Menu prices, vouchers and receipts use this currency. Currency can only
        change before the cafe has any orders, vouchers or payment history.
      </Small>
      {!!store.onlinePaymentsEnabled && (
        <Small>Deactivate online payments before changing currency.</Small>
      )}
      <Btn
        disabled={currency === store.currency}
        onPress={() =>
          void run(async () => {
            await api(`/cafes/${encodeURIComponent(store.id)}/currency`, {
              currency,
            });
            await refresh();
          }, "Currency updated.")
        }
      >
        Save currency
      </Btn>
    </Box>
  );
}
