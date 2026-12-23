import React, { useEffect, useState } from "react";
import { ScrollView } from "react-native";
import { useApp } from "./context";
import { api } from "./api";
import { exportCSV } from "./platform";
import {
  Box,
  Row,
  Copy,
  Small,
  Field,
  Check,
  Btn,
  Empty,
  Select,
  Dialog,
} from "./ui";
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

import {
  ERROR_LOG_CATEGORIES,
  errorLogCategoryLabel,
  type ErrorLogCategory,
  type AdminErrorLogList,
} from "./error-logs";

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
  const { data, run, refresh } = useApp();
  const dates = useReportDates();
  const [category, setCategory] = useState<ErrorLogCategory | "">("");
  const [result, setResult] = useState<AdminErrorLogList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const logRevision = JSON.stringify(data.logs ?? []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setResult(null);
    setError("");
    void api<AdminErrorLogList>(
      "/admin/error-logs" +
        (category ? `?category=${encodeURIComponent(category)}` : ""),
    )
      .then((next) => {
        if (active) setResult(next);
      })
      .catch((err) => {
        if (active)
          setError(
            err instanceof Error ? err.message : "Could not load error logs.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [category, reload, logRevision]);
  const logs = result?.rows ?? [];
  return (
    <Box style={{ gap: 24 }}>
      <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <Copy style={{ fontSize: 20, fontWeight: "700" }}>Error logs</Copy>
        <Btn small outline onPress={() => setReload((value) => value + 1)}>
          Refresh
        </Btn>
      </Row>
      <Select
        label="Error category"
        value={category}
        options={[
          { value: "", label: "All categories" },
          ...ERROR_LOG_CATEGORIES,
        ]}
        onChange={(value) => setCategory(value as ErrorLogCategory | "")}
      />
      <ReportDates dates={dates} />
      <Btn
        disabled={!dates.range}
        onPress={() =>
          void run(async () => {
            const report = await api<AdminLogReport>(
              "/admin/reports/error-logs",
              {
                startDate: dates.startDate,
                endDate: dates.endDate,
                ...(category ? { category } : {}),
              },
            );
            await exportCSV(
              errorLogReportCSV(report),
              `cafe-error-logs${category ? `-${category}` : ""}-${report.startDate}-to-${report.endDate}.csv`,
            );
          })
        }
      >
        Export error logs CSV
      </Btn>
      <Btn
        outline
        disabled={loading || !result?.total}
        onPress={() => setConfirmDelete(true)}
      >
        Delete all error logs
      </Btn>
      <Small>
        The latest {ADMIN_LOG_LIMIT} logs in the selected category are shown
        below. CSV exports include all retained logs matching the category and
        selected dates. Logs are retained for 30 days.
      </Small>
      {loading && (
        <Small accessibilityLiveRegion="polite">Loading error logs…</Small>
      )}
      {!!error && (
        <Copy accessibilityLiveRegion="polite" style={{ color: "#b3261e" }}>
          {error}
        </Copy>
      )}
      {!loading && result && (
        <Small accessibilityLiveRegion="polite">
          Showing {logs.length} of {result.matching} error logs
          {category ? ` in ${errorLogCategoryLabel(category)}` : ""}.
        </Small>
      )}
      {!loading && result && !logs.length && (
        <Empty>
          {result.total
            ? "No error logs in this category."
            : "No errors recorded."}
        </Empty>
      )}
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
          <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <Small style={{ color: "#1e1e1e", fontWeight: "700" }}>
              {errorLogCategoryLabel(log.category)}
            </Small>
            <Small>{reportDate(log.createdAt)} · Melbourne time</Small>
          </Row>
          <Copy>{log.message}</Copy>
        </Box>
      ))}
      <Dialog
        visible={confirmDelete}
        title="Delete all error logs?"
        onClose={() => setConfirmDelete(false)}
      >
        <Copy>
          Permanently delete all stored error logs across every category and
          date, including logs hidden by the current filter? This cannot be
          undone.
        </Copy>
        <Btn
          onPress={() =>
            void run(async () => {
              await api("/admin/error-logs/delete-all", { confirm: true });
              setConfirmDelete(false);
              setResult({ rows: [], total: 0, matching: 0 });
              await refresh();
              setReload((value) => value + 1);
            }, "All error logs deleted.")
          }
        >
          Delete all error logs
        </Btn>
        <Btn outline onPress={() => setConfirmDelete(false)}>
          Cancel
        </Btn>
      </Dialog>
    </Box>
  );
}
