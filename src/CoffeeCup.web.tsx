import React from "react";
import { Image } from "react-native";
import { coffeeIconSvg } from "./coffee-icon";

export default function CoffeeCup({
  inverted = false,
  size = 60,
}: {
  inverted?: boolean;
  size?: number;
}) {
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
