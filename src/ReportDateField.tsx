import React from "react";
import { Field } from "./ui";
export interface ReportDateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
}
export default function ReportDateField({
  label,
  value,
  onChange,
}: ReportDateFieldProps) {
  return (
    <Field
      label={label + " (YYYY-MM-DD)"}
      value={value}
      onChange={onChange}
      placeholder="YYYY-MM-DD"
      maxLength={10}
      autoCapitalize="none"
    />
  );
}
