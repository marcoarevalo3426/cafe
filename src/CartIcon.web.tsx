import React from "react";

export default function CartIcon() {
  return (
    <svg
      width={28}
      height={28}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M2 3h2l2.5 13h12L21 7H5"
        fill="none"
        stroke="#2c2c2c"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={8} cy={21} r={1.5} fill="#2c2c2c" />
      <circle cx={18} cy={21} r={1.5} fill="#2c2c2c" />
    </svg>
  );
}
