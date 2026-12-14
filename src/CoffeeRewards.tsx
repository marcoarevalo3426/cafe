import React from "react";
import { View, useWindowDimensions } from "react-native";
import { Box, Row, Copy, Small } from "./ui";
import { useApp } from "./context";
import CoffeeCup from "./CoffeeCup";
import { coffeeRewardTarget } from "./coffee-rewards";
export default function CoffeeRewards({ storeId }: { storeId: string }) {
  const { data } = useApp();
  const { width } = useWindowDimensions();
  const customer = data.user?.role === "customer" && !data.user.guest;
  if (data.user && !data.user.guest && !customer) return null;
  const store = data.stores.find((s) => s.id === storeId);
  const progress = customer
    ? data.coffeeRewards?.find((p) => p.storeId === storeId)
    : undefined;
  const target =
    progress?.target ?? coffeeRewardTarget(store?.coffeeRewardTarget);
  const stamps = progress?.stamps ?? 0;
  const rewardAvailable = (progress?.available ?? 0) > 0;
  const stampSize = Math.min(
    48,
    Math.max(26, (Math.min(width, 760) - 100 - target * 8) / (target + 1) - 2),
  );
  return (
    <Box
      style={{
        paddingVertical: 20,
        gap: 16,
      }}
    >
      <Copy style={{ fontSize: 20, fontWeight: "700" }}>
        {rewardAvailable
          ? "Get your free coffee today"
          : `Buy ${target} ${target === 1 ? "coffee" : "coffees"}, get 1 free`}
      </Copy>
      <Row
        style={{
          flexWrap: "wrap",
          alignItems: "flex-start",
          justifyContent: "flex-start",
          gap: 8,
        }}
      >
        {Array.from({ length: target }, (_, index) => (
          <View
            key={index}
            accessible
            accessibilityLabel={`Coffee ${index + 1}: ${index < stamps ? "purchased" : "remaining"}`}
          >
            <CoffeeCup inverted={index < stamps} size={stampSize} />
          </View>
        ))}
        <View
          accessible
          accessibilityLabel="Free coffee reward"
          style={{
            alignItems: "center",
          }}
        >
          <CoffeeCup inverted={rewardAvailable} size={stampSize} />
          <Copy
            style={{
              fontSize: 10,
              lineHeight: 14,
              fontWeight: "700",
              color: "#000",
            }}
          >
            FREE
          </Copy>
        </View>
      </Row>
      {(!customer || rewardAvailable) && (
        <Small style={{ color: "#000" }}>
          {!customer
            ? "Buy coffee and create an account after checkout to collect your stamps."
            : `${progress!.available} free ${progress!.available === 1 ? "coffee" : "coffees"} ready. Choose Use FREE coffee reward in your cart to redeem one.`}
        </Small>
      )}
      {!!progress?.reserved && (
        <Small>A free coffee is reserved in a pending checkout.</Small>
      )}
    </Box>
  );
}
