import React from "react";
import { SvgXml } from "react-native-svg";
import { coffeeIconSvg } from "./coffee-icon";
export default function CoffeeCup({
  inverted = false,
  size = 60,
}: {
  inverted?: boolean;
  size?: number;
}) {
  return (
    <SvgXml
      xml={coffeeIconSvg(inverted)}
      width={size}
      height={size * 0.8}
      accessible={false}
    />
  );
}
