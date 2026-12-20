import React from "react";
type Props = {
  children?: React.ReactNode;
  onPress?: () => void;
  [key: string]: unknown;
};
const shape =
  (tag: string) =>
  ({ onPress, ...props }: Props) =>
    React.createElement(tag, { ...props, onClick: onPress });
export const Circle = shape("circle");
export const Line = shape("line");
export const Path = shape("path");
export const Rect = shape("rect");
export const SvgText = shape("text");
export default function Svg({
  accessible,
  accessibilityRole,
  accessibilityLabel,
  ...props
}: Props) {
  return React.createElement("svg", {
    ...props,
    role: accessibilityRole === "image" ? "img" : accessibilityRole,
    "aria-label": accessibilityLabel,
  });
}
