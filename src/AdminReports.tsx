import React, { useState } from "react";
import { ScrollView } from "react-native";
import { useApp } from "./context";
import { api } from "./api";
import { exportCSV } from "./platform";
import { Box, Row, Copy, Small, Field, Check, Btn, Empty } from "./ui";
import ReportDateField from "./ReportDateField";
import FeedbackInbox from "./FeedbackInbox";
import {
  calendarDateRange,
  defaultReportDates,
  reportDate,
} from "./order-reports";
import {
  ADMIN_LOG_LIMIT,
  feedbackReportCSV,
  errorLogReportCSV,
  type AdminFeedbackReport,
  type AdminLogReport,
} from "./admin-reports";

function useReportDates() {
  const [initial] = useState(defaultReportDates);
  const [startDate, setStartDate] = useState(initial.startDate);
  const [endDate, setEndDate] = useState(initial.endDate);
  let range: ReturnType<typeof calendarDateRange> | null = null;
  let error = "";
  try {
    range = calendarDateRange(startDate, endDate);
  } catch (err) {
    error = (err as Error).message;
  }
  return { startDate, endDate, setStartDate, setEndDate, range, error };
}
function ReportDates({ dates }: { dates: ReturnType<typeof useReportDates> }) {
  return (
    <Box>
      <Row style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
        <ReportDateField
          label="Start date"
          value={dates.startDate}
          onChange={dates.setStartDate}
        />
        <ReportDateField
          label="End date"
          value={dates.endDate}
          onChange={dates.setEndDate}
          min={dates.startDate || undefined}
        />
      </Row>
      <Small>Start and end dates are inclusive and use Melbourne time.</Small>
      {!!dates.error && (
        <Copy accessibilityLiveRegion="polite" style={{ color: "#b3261e" }}>
          {dates.error}
        </Copy>
      )}
    </Box>
  );
}
export function AdminFeedback() {
  const { data, run } = useApp();
  const dates = useReportDates();
  const [allCafes, setAllCafes] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const cafes = new Map(data.stores.map((store) => [store.id, store.name]));
  for (const item of data.feedback ?? [])
    if (item.storeId && !cafes.has(item.storeId))
      cafes.set(item.storeId, item.storeName || "Removed cafe");
  const choices = [...cafes]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .filter(([, name]) =>
      name.toLowerCase().includes(search.trim().toLowerCase()),
    );
  const entries = (data.feedback ?? []).filter(
    (item) =>
      dates.range &&
      item.createdAt >= dates.range.start &&
      item.createdAt < dates.range.endExclusive &&
      (allCafes || (item.storeId && selected.includes(item.storeId))),
  );
  return (
    <Box style={{ gap: 24 }}>
      <Copy style={{ fontSize: 20, fontWeight: "700" }}>Feedback report</Copy>
      <Box>
        <Copy style={{ fontWeight: "600" }}>Cafes</Copy>
        <Check
          label="All cafes"
          checked={allCafes}
          onPress={() => {
            setAllCafes(!allCafes);
            setSelected([]);
          }}
        />
        <Field
          label="Search cafes"
          value={search}
          onChange={setSearch}
          placeholder="Search cafe names"
        />
        <ScrollView style={{ maxHeight: 200 }} nestedScrollEnabled>
          <Box style={{ gap: 8 }}>
            {choices.map(([id, name]) => (
              <Check
                key={id}
                label={name}
                checked={allCafes || selected.includes(id)}
                onPress={() => {
                  setSelected(
                    allCafes
                      ? [...cafes.keys()].filter((value) => value !== id)
                      : selected.includes(id)
                        ? selected.filter((value) => value !== id)
                        : [...selected, id],
                  );
                  setAllCafes(false);
                }}
              />
            ))}
            {!choices.length && <Small>No cafes found.</Small>}
          </Box>
        </ScrollView>
        {!allCafes && !selected.length && (
          <Small>Choose at least one cafe or select all cafes.</Small>
        )}
      </Box>
      <ReportDates dates={dates} />
      <Btn
        disabled={!dates.range || (!allCafes && !selected.length)}
        onPress={() =>
          void run(async () => {
            const report = await api<AdminFeedbackReport>(
              "/admin/reports/feedback",
              {
                startDate: dates.startDate,
                endDate: dates.endDate,
                ...(allCafes ? {} : { storeIds: selected }),
              },
            );
            await exportCSV(
              feedbackReportCSV(report),
              `cafe-feedback-${report.startDate}-to-${report.endDate}.csv`,
            );
          })
        }
      >
        Export feedback CSV
      </Btn>
      <Small>
        {entries.length} feedback messages match the selected cafes and dates.
      </Small>
      <FeedbackInbox
        key={JSON.stringify([
          allCafes,
          selected,
          dates.startDate,
          dates.endDate,
        ])}
        entries={entries}
        emptyMessage="No feedback matches the selected cafes and dates."
      />
    </Box>
  );
}
export function AdminErrorLogs() {
  const { data, run } = useApp();
  const dates = useReportDates();
  const logs = [...(data.logs ?? [])]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, ADMIN_LOG_LIMIT);
  return (
    <Box style={{ gap: 24 }}>
      <Copy style={{ fontSize: 20, fontWeight: "700" }}>Export error logs</Copy>
      <ReportDates dates={dates} />
      <Btn
        disabled={!dates.range}
        onPress={() =>
          void run(async () => {
            const report = await api<AdminLogReport>(
              "/admin/reports/error-logs",
              { startDate: dates.startDate, endDate: dates.endDate },
            );
            await exportCSV(
              errorLogReportCSV(report),
              `cafe-error-logs-${report.startDate}-to-${report.endDate}.csv`,
            );
          })
        }
      >
        Export error logs CSV
      </Btn>
      <Small>
        The latest {ADMIN_LOG_LIMIT} error logs are shown below. CSV exports
        include all retained logs in the selected date range. Logs are retained
        for 30 days.
      </Small>
      {!logs.length && <Empty>No errors recorded.</Empty>}
      {logs.map((log) => (
        <Box
          key={log.id}
          style={{
            gap: 8,
            paddingVertical: 12,
            borderBottomWidth: 1,
            borderColor: "#d9d9d9",
          }}
        >
          <Small>{reportDate(log.createdAt)} · Melbourne time</Small>
          <Copy>{log.message}</Copy>
        </Box>
      ))}
    </Box>
  );
}
