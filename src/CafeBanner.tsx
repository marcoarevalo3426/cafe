import React from "react";
import { Image, View, type ImageStyle } from "react-native";
import { BANNER_HEIGHT } from "./cafe-banner";
import { Copy, Small } from "./ui";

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

export function CafeCardContent({
  uri,
  name,
  distance,
}: {
  uri?: string;
  name: string;
  distance?: number;
}) {
  return (
    <>
      <CafeBanner
        uri={uri}
        label={`${name} cafe image`}
        style={{ borderRadius: 0, opacity: 1 }}
      />
      <View
        style={{
          minHeight: 85,
          padding: 16,
          gap: 4,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Copy
          style={{
            textAlign: "center",
            fontWeight: "600",
            fontSize: 20,
            color: "#000",
          }}
        >
          {name}
        </Copy>
        {distance !== undefined && (
          <Small style={{ color: "#000" }}>
            {distance < 1
              ? `${Math.round(distance * 1000)} m`
              : `${distance.toFixed(1)} km`}{" "}
            away
          </Small>
        )}
      </View>
    </>
  );
}
