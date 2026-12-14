import React from "react";
import Svg, { Circle, Path } from "react-native-svg";

export default function CartIcon() {
  return (
    <Svg width={28} height={28} viewBox="0 0 24 24" accessible={false}>
      <Path
        d="M2 3h2l2.5 13h12L21 7H5"
        fill="none"
        stroke="#2c2c2c"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx={8} cy={21} r={1.5} fill="#2c2c2c" />
      <Circle cx={18} cy={21} r={1.5} fill="#2c2c2c" />
    </Svg>
  );
}
