import { reportTimeZoneLabel } from "./report-timezone";
import React, { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useApp } from "./context";
import { Box, Row, Copy, Small, Btn, ErrorText } from "./ui";
import type {
  ActivityPeriod,
  CustomerActivityReport,
} from "./customer-activity";
export default function CustomerActivity({
  active = true,
}: {
  active?: boolean;
}) {
  const { data } = useApp();
  const [period, setPeriod] = useState<ActivityPeriod>("month");
  const [report, setReport] = useState<CustomerActivityReport | null>(null);
  const [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const request = useRef(0);
  const storeId = data.user?.storeId;
  async function load() {
    const current = ++request.current;
    setLoading(true);
    setError("");
    try {
      const result = await api<CustomerActivityReport>(
        "/reports/customer-activity",
        { period },
      );
      if (current === request.current && result.storeId === storeId)
        setReport(result);
    } catch (err) {
      if (current === request.current) setError((err as Error).message);
    } finally {
      if (current === request.current) setLoading(false);
    }
  }
  useEffect(() => {
    if (active) void load();
    return () => {
      request.current++;
    };
  }, [active, period, storeId]);
  const rows = report
    ? ([
        [
          "New customers",
          report.newCustomers,
          "First recorded purchase at your cafe in this period.",
        ],
        [
          "Returning customers",
          report.returningCustomers,
          "Purchased previously, or ordered more than once in this period.",
        ],
        [
          "Guest-to-account conversion",
          report.guestConversions,
          "Customers who created an account after guest checkout.",
        ],
        [
          "Order again uses",
          report.orderAgainUses,
          "Times customers used Order again to open their cart.",
        ],
      ] as const)
    : [];
  return (
    <Box
      style={{
        gap: 16,
        borderWidth: 1,
        borderColor: "#ddd",
        borderRadius: 12,
        padding: 20,
      }}
    >
      <Copy style={{ fontWeight: "700", fontSize: 20 }}>Customer activity</Copy>
      <Box style={{ gap: 8 }}>
        <Copy>Customer activity period</Copy>
        <Row style={{ flexWrap: "wrap" }}>
          {(
            [
              ["month", "This month"],
              ["3months", "Last 3 months"],
              ["6months", "Last 6 months"],
              ["ytd", "Year to date"],
            ] as const
          ).map(([value, label]) => (
            <Btn
              key={value}
              selected={period === value}
              outline={period !== value}
              onPress={() => {
                if (period === value) return;
                setReport(null);
                setPeriod(value);
              }}
            >
              {label}
            </Btn>
          ))}
        </Row>
      </Box>
      <Btn outline disabled={loading} onPress={() => void load()}>
        {loading ? "Loading activity…" : "Refresh activity"}
      </Btn>
      {!!error && <ErrorText>{error}</ErrorText>}
      {report && (
        <>
          <Small>
            {report.storeName} · {report.startDate} to {report.endDate} ·
            {reportTimeZoneLabel(report.timeZone)}
          </Small>
          <Box
            role="table"
            accessibilityLabel="Customer activity"
            style={{ gap: 0 }}
          >
            <Row
              role="row"
              style={{
                paddingVertical: 12,
                borderBottomWidth: 1,
                borderColor: "#000",
              }}
            >
              <Copy role="columnheader" style={{ flex: 1, fontWeight: "700" }}>
                Activity
              </Copy>
              <Copy
                role="columnheader"
                style={{ width: 65, textAlign: "right", fontWeight: "700" }}
              >
                Count
              </Copy>
            </Row>
            {rows.map(([label, count, description]) => (
              <Row
                key={label}
                role="row"
                style={{
                  paddingVertical: 14,
                  borderBottomWidth: 1,
                  borderColor: "#ddd",
                }}
              >
                <Box role="cell" style={{ flex: 1, gap: 4 }}>
                  <Copy>{label}</Copy>
                  <Small>{description}</Small>
                </Box>
                <Copy
                  role="cell"
                  style={{ width: 65, textAlign: "right", fontWeight: "700" }}
                >
                  {count.toLocaleString("en-AU")}
                </Copy>
              </Row>
            ))}
          </Box>
        </>
      )}
    </Box>
  );
}
