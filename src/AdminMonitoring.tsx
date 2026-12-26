import React, { useEffect, useRef, useState } from "react";
import { ScrollView } from "react-native";
import { api } from "./api";
import { useApp } from "./context";
import { exportCSV } from "./platform";
import { money } from "./types";
import ReportDateField from "./ReportDateField";
import AdminPayments from "./AdminPayments";
import {
  Box,
  Row,
  Copy,
  Small,
  Heading,
  Btn,
  Field,
  Select,
  Dialog,
  Empty,
} from "./ui";
import {
  ALERT_EMAIL,
  DEFAULT_MONITORING_POLICY,
  type ActivityLog,
  type PaymentLog,
  type OperationsReport,
  type ReportKind,
  type AwsDashboard,
  type MonitoringPolicy,
} from "./monitoring";
const time = (at: number) =>
  new Date(at).toISOString().replace("T", " ").replace(".000Z", " UTC");
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Please try again.";
function Cell({
  children,
  width = 160,
}: {
  children: React.ReactNode;
  width?: number;
}) {
  return (
    <Box
      role="cell"
      style={{ width, flexShrink: 0, padding: 10, justifyContent: "center" }}
    >
      <Copy>{children}</Copy>
    </Box>
  );
}
export function ManagementReports() {
  return (
    <Box style={{ gap: 36 }}>
      <AdminPayments />
      <ReportTable kind="activity" title="Account activity" />
    </Box>
  );
}
function ReportTable({ kind, title }: { kind: ReportKind; title: string }) {
  const { data, run, notice } = useApp();
  const [storeId, setStoreId] = useState(""),
    [startDate, setStartDate] = useState(""),
    [endDate, setEndDate] = useState(""),
    [state, setState] = useState("");
  const [report, setReport] = useState<OperationsReport<
      PaymentLog | ActivityLog
    > | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [page, setPage] = useState(1),
    [revision, setRevision] = useState(0),
    [remove, setRemove] = useState<string[]>([]),
    [confirmDeleteAll, setConfirmDeleteAll] = useState(false),
    [deletingAll, setDeletingAll] = useState(false),
    [sync, setSync] = useState<any>(null),
    [syncing, setSyncing] = useState(false);
  const generation = useRef(0);
  const deleteAllInFlight = useRef(false);
  const filters = {
    storeId: storeId || undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    state: state || undefined,
    page,
  };
  useEffect(() => {
    const id = ++generation.current;
    setLoading(true);
    setError("");
    setReport(null);
    void api(`/admin/operations/${kind}`, filters)
      .then((value) => {
        if (id === generation.current) setReport(value);
      })
      .catch((err) => {
        if (id === generation.current) setError(errorText(err));
      })
      .finally(() => {
        if (id === generation.current) setLoading(false);
      });
    return () => {
      generation.current++;
    };
  }, [kind, storeId, startDate, endDate, state, page, revision]);
  useEffect(() => {
    if (kind === "payments")
      void api("/admin/payment-sync")
        .then(setSync)
        .catch(() => {});
  }, [kind, revision]);
  const cafe = (id?: string) =>
    data.stores.find((s) => s.id === id)?.name ??
    (id ? "Removed cafe" : "Global / unassigned");
  async function synchronize() {
    setSyncing(true);
    setError("");
    try {
      const status = await api("/admin/payment-sync", filters);
      setSync(status);
      setRevision((v) => v + 1);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSyncing(false);
    }
  }
  return (
    <Box style={{ gap: 16 }}>
      <Heading>{title}</Heading>
      <Row style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <Box style={{ minWidth: 220, flex: 1 }}>
          <Select
            label={`${title}: Cafe`}
            value={storeId}
            onChange={(value) => {
              setStoreId(value);
              setPage(1);
            }}
            options={[
              { value: "", label: "All cafes" },
              ...data.stores.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </Box>
        <ReportDateField
          label={`${title}: Start date`}
          value={startDate}
          onChange={(value) => {
            setStartDate(value);
            setPage(1);
          }}
        />
        <ReportDateField
          label={`${title}: End date`}
          value={endDate}
          min={startDate || undefined}
          onChange={(value) => {
            setEndDate(value);
            setPage(1);
          }}
        />
        {kind === "payments" && (
          <Box style={{ minWidth: 190 }}>
            <Select
              label="Payment status"
              value={state}
              onChange={(value) => {
                setState(value);
                setPage(1);
              }}
              options={[
                { value: "", label: "All statuses" },
                ...(
                  [
                    "successful",
                    "failed",
                    "pending",
                    "cancelled",
                    "refunded",
                  ] as const
                ).map((value) => ({
                  value,
                  label: value[0].toUpperCase() + value.slice(1),
                })),
              ]}
            />
          </Box>
        )}
      </Row>
      <Small>
        All cafes and all dates are shown by default. Date filters and times use
        UTC; select both dates to filter, up to 12 months.
      </Small>
      <Row style={{ flexWrap: "wrap" }}>
        <Btn
          small
          outline
          disabled={loading}
          onPress={() => setRevision((v) => v + 1)}
        >
          Refresh
        </Btn>
        <Btn
          small
          outline
          onPress={() => {
            setStoreId("");
            setStartDate("");
            setEndDate("");
            setState("");
            setPage(1);
          }}
        >
          Clear filters
        </Btn>
        <Btn
          small
          outline
          disabled={!report || loading}
          onPress={() =>
            void run(async () => {
              const result = await api(
                `/admin/operations/${kind}/export`,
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
          outline
          disabled={
            loading ||
            deletingAll ||
            (kind === "payments" && !report?.rows.length)
          }
          onPress={() =>
            kind === "activity"
              ? setConfirmDeleteAll(true)
              : setRemove(report!.rows.map((row) => row.id))
          }
        >
          {kind === "activity"
            ? "Delete all Account activity logs"
            : "Delete logs on this page"}
        </Btn>
        {kind === "payments" && (
          <Btn small disabled={syncing} onPress={() => void synchronize()}>
            {syncing
              ? "Syncing provider logs…"
              : sync?.remaining
                ? "Continue provider sync"
                : "Sync provider logs"}
          </Btn>
        )}
      </Row>
      {sync && kind === "payments" && (
        <Small>
          {sync.remaining
            ? `Provider sync in progress: ${sync.remaining} batches remaining.`
            : `Provider sync completed${sync.completedAt ? ` ${time(sync.completedAt)}` : ""}.`}{" "}
          {sync.imported ?? 0} provider observations imported.{" "}
          {(sync.warnings ?? []).join(" ")}
        </Small>
      )}
      {!!report?.coverage && <Small>{report.coverage}</Small>}
      {!!error && (
        <Copy accessibilityLiveRegion="polite" style={{ color: "#b3261e" }}>
          {error}
        </Copy>
      )}
      {loading ? (
        <Copy>Loading report…</Copy>
      ) : (
        report && (
          <>
            <Small>
              {report.total} logs · page {page} of {report.pages}
            </Small>
            <ScrollView horizontal>
              <Box
                role="table"
                aria-label={`${title} report`}
                style={{ minWidth: 1100, gap: 0 }}
              >
                <Row role="row" style={{ backgroundColor: "#eee", gap: 0 }}>
                  {(kind === "payments"
                    ? [
                        "Time (UTC)",
                        "Cafe",
                        "Provider / reference",
                        "Checkout / order",
                        "Kind / status",
                        "Amount",
                        "Anomalies",
                        "Delete",
                      ]
                    : [
                        "Time (UTC)",
                        "Cafe",
                        "Actor / attempted email",
                        "Role",
                        "Action / target",
                        "Details",
                        "Delete",
                      ]
                  ).map((label, index) => (
                    <Cell
                      key={label}
                      width={
                        index === 0
                          ? 210
                          : label === "Delete"
                            ? 90
                            : label === "Anomalies" || label === "Details"
                              ? 260
                              : 180
                      }
                    >
                      <Copy style={{ fontWeight: "700" }}>{label}</Copy>
                    </Cell>
                  ))}
                </Row>
                {report.rows.map((row) => (
                  <Row
                    key={row.id}
                    role="row"
                    style={{
                      gap: 0,
                      borderBottomWidth: 1,
                      borderColor: "#ddd",
                      alignItems: "stretch",
                    }}
                  >
                    <Cell width={210}>{time(row.createdAt)}</Cell>
                    <Cell width={180}>{cafe(row.storeId)}</Cell>
                    {"provider" in row ? (
                      <>
                        <Cell width={180}>
                          {row.provider} · {row.providerId}
                        </Cell>
                        <Cell width={180}>
                          {row.orderNumber
                            ? `#${row.orderNumber}`
                            : (row.checkoutId ?? "No app checkout")}
                        </Cell>
                        <Cell width={180}>
                          {row.kind} · {row.state}
                        </Cell>
                        <Cell width={180}>
                          {money(row.amount, row.currency)}
                        </Cell>
                        <Cell width={260}>
                          {row.issues.length
                            ? row.issues.join(" · ")
                            : row.attribution === "unattributed"
                              ? "Provider ownership needs review"
                              : "—"}
                        </Cell>
                      </>
                    ) : (
                      <>
                        <Cell width={180}>
                          {row.actor.email || row.actor.id}
                        </Cell>
                        <Cell width={180}>{row.actor.role}</Cell>
                        <Cell width={180}>
                          {row.action.replaceAll("_", " ")}
                          {row.target ? ` · ${row.target}` : ""}
                        </Cell>
                        <Cell width={260}>{row.summary}</Cell>
                      </>
                    )}
                    <Box
                      role="cell"
                      style={{
                        width: 90,
                        padding: 10,
                        justifyContent: "center",
                      }}
                    >
                      <Btn
                        compact
                        outline
                        label={`Delete log ${row.id}`}
                        onPress={() => setRemove([row.id])}
                      >
                        ×
                      </Btn>
                    </Box>
                  </Row>
                ))}
              </Box>
            </ScrollView>
            {!report.rows.length && <Empty>No logs match these filters.</Empty>}
            <Row>
              <Btn
                small
                outline
                disabled={page <= 1}
                onPress={() => setPage((p) => p - 1)}
              >
                Previous
              </Btn>
              <Btn
                small
                outline
                disabled={page >= report.pages}
                onPress={() => setPage((p) => p + 1)}
              >
                Next
              </Btn>
            </Row>
          </>
        )
      )}
      <Dialog
        visible={confirmDeleteAll}
        title="Delete all Account activity logs?"
        onClose={() => {
          if (!deleteAllInFlight.current) setConfirmDeleteAll(false);
        }}
      >
        <Copy>
          Permanently delete all Customer and Owner activity logs from the
          database across every cafe and date, including previously hidden logs?
          This ignores the current filters and cannot be undone. Orders,
          vouchers, accounts and payment records will be kept.
        </Copy>
        <Row>
          <Btn
            outline
            disabled={deletingAll}
            onPress={() => setConfirmDeleteAll(false)}
          >
            Cancel
          </Btn>
          <Btn
            disabled={deletingAll}
            onPress={() => {
              if (deleteAllInFlight.current) return;
              deleteAllInFlight.current = true;
              setDeletingAll(true);
              void run(async () => {
                const result = await api<{ deleted: number }>(
                  "/admin/operations/activity/delete-all",
                  { confirm: true },
                );
                setConfirmDeleteAll(false);
                setStoreId("");
                setStartDate("");
                setEndDate("");
                setState("");
                setPage(1);
                setReport(null);
                setRevision((v) => v + 1);
                notice(`${result.deleted} Account activity logs deleted.`);
              }).finally(() => {
                deleteAllInFlight.current = false;
                setDeletingAll(false);
              });
            }}
          >
            {deletingAll ? "Deleting…" : "Delete all logs"}
          </Btn>
        </Row>
      </Dialog>
      <Dialog
        visible={remove.length > 0}
        title="Delete report logs?"
        onClose={() => setRemove([])}
      >
        <Copy>
          Remove {remove.length} logs from this report? Orders, vouchers and
          payment transactions will be kept. Removing logs does not refund a
          payment or suppress monitoring alerts.
        </Copy>
        <Row>
          <Btn outline onPress={() => setRemove([])}>
            Cancel
          </Btn>
          <Btn
            onPress={() =>
              void run(async () => {
                await api(`/admin/operations/${kind}/delete`, {
                  ...filters,
                  ids: remove,
                  confirm: true,
                });
                setRemove([]);
                setRevision((v) => v + 1);
                notice("Report logs removed.");
              })
            }
          >
            Delete logs
          </Btn>
        </Row>
      </Dialog>
    </Box>
  );
}
export function AwsManagement() {
  const { run } = useApp();
  const [dashboard, setDashboard] = useState<AwsDashboard | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [amount, setAmount] = useState(""),
    [confirm, setConfirm] = useState(false),
    [policy, setPolicy] = useState<MonitoringPolicy | null>(null),
    [settings, setSettings] = useState<Record<string, string>>({});
  async function load() {
    setLoading(true);
    setError("");
    try {
      const result = await api<AwsDashboard>("/admin/aws");
      setDashboard(result);
      setAmount(result.budget?.amount ?? "");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    void api("/admin/monitoring/settings")
      .then((result) => {
        setPolicy(result.value);
        setSettings(
          Object.fromEntries(
            Object.entries(result.value).map(([key, value]) => [
              key,
              String(value),
            ]),
          ),
        );
      })
      .catch((err) => setError(errorText(err)));
  }, []);
  const budget = dashboard?.budget;
  return (
    <Box style={{ gap: 24 }}>
      <Heading>AWS</Heading>
      <Copy>Service health, spending and budget</Copy>
      <Btn outline disabled={loading} onPress={() => void load()}>
        {loading ? "Loading AWS data…" : "Refresh AWS data"}
      </Btn>
      {!!error && (
        <Copy style={{ color: "#b3261e" }} accessibilityLiveRegion="polite">
          {error}
        </Copy>
      )}
      {dashboard && (
        <>
          <Small>
            {dashboard.account
              ? `Account ${dashboard.account} · ${dashboard.region} · `
              : ""}
            Checked {time(dashboard.fetchedAt)}. Metrics cover the last 24
            hours.
          </Small>
          {dashboard.warnings.map((warning, index) => (
            <Small key={index}>{warning}</Small>
          ))}
          <Box
            style={{
              borderWidth: 1,
              borderColor: "#ddd",
              borderRadius: 10,
              padding: 20,
            }}
          >
            <Heading>AWS budget</Heading>
            {budget ? (
              <>
                <Copy>{budget.name}</Copy>
                <Copy>
                  Limit: {budget.amount} {budget.currency} ·{" "}
                  {budget.period.toLowerCase()}
                </Copy>
                <Copy>
                  Actual spend: {budget.actual ?? "Unavailable"}{" "}
                  {budget.actual !== null ? budget.currency : ""}
                </Copy>
                <Copy>
                  Forecast: {budget.forecast ?? "Unavailable"}{" "}
                  {budget.forecast !== null ? budget.currency : ""}
                </Copy>
                <Field
                  label={`Monthly budget (${budget.currency})`}
                  value={amount}
                  onChange={setAmount}
                  keyboardType="decimal-pad"
                  editable={budget.editable}
                />
                <Btn
                  disabled={
                    !budget.editable || !amount || amount === budget.amount
                  }
                  onPress={() => setConfirm(true)}
                >
                  Update AWS budget
                </Btn>
                {!budget.editable && (
                  <Small>
                    This budget uses a type or automatic adjustment that must be
                    edited in AWS.
                  </Small>
                )}
              </>
            ) : (
              <Empty>Current AWS budget is unavailable.</Empty>
            )}
            <Small>
              AWS budgets provide spending alerts; they do not stop spending.
              Billing data may be cached for an hour and AWS updates are
              delayed.
            </Small>
          </Box>
          <ScrollView horizontal>
            <Box
              role="table"
              aria-label="AWS metrics"
              style={{ minWidth: 650, gap: 0 }}
            >
              <Row role="row" style={{ gap: 0, backgroundColor: "#eee" }}>
                <Cell width={300}>Metric</Cell>
                <Cell>Latest sample</Cell>
                <Cell>24-hour total</Cell>
              </Row>
              {dashboard.metrics.map((metric) => (
                <Row
                  key={metric.id}
                  role="row"
                  style={{ gap: 0, borderBottomWidth: 1, borderColor: "#ddd" }}
                >
                  <Cell width={300}>{metric.label}</Cell>
                  <Cell>
                    {metric.latest === null
                      ? "No samples"
                      : `${Number(metric.latest.toFixed(2))} ${metric.unit === "Milliseconds" ? "ms" : ""}`}
                  </Cell>
                  <Cell>{metric.total === undefined ? "—" : metric.total}</Cell>
                </Row>
              ))}
            </Box>
          </ScrollView>
          <Heading>Unexpected AWS spending</Heading>
          {dashboard.costAnomalies.length ? (
            dashboard.costAnomalies.map((item) => (
              <Box key={item.id}>
                <Copy>
                  {item.service ?? "AWS"} · {item.start} · estimated impact{" "}
                  {item.impact.toFixed(2)} {item.currency}
                </Copy>
              </Box>
            ))
          ) : (
            <Small>
              No cost anomalies were returned. Check source warnings above;
              missing billing access does not prove spending is normal.
            </Small>
          )}
          <Heading>Recent API and database incidents</Heading>
          <Small>Last hour · up to 50 records.</Small>
          {dashboard.incidents.length ? (
            <ScrollView horizontal>
              <Box
                role="table"
                aria-label="AWS incidents"
                style={{ minWidth: 800, gap: 0 }}
              >
                {dashboard.incidents.map((row) => (
                  <Row
                    key={row.id}
                    role="row"
                    style={{
                      gap: 0,
                      borderBottomWidth: 1,
                      borderColor: "#ddd",
                    }}
                  >
                    <Cell width={210}>{time(row.createdAt)}</Cell>
                    <Cell width={200}>{row.category.replaceAll("_", " ")}</Cell>
                    <Cell width={370}>{row.summary}</Cell>
                  </Row>
                ))}
              </Box>
            </ScrollView>
          ) : (
            <Small>
              No recent incidents were returned by available log sources.
            </Small>
          )}
        </>
      )}
      <Box
        style={{
          borderWidth: 1,
          borderColor: "#ddd",
          borderRadius: 10,
          padding: 20,
        }}
      >
        <Heading>Anomaly email alerts</Heading>
        <Copy>Recipient: {ALERT_EMAIL}</Copy>
        {policy && (
          <Small>Email alerts: {policy.enabled ? "Enabled" : "Disabled"}</Small>
        )}
        <Small>
          Account, payment and AWS anomalies use this recipient. Repeated alerts
          are limited by the cooldown. Emergency CloudWatch alarms keep their
          infrastructure thresholds.
        </Small>
        {policy && (
          <>
            <Row style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
              {(
                [
                  ["failedSignIns", "Failed sign-ins threshold"],
                  [
                    "activityWindowMinutes",
                    "Account activity window (minutes)",
                  ],
                  ["bulkActions", "Bulk assignments / exports threshold"],
                  [
                    "pendingPaymentMinutes",
                    "Pending payment threshold (minutes)",
                  ],
                  ["paymentGraceMinutes", "Order matching grace (minutes)"],
                  ["apiErrors", "API errors in five minutes"],
                  ["responseTimeMs", "API p95 response threshold (ms)"],
                  ["budgetPercent", "Budget warning (%)"],
                  ["cooldownMinutes", "Email cooldown (minutes)"],
                ] as const
              ).map(([key, label]) => (
                <Box key={key} style={{ width: 260 }}>
                  <Field
                    label={label}
                    value={settings[key] ?? ""}
                    onChange={(value) =>
                      setSettings((old) => ({
                        ...old,
                        [key]: value.replace(/[^0-9]/g, ""),
                      }))
                    }
                    keyboardType="number-pad"
                    maxLength={6}
                  />
                </Box>
              ))}
            </Row>
            <Btn
              onPress={() =>
                void run(async () => {
                  const value = {
                    ...DEFAULT_MONITORING_POLICY,
                    ...policy,
                    ...Object.fromEntries(
                      Object.entries(settings)
                        .filter(
                          ([key]) =>
                            !["enabled", "alertOnSensitiveChanges"].includes(
                              key,
                            ),
                        )
                        .map(([key, value]) => [key, Number(value)]),
                    ),
                  };
                  const result = await api("/admin/monitoring/settings", value);
                  setPolicy(result.value);
                }, "Alert thresholds updated.")
              }
            >
              Save alert thresholds
            </Btn>
          </>
        )}
      </Box>
      <Dialog
        visible={confirm}
        title="Update the real AWS budget?"
        onClose={() => setConfirm(false)}
      >
        <Copy>
          Account {dashboard?.account}: change {budget?.name} from{" "}
          {budget?.amount} to {amount} {budget?.currency} per month? Existing
          budget filters and notifications will be preserved. This does not cap
          AWS charges.
        </Copy>
        <Row>
          <Btn outline onPress={() => setConfirm(false)}>
            Cancel
          </Btn>
          <Btn
            onPress={() =>
              void run(async () => {
                await api("/admin/aws/budget", {
                  name: budget!.name,
                  amount,
                  currency: budget!.currency,
                  expectedAmount: budget!.amount,
                  confirm: true,
                });
                setConfirm(false);
                await load();
              }, "AWS budget updated.")
            }
          >
            Confirm budget update
          </Btn>
        </Row>
      </Dialog>
    </Box>
  );
}
