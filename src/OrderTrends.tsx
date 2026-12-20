import { reportTimeZoneLabel } from "./report-timezone";
import React, { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import Svg, { Circle, Line, Path, Rect, SvgText } from "./ChartSvg";
import { api } from "./api";
import { useApp } from "./context";
import { Box, Row, Copy, Small, Btn, ErrorText } from "./ui";
import ReportDateField from "./ReportDateField";
import { lastReportDate, reportDateRange } from "./order-reports";
import {
  defaultTrendDates,
  trendPeriodLabel,
  type OrderTrendGrouping,
  type OwnerOrderTrends,
} from "./order-trends";

const number = (value: number) =>
  value.toLocaleString("en-AU", { maximumFractionDigits: 2 });

function OrderTrendGraph({
  report,
  grouping,
}: {
  report: OwnerOrderTrends;
  grouping: OrderTrendGrouping;
}) {
  const [width, setWidth] = useState(640);
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => setSelected(null), [report, grouping]);
  const points = grouping === "day" ? report.daily : report.monthly;
  const average =
    grouping === "day" ? report.averagePerDay : report.averagePerMonth;
  const height = 250,
    left = 44,
    right = 18,
    top = 20,
    bottom = 42;
  const plotWidth = Math.max(1, width - left - right),
    plotHeight = height - top - bottom;
  const step = Math.max(
    1,
    Math.ceil(Math.max(...points.map((point) => point.orders), 1) / 4),
  );
  const maximum = step * 4;
  const x = (index: number) =>
    left +
    (points.length === 1
      ? plotWidth / 2
      : (index / (points.length - 1)) * plotWidth);
  const y = (value: number) =>
    top + plotHeight - (value / maximum) * plotHeight;
  const path = points
    .map((point, index) => `${index ? "L" : "M"}${x(index)},${y(point.orders)}`)
    .join(" ");
  const tickCount = Math.min(
    points.length,
    Math.max(2, Math.min(6, Math.floor(plotWidth / 90) + 1)),
  );
  const ticks = [
    ...new Set(
      Array.from({ length: tickCount }, (_, i) =>
        tickCount === 1
          ? 0
          : Math.round((i / (tickCount - 1)) * (points.length - 1)),
      ),
    ),
  ];
  const index = Math.min(selected ?? points.length - 1, points.length - 1);
  const point = points[index];
  const period = grouping === "day" ? "day" : "month";
  return (
    <Box style={{ gap: 12 }}>
      <View
        onLayout={(event) => {
          const next = event.nativeEvent.layout.width;
          if (next > 0) setWidth(Math.max(240, next));
        }}
      >
        <Svg
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          accessible
          accessibilityRole="image"
          accessibilityLabel={`Orders per ${period}. ${report.totalOrders} orders. Average ${number(average)} orders per ${period}.`}
        >
          {Array.from({ length: 5 }, (_, index) => {
            const value = index * step;
            return (
              <React.Fragment key={value}>
                <Line
                  x1={left}
                  x2={width - right}
                  y1={y(value)}
                  y2={y(value)}
                  stroke="#e3e3e3"
                  strokeWidth={1}
                />
                <SvgText
                  x={left - 10}
                  y={y(value) + 4}
                  textAnchor="end"
                  fill="#666"
                  fontSize={11}
                >
                  {value}
                </SvgText>
              </React.Fragment>
            );
          })}
          <Line
            x1={left}
            x2={width - right}
            y1={y(average)}
            y2={y(average)}
            stroke="#777"
            strokeDasharray="6 5"
            strokeWidth={1.5}
          />
          <Path
            d={path}
            fill="none"
            stroke="#000"
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {points.length <= 40 &&
            points.map((point, index) => (
              <Circle
                key={point.period}
                cx={x(index)}
                cy={y(point.orders)}
                r={3}
                fill="#000"
              />
            ))}
          {!!point && (
            <Circle
              cx={x(index)}
              cy={y(point.orders)}
              r={5}
              fill="#000"
              stroke="#fff"
              strokeWidth={2}
            />
          )}
          {ticks.map((index) => (
            <SvgText
              key={index}
              x={x(index)}
              y={height - 16}
              textAnchor={
                points.length === 1
                  ? "middle"
                  : index === 0
                    ? "start"
                    : index === points.length - 1
                      ? "end"
                      : "middle"
              }
              fill="#666"
              fontSize={11}
            >
              {trendPeriodLabel(points[index].period, grouping, true)}
            </SvgText>
          ))}
          {points.map((point, index) => {
            const start =
              points.length === 1
                ? left
                : index === 0
                  ? left
                  : (x(index - 1) + x(index)) / 2;
            const end =
              points.length === 1
                ? width - right
                : index === points.length - 1
                  ? width - right
                  : (x(index) + x(index + 1)) / 2;
            return (
              <Rect
                key={point.period}
                x={start}
                y={top}
                width={Math.max(1, end - start)}
                height={plotHeight}
                fill="transparent"
                onPress={() => setSelected(index)}
              />
            );
          })}
        </Svg>
      </View>
      <Row style={{ gap: 16, flexWrap: "wrap" }}>
        <Row style={{ gap: 6 }}>
          <View style={{ width: 22, height: 3, backgroundColor: "#000" }} />
          <Small>Orders per {period}</Small>
        </Row>
        <Small>
          – – Average: {number(average)} per {period}
        </Small>
      </Row>
      {point && (
        <Row style={{ justifyContent: "space-between" }}>
          <Btn
            compact
            outline
            label="Previous graph period"
            disabled={index === 0}
            onPress={() => setSelected(index - 1)}
          >
            ‹
          </Btn>
          <Box style={{ flex: 1, gap: 2, alignItems: "center" }}>
            <Copy style={{ fontWeight: "600", textAlign: "center" }}>
              {trendPeriodLabel(point.period, grouping)}
            </Copy>
            <Small accessibilityLiveRegion="polite">
              {point.orders} {point.orders === 1 ? "order" : "orders"}
            </Small>
          </Box>
          <Btn
            compact
            outline
            label="Next graph period"
            disabled={index === points.length - 1}
            onPress={() => setSelected(index + 1)}
          >
            ›
          </Btn>
        </Row>
      )}
      <Small>Tap the graph or use the arrows to inspect a {period}.</Small>
    </Box>
  );
}

export default function OrderTrends({
  active = true,
  timeZone,
}: {
  active?: boolean;
  timeZone: string;
}) {
  const { data } = useApp();
  const [initial] = useState(() => defaultTrendDates(Date.now(), timeZone));
  const [startDate, setStartDate] = useState(initial.startDate);
  const [endDate, setEndDate] = useState(initial.endDate);
  const [grouping, setGrouping] = useState<OrderTrendGrouping>("month");
  const [report, setReport] = useState<OwnerOrderTrends | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const initialized = useRef(false),
    request = useRef(0);
  const storeId = data.user?.storeId;
  let maxEnd: string | undefined;
  try {
    maxEnd = lastReportDate(startDate);
  } catch {}
  async function update() {
    setError("");
    try {
      reportDateRange(startDate, endDate, timeZone);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    const current = ++request.current;
    setLoading(true);
    try {
      const result = await api<OwnerOrderTrends>("/reports/order-trends", {
        startDate,
        endDate,
      });
      if (current === request.current && result.storeId === storeId)
        setReport(result);
    } catch (err) {
      if (current === request.current) setError((err as Error).message);
    } finally {
      if (current === request.current) setLoading(false);
    }
  }
  useEffect(() => {
    if (!active || initialized.current) return;
    initialized.current = true;
    void update();
  }, [active]);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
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
      <Copy style={{ fontWeight: "700", fontSize: 20 }}>Order trends</Copy>
      <Small>
        App orders and processed voucher purchases. Choose up to 12 months of
        available history. Dates use {reportTimeZoneLabel(timeZone)}.
      </Small>
      <Row style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
        <ReportDateField
          label="Graph start date"
          value={startDate}
          onChange={setStartDate}
        />
        <ReportDateField
          label="Graph end date"
          value={endDate}
          onChange={setEndDate}
          min={startDate || undefined}
          max={maxEnd}
        />
      </Row>
      <Btn
        disabled={loading || !startDate || !endDate}
        onPress={() => void update()}
      >
        {loading ? "Loading graph…" : "Update graph"}
      </Btn>
      {!!error && <ErrorText>{error}</ErrorText>}
      <Box style={{ gap: 8 }}>
        <Copy>Orders and average</Copy>
        <Row style={{ flexWrap: "wrap" }}>
          <Btn
            selected={grouping === "day"}
            outline={grouping !== "day"}
            onPress={() => setGrouping("day")}
          >
            Per day
          </Btn>
          <Btn
            selected={grouping === "month"}
            outline={grouping !== "month"}
            onPress={() => setGrouping("month")}
          >
            Per month
          </Btn>
        </Row>
      </Box>
      {report && (
        <>
          <Small>
            {report.storeName} · {report.startDate} to {report.endDate} ·{" "}
            {reportTimeZoneLabel(report.timeZone)}
          </Small>
          <Row style={{ flexWrap: "wrap", alignItems: "stretch" }}>
            {[
              ["Total orders", report.totalOrders],
              ["Avg orders per day", report.averagePerDay],
              ["Avg orders per month", report.averagePerMonth],
            ].map(([label, value]) => (
              <Box
                key={label}
                style={{
                  flex: 1,
                  minWidth: 130,
                  gap: 4,
                  padding: 14,
                  backgroundColor: "#f5f5f5",
                  borderRadius: 8,
                }}
              >
                <Small>{label}</Small>
                <Copy style={{ fontSize: 24, fontWeight: "700" }}>
                  {number(value as number)}
                </Copy>
              </Box>
            ))}
          </Row>
          {!report.totalOrders && <Copy>No orders in this date range.</Copy>}
          <OrderTrendGraph report={report} grouping={grouping} />
          <Small>
            Averages include periods with no orders. Partial months count as one
            month.
          </Small>
        </>
      )}
    </Box>
  );
}
