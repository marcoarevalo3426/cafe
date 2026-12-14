import React from "react";

export default function InfoIcon() {
  return (
    <svg
      width={22}
      height={22}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <circle
        cx={12}
        cy={12}
        r={9}
        fill="none"
        stroke="#000"
        strokeWidth={1.7}
      />
      <circle cx={12} cy={7.5} r={1} fill="#000" />
      <path
        d="M12 11v6"
        stroke="#000"
        strokeWidth={1.7}
        strokeLinecap="round"
      />
    </svg>
  );
}
