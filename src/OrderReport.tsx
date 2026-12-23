import { reportTimeZoneLabel, validTimeZone } from "./report-timezone";
import React, { useEffect, useState } from "react";
import { ScrollView } from "react-native";
import { useApp } from "./context";
import { api } from "./api";
import { exportCSV } from "./platform";
import { Box, Row, Copy, Small, Section, Btn, Empty, ErrorText } from "./ui";
import { money } from "./types";
import ReportDateField from "./ReportDateField";
import OrderTrends from "./OrderTrends";
import CustomerActivity from "./CustomerActivity";
import {
  defaultReportDates,
  lastReportDate,
  reportDateRange,
  reportDate,
  orderReportCSV,
  orderReportFilename,
  type OwnerOrderReport,
} from "./order-reports";

export function OrderReportSettings({ active = true }: { active?: boolean }) {
  const { data } = useApp();
  const store = data.stores.find((store) => store.id === data.user?.storeId);
  const [timeZone, setTimeZone] = useState(store?.reportTimeZone);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!active || timeZone) return;
    let cancelled = false;
    setError("");
    void api<{ storeId: string; timeZone: string }>("/reports/time-zone", {})
      .then((result) => {
        if (
          !cancelled &&
          result.storeId === store?.id &&
          validTimeZone(result.timeZone)
        )
          setTimeZone(result.timeZone);
      })
      .catch((error) => {
        if (!cancelled) setError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [active, timeZone, store?.id, retry]);
  if (!timeZone)
    return (
      <Box>
        {error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Btn outline onPress={() => setRetry(retry + 1)}>
              Retry timezone lookup
            </Btn>
          </>
        ) : (
          <Small>Finding your cafe’s local timezone…</Small>
        )}
      </Box>
    );
  return <OwnerReportContent active={active} timeZone={timeZone} />;
}
function OwnerReportContent({
  active,
  timeZone,
}: {
  active: boolean;
  timeZone: string;
}) {
  const { data, nav, run, ownerReport, setOwnerReport } = useApp();
  const previous =
    ownerReport &&
    ownerReport.storeId === data.user?.storeId &&
    ownerReport.timeZone === timeZone
      ? ownerReport
      : null;
  const initial = previous ?? defaultReportDates(Date.now(), timeZone);
  const [startDate, setStartDate] = useState(initial.startDate),
    [endDate, setEndDate] = useState(initial.endDate);
  let maxEnd: string | undefined;
  try {
    maxEnd = lastReportDate(startDate);
  } catch {}
  async function generate(download = false) {
    await run(async () => {
      reportDateRange(startDate, endDate, timeZone);
      const report = await api<OwnerOrderReport>("/reports/orders", {
        startDate,
        endDate,
      });
      if (download) {
        await api("/reports/export", {});
        await exportCSV(orderReportCSV(report), orderReportFilename(report));
      } else {
        setOwnerReport(report);
        nav("Order report");
      }
    });
  }
  return (
    <Box style={{ gap: 24 }}>
      <OrderTrends
        key={data.user?.storeId}
        active={active}
        timeZone={timeZone}
      />
      <CustomerActivity
        key={"activity-" + data.user?.storeId}
        active={active}
      />
      <Box
        style={{
          gap: 16,
          borderWidth: 1,
          borderColor: "#ddd",
          borderRadius: 12,
          padding: 20,
        }}
      >
        <Copy style={{ fontWeight: "700", fontSize: 20 }}>Order reports</Copy>
        <Small>
          View cafe orders and processed voucher purchases. Choose a date range
          of up to 12 months. Dates use {reportTimeZoneLabel(timeZone)}.
        </Small>
        <Row style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
          <ReportDateField
            label="Start date"
            value={startDate}
            onChange={setStartDate}
          />
          <ReportDateField
            label="End date"
            value={endDate}
            onChange={setEndDate}
            min={startDate || undefined}
            max={maxEnd}
          />
        </Row>
        <Btn disabled={!startDate || !endDate} onPress={() => void generate()}>
          Generate report
        </Btn>
        <Btn
          outline
          disabled={!startDate || !endDate}
          onPress={() => void generate(true)}
        >
          Download CSV
        </Btn>
      </Box>
    </Box>
  );
}
export default function OrderReport({ report }: { report: OwnerOrderReport }) {
  const { run, nav } = useApp();
  const amount = (value: number) => money(value, report.currency);
  const columns = [
    ["Date", 150],
    ["Order #", 110],
    ["Type", 130],
    ["Items", 290],
    ["Customer / Email", 200],
    ["Subtotal", 110],
    ["Free coffee", 110],
    ["Voucher paid", 110],
    ["Card / Cash", 110],
    ["Total", 110],
    ["Payment", 180],
    ["Status", 160],
  ] as const;
  return (
    <Section>
      <Copy style={{ fontSize: 20, fontWeight: "700" }}>
        {report.storeName}
      </Copy>
      <Small>
        {report.startDate} to {report.endDate} ·{" "}
        {reportTimeZoneLabel(report.timeZone)}
      </Small>
      <Row style={{ flexWrap: "wrap" }}>
        <Btn
          onPress={() =>
            void run(async () => {
              await api("/reports/export", {});
              await exportCSV(
                orderReportCSV(report),
                orderReportFilename(report),
              );
            })
          }
        >
          Download CSV
        </Btn>
        <Btn outline onPress={() => nav("Settings")}>
          Change date range
        </Btn>
      </Row>
      <Box
        style={{
          padding: 16,
          backgroundColor: "#f5f5f5",
          borderRadius: 10,
          gap: 8,
        }}
      >
        <Copy>
          {report.totals.orders} orders · {report.totals.quantity} items
        </Copy>
        <Copy style={{ fontWeight: "700" }}>
          Order value: {amount(report.totals.total)}
        </Copy>
        <Small>
          Free coffee rewards: {amount(report.totals.rewards)} · Paid with
          vouchers: {amount(report.totals.voucherPayment)} · Card / Cash:{" "}
          {amount(report.totals.otherPayment)}
        </Small>
      </Box>
      {!report.rows.length ? (
        <Empty>No orders in this date range.</Empty>
      ) : (
        <ScrollView horizontal>
          <Box
            role="table"
            accessibilityLabel="Order report"
            style={{ gap: 0 }}
          >
            <Row
              role="row"
              style={{
                gap: 12,
                padding: 12,
                borderBottomWidth: 1,
                borderColor: "#000",
              }}
            >
              {columns.map(([title, width]) => (
                <Copy
                  key={title}
                  role="columnheader"
                  style={{ width, fontSize: 14, fontWeight: "700" }}
                >
                  {title}
                </Copy>
              ))}
            </Row>
            {report.rows.map((row) => (
              <Row
                role="row"
                key={row.reference}
                style={{
                  gap: 12,
                  padding: 12,
                  alignItems: "flex-start",
                  borderBottomWidth: 1,
                  borderColor: "#ddd",
                }}
              >
                <Copy role="cell" style={{ width: 150, fontSize: 13 }}>
                  {reportDate(row.placedAt, report.timeZone)}
                </Copy>
                <Copy
                  role="cell"
                  selectable
                  style={{ width: 110, fontSize: 12 }}
                >
                  {row.reference}
                </Copy>
                <Copy role="cell" style={{ width: 130, fontSize: 13 }}>
                  {row.type}
                </Copy>
                <Box role="cell" style={{ width: 290, gap: 12 }}>
                  {row.items.map((item, index) => (
                    <Box key={index} style={{ gap: 3 }}>
                      <Copy style={{ fontWeight: "600", fontSize: 14 }}>
                        {item.quantity} × {item.name}
                      </Copy>
                      <Small>
                        {item.category}
                        {item.description ? ` · ${item.description}` : ""}
                      </Small>
                      {!!item.note && <Small>Note: {item.note}</Small>}
                    </Box>
                  ))}
                </Box>
                <Box role="cell" style={{ width: 200, gap: 4 }}>
                  <Copy style={{ fontSize: 13 }}>{row.customer || "—"}</Copy>
                  <Small>{row.email || "—"}</Small>
                </Box>
                {[
                  row.subtotal,
                  row.rewardAmount,
                  row.voucherAmount,
                  row.otherPayment,
                  row.total,
                ].map((value, index) => (
                  <Copy
                    key={index}
                    role="cell"
                    style={{
                      width: 110,
                      fontSize: 13,
                      fontWeight: index === 4 ? "700" : "400",
                    }}
                  >
                    {amount(value)}
                  </Copy>
                ))}
                <Copy role="cell" style={{ width: 180, fontSize: 13 }}>
                  {row.payment}
                </Copy>
                <Copy role="cell" style={{ width: 160, fontSize: 13 }}>
                  {row.status}
                </Copy>
              </Row>
            ))}
          </Box>
        </ScrollView>
      )}
    </Section>
  );
}
