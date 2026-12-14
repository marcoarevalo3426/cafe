import React from "react";
import Svg, { Circle, Path } from "react-native-svg";

export default function InfoIcon() {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" accessible={false}>
      <Circle
        cx={12}
        cy={12}
        r={9}
        fill="none"
        stroke="#000"
        strokeWidth={1.7}
      />
      <Circle cx={12} cy={7.5} r={1} fill="#000" />
      <Path
        d="M12 11v6"
        stroke="#000"
        strokeWidth={1.7}
        strokeLinecap="round"
      />
    </Svg>
  );
}
