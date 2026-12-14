import React from "react";
import { Image } from "react-native";
import { coffeeIconSvg } from "./coffee-icon";
import CoffeeCupEarned from "./CoffeeCupEarned";

export default function CoffeeCup({
  inverted = false,
  size = 60,
}: {
  inverted?: boolean;
  size?: number;
}) {
  if (inverted) return <CoffeeCupEarned size={size} />;
  return (
    <Image
      accessible={false}
      source={{
        uri: `data:image/svg+xml,${encodeURIComponent(coffeeIconSvg(inverted))}`,
      }}
      style={{ width: size, height: size * 0.8 }}
      resizeMode="contain"
    />
  );
}
