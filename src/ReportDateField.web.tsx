import React, { useId } from "react";
import type { ReportDateFieldProps } from "./ReportDateField";
export default function ReportDateField({
  label,
  value,
  onChange,
  min,
  max,
}: ReportDateFieldProps) {
  const id = useId();
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        flex: 1,
        minWidth: 180,
      }}
    >
      <label
        htmlFor={id}
        style={{ fontSize: 16, fontFamily: "Inter, Arial, sans-serif" }}
      >
        {label}
      </label>
      <input
        id={id}
        type="date"
        value={value}
        min={min}
        max={max}
        onChange={(event) => onChange(event.target.value)}
        style={{
          boxSizing: "border-box",
          minHeight: 46,
          width: "100%",
          padding: "12px 16px",
          border: "1px solid #888",
          borderRadius: 8,
          fontSize: 16,
          fontFamily: "Inter, Arial, sans-serif",
          background: "#fff",
          color: "#1e1e1e",
        }}
      />
    </div>
  );
}
