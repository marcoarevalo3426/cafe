import React, { useEffect, useState } from "react";
import { Image } from "react-native";

export default function AppLogo({
  uri,
  label,
  maxWidth,
  maxHeight = 30,
}: {
  uri?: string;
  label: string;
  maxWidth: number;
  maxHeight?: number;
}) {
  const [size, setSize] = useState<{
    uri: string;
    width: number;
    height: number;
  } | null>(null);
  useEffect(() => {
    if (!uri) return;
    let active = true;
    Image.getSize(
      uri,
      (width, height) => {
        if (active && width > 0 && height > 0) setSize({ uri, width, height });
      },
      () => {
        if (active) setSize(null);
      },
    );
    return () => {
      active = false;
    };
  }, [uri]);
  if (!uri || size?.uri !== uri) return null;
  const scale = Math.min(
    1,
    maxHeight / size.height,
    Math.max(1, maxWidth) / size.width,
  );
  return (
    <Image
      source={{ uri }}
      accessibilityRole="image"
      accessibilityLabel={label}
      resizeMode="contain"
      style={{
        width: size.width * scale,
        height: size.height * scale,
        maxHeight,
      }}
    />
  );
}
