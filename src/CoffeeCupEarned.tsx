import React from "react";
import { Image, View } from "react-native";
import { apiBase } from "./platform";

export default function CoffeeCupEarned({ size }: { size: number }) {
  return (
    <View style={{ width: size, height: size * 0.8, overflow: "hidden" }}>
      <Image
        accessible={false}
        source={{ uri: `${apiBase}/design/coffee-cup-earned.png` }}
        // Match the PNG's visible cup bounds to the empty SVG, accounting for
        // the different transparent margins in the generated artwork.
        style={{
          position: "absolute",
          left: -size * 0.07,
          top: size * 0.106,
          width: size * 1.1,
          height: size * 0.69,
        }}
        resizeMode="stretch"
      />
    </View>
  );
}
