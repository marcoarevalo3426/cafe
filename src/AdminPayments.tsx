import React, { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import Svg, { Circle, Line, Path, Rect, SvgText } from "./ChartSvg";
import { api } from "./api";
import { useApp } from "./context";
import { exportCSV } from "./platform";
import ReportDateField from "./ReportDateField";
import {
  Box,
  Row,
  Copy,
  Small,
  Heading,
  Btn,
  Select,
  Empty,
  ErrorText,
} from "./ui";
import {
  PAYMENT_STATES,
  type PaymentState,
  type PaymentTrendsReport,
} from "./monitoring";
import { defaultPaymentDates } from "./payment-trends";

const label = (state: PaymentState) => state[0].toUpperCase() + state.slice(1);
const series = {
  successful: { color: "#111111", dash: undefined },
  failed: { color: "#b3261e", dash: "7 3" },
  pending: { color: "#916000", dash: "2 3" },
  cancelled: { color: "#777777", dash: "10 3 2 3" },
  refunded: { color: "#1d4ed8", dash: "5 5" },
};
const dateLabel = (date: string) =>
  new Date(date + "T00:00:00Z").toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

function PaymentsGraph({ report }: { report: PaymentTrendsReport }) {
  const [width, setWidth] = useState(640);
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => setSelected(null), [report]);
  const { points, states } = report;
  const height = 260,
    left = 42,
    right = 20,
    top = 20,
    bottom = 42;
  const plotWidth = Math.max(1, width - left - right);
  const plotHeight = height - top - bottom;
  const maximumCount = Math.max(
    1,
    ...points.flatMap((point) => states.map((state) => point.counts[state])),
  );
  const step = Math.max(1, Math.ceil(maximumCount / 4));
  const x = (i: number) =>
    left +
    (points.length === 1
      ? plotWidth / 2
      : (i / (points.length - 1)) * plotWidth);
  const y = (n: number) => top + plotHeight - (n / (step * 4)) * plotHeight;
  const tickCount = Math.min(
    points.length,
    Math.max(2, Math.min(6, Math.floor(plotWidth / 75))),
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
  return (
    <Box style={{ gap: 14 }}>
      <Copy style={{ fontWeight: "700", fontSize: 20 }}>
        {report.storeName} · Payments per day
      </Copy>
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
          accessibilityLabel={`Daily payment records for ${report.storeName}. ${states.map((state) => `${label(state)}: ${report.totals[state]}`).join(". ")}. UTC.`}
        >
          {Array.from({ length: 5 }, (_, i) => (
            <React.Fragment key={i}>
              <Line
                x1={left}
                x2={width - right}
                y1={y(i * step)}
                y2={y(i * step)}
                stroke="#e3e3e3"
                strokeWidth={1}
              />
              <SvgText
                x={left - 9}
                y={y(i * step) + 4}
                textAnchor="end"
                fill="#666"
                fontSize={11}
              >
                {i * step}
              </SvgText>
            </React.Fragment>
          ))}
          {states.map((state) => (
            <React.Fragment key={state}>
              <Path
                d={points
                  .map(
                    (p, i) => `${i ? "L" : "M"}${x(i)},${y(p.counts[state])}`,
                  )
                  .join(" ")}
                fill="none"
                stroke={series[state].color}
                strokeWidth={2.5}
                strokeDasharray={series[state].dash}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {points.length <= 31 &&
                points.map((p, i) => (
                  <Circle
                    key={p.date}
                    cx={x(i)}
                    cy={y(p.counts[state])}
                    r={3}
                    fill={series[state].color}
                  />
                ))}
            </React.Fragment>
          ))}
          {ticks.map((i) => (
            <SvgText
              key={i}
              x={x(i)}
              y={height - 16}
              textAnchor={
                points.length === 1
                  ? "middle"
                  : i === 0
                    ? "start"
                    : i === points.length - 1
                      ? "end"
                      : "middle"
              }
              fill="#666"
              fontSize={11}
            >
              {dateLabel(points[i].date)}
            </SvgText>
          ))}
          {points.map((p, i) => {
            const start = i === 0 ? left : (x(i - 1) + x(i)) / 2;
            const end =
              i === points.length - 1 ? width - right : (x(i) + x(i + 1)) / 2;
            return (
              <Rect
                key={p.date}
                x={start}
                y={top}
                width={Math.max(1, end - start)}
                height={plotHeight}
                fill="transparent"
                onPress={() => setSelected(i)}
              />
            );
          })}
        </Svg>
      </View>
      <Row style={{ gap: 16, flexWrap: "wrap" }}>
        {states.map((state) => (
          <Row key={state} style={{ gap: 6 }}>
            <View
              style={{
                width: 16,
                height: 3,
                backgroundColor: series[state].color,
              }}
            />
            <Small>
              {label(state)}: {report.totals[state]}
            </Small>
          </Row>
        ))}
      </Row>
      {point && (
        <Row>
          <Btn
            compact
            outline
            label="Previous payment graph day"
            disabled={index === 0}
            onPress={() => setSelected(index - 1)}
          >
            ‹
          </Btn>
          <Box style={{ flex: 1, gap: 4, alignItems: "center" }}>
            <Copy style={{ fontWeight: "600" }}>{point.date} · UTC</Copy>
            <Small
              accessibilityLiveRegion="polite"
              style={{ textAlign: "center" }}
            >
              {states
                .map((state) => `${label(state)}: ${point.counts[state]}`)
                .join(" · ")}
            </Small>
          </Box>
          <Btn
            compact
            outline
            label="Next payment graph day"
            disabled={index === points.length - 1}
            onPress={() => setSelected(index + 1)}
          >
            ›
          </Btn>
        </Row>
      )}
      <Small>
        Tap a day or use the arrows to inspect its counts. Counts show current
        recorded statuses, including refund records, rather than amounts or
        status-change history.
      </Small>
    </Box>
  );
}

export default function AdminPayments() {
  const { data, run } = useApp();
  const [initial] = useState(defaultPaymentDates);
  const [storeId, setStoreId] = useState("");
  const [startDate, setStartDate] = useState(initial.startDate);
  const [endDate, setEndDate] = useState(initial.endDate);
  const [states, setStates] = useState<PaymentState[]>([...PAYMENT_STATES]);
  const [report, setReport] = useState<PaymentTrendsReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [sync, setSync] = useState<any>(null);
  const [syncing, setSyncing] = useState(false);
  const generation = useRef(0);
  const filters = { storeId, startDate, endDate, states };
  useEffect(() => {
    const id = ++generation.current;
    setReport(null);
    setError("");
    setLoading(false);
    if (storeId && startDate && endDate && states.length) {
      setLoading(true);
      void api<PaymentTrendsReport>(
        "/admin/operations/payments/trends",
        filters,
      )
        .then((result) => {
          if (id === generation.current) setReport(result);
        })
        .catch((err) => {
          if (id === generation.current)
            setError(err instanceof Error ? err.message : "Please try again.");
        })
        .finally(() => {
          if (id === generation.current) setLoading(false);
        });
    }
    return () => {
      generation.current++;
    };
  }, [storeId, startDate, endDate, states, revision]);
  const ready = !!storeId && !!startDate && !!endDate && states.length > 0;
  return (
    <Box style={{ gap: 16 }}>
      <Heading>Payments</Heading>
      <Row style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <Box style={{ minWidth: 220, flex: 1 }}>
          <Select
            label="Payments: Cafe"
            value={storeId}
            onChange={(value) => {
              setStoreId(value);
              setSync(null);
            }}
            options={[
              { value: "", label: "Select a cafe" },
              ...data.stores.map((store) => ({
                value: store.id,
                label: store.name,
              })),
            ]}
          />
        </Box>
        <ReportDateField
          label="Payments: Start date"
          value={startDate}
          onChange={setStartDate}
        />
        <ReportDateField
          label="Payments: End date"
          value={endDate}
          min={startDate}
          onChange={setEndDate}
        />
      </Row>
      <Box style={{ gap: 8 }}>
        <Copy>Payment status</Copy>
        <Row style={{ flexWrap: "wrap" }}>
          {PAYMENT_STATES.map((state) => (
            <Btn
              key={state}
              small
              selected={states.includes(state)}
              outline={!states.includes(state)}
              onPress={() =>
                setStates((current) =>
                  current.includes(state)
                    ? current.filter((value) => value !== state)
                    : PAYMENT_STATES.filter(
                        (value) => current.includes(value) || value === state,
                      ),
                )
              }
            >
              {label(state)}
            </Btn>
          ))}
        </Row>
      </Box>
      <Small>
        Select one or more statuses. The last 7 days, including today, are
        selected by default. Dates use UTC; choose up to 12 months.
      </Small>
      <Row style={{ flexWrap: "wrap" }}>
        <Btn
          small
          outline
          disabled={!ready || loading}
          onPress={() => setRevision((value) => value + 1)}
        >
          Refresh graph
        </Btn>
        <Btn
          small
          outline
          onPress={() => {
            const dates = defaultPaymentDates();
            setStoreId("");
            setStartDate(dates.startDate);
            setEndDate(dates.endDate);
            setStates([...PAYMENT_STATES]);
            setSync(null);
          }}
        >
          Reset filters
        </Btn>
        <Btn
          small
          outline
          disabled={!report || loading}
          onPress={() =>
            void run(async () => {
              const result = await api(
                "/admin/operations/payments/export",
                filters,
              );
              await exportCSV(result.csv, result.filename);
            })
          }
        >
          Export CSV
        </Btn>
        <Btn
          small
          disabled={!ready || syncing}
          onPress={() => {
            const currentGeneration = generation.current;
            setSyncing(true);
            void run(async () => {
              const result = await api("/admin/payment-sync", filters);
              if (currentGeneration === generation.current) setSync(result);
              setRevision((value) => value + 1);
            }).finally(() => setSyncing(false));
          }}
        >
          {syncing
            ? "Syncing provider logs…"
            : sync?.remaining
              ? "Continue provider sync"
              : "Sync provider logs"}
        </Btn>
      </Row>
      {!!sync && (
        <Small>
          Latest provider sync: {sync.imported ?? 0} observations imported.{" "}
          {sync.remaining
            ? `${sync.remaining} batches remaining.`
            : "Sync completed."}{" "}
          {(sync.warnings ?? []).join(" ")}
        </Small>
      )}
      {!!error && (
        <Box accessibilityLiveRegion="polite">
          <ErrorText>{error}</ErrorText>
        </Box>
      )}
      {!storeId ? (
        <Empty>Select a cafe to generate its payments graph.</Empty>
      ) : !startDate || !endDate ? (
        <Empty>Select both dates to generate the graph.</Empty>
      ) : !states.length ? (
        <Empty>Select at least one payment status.</Empty>
      ) : loading ? (
        <Copy>Loading payments graph…</Copy>
      ) : (
        report && (
          <>
            <Small>
              {report.storeName} · {report.startDate} to {report.endDate} · UTC
              · {report.total} records
            </Small>
            {!report.total && <Empty>No payments match these filters.</Empty>}
            <PaymentsGraph report={report} />
            {!!report.coverage && <Small>{report.coverage}</Small>}
          </>
        )
      )}
    </Box>
  );
}
