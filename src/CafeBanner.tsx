import React from "react";
import { Image, View, type ImageStyle } from "react-native";
import { BANNER_HEIGHT } from "./cafe-banner";

export default function CafeBanner({
  uri,
  label = "Cafe banner",
  style,
}: {
  uri?: string;
  label?: string;
  style?: ImageStyle;
}) {
  if (!uri) return null;
  return (
    <Image
      accessibilityLabel={label}
      source={{ uri }}
      resizeMode="cover"
      style={[{ width: "100%", height: BANNER_HEIGHT, borderRadius: 8 }, style]}
    />
  );
}

export function CafeButtonBackground({ uri }: { uri?: string }) {
  if (!uri) return null;
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}
    >
      <Image
        source={{ uri }}
        accessible={false}
        resizeMode="cover"
        style={{ width: "100%", height: "100%", opacity: 0.2 }}
      />
    </View>
  );
}
