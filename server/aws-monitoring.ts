import {
  CloudWatchClient,
  GetMetricDataCommand,
} from "@aws-sdk/client-cloudwatch";
import {
  BudgetsClient,
  DescribeBudgetCommand,
  UpdateBudgetCommand,
  type Budget,
} from "@aws-sdk/client-budgets";
import {
  CostExplorerClient,
  GetAnomaliesCommand,
} from "@aws-sdk/client-cost-explorer";
import {
  CloudWatchLogsClient,
  FilterLogEventsCommand,
} from "@aws-sdk/client-cloudwatch-logs";
import { AppError, assert, type Domain } from "./domain";
import type { User } from "../src/types";
import { actorFor } from "./monitoring";
import type { AwsDashboard, AwsMetric, BudgetView } from "../src/monitoring";
import { STSClient, GetCallerIdentityCommand } from "@aws-sdk/client-sts";

export interface AwsMonitoringConfig {
  account: string;
  region: string;
  stack: string;
  apiId: string;
  table: string;
  budgetName: string;
}
interface Sender {
  send(command: any): Promise<any>;
}
export class AwsMonitoring {
  private clients: {
    metrics: Sender;
    budgets: Sender;
    costs: Sender;
    logs: Sender;
    identity: Sender;
  };
  constructor(
    public config: AwsMonitoringConfig | null = awsMonitoringConfig(),
    clients?: {
      metrics: Sender;
      budgets: Sender;
      costs: Sender;
      logs: Sender;
      identity: Sender;
    },
  ) {
    this.clients = clients ?? {
      metrics: new CloudWatchClient({
        region: config?.region,
        maxAttempts: 2,
        requestHandler: { connectionTimeout: 2000, requestTimeout: 8000 },
      }),
      budgets: new BudgetsClient({
        region: "us-east-1",
        maxAttempts: 2,
        requestHandler: { connectionTimeout: 2000, requestTimeout: 8000 },
      }),
      costs: new CostExplorerClient({
        region: "us-east-1",
        maxAttempts: 2,
        requestHandler: { connectionTimeout: 2000, requestTimeout: 8000 },
      }),
      logs: new CloudWatchLogsClient({
        region: config?.region,
        maxAttempts: 2,
        requestHandler: { connectionTimeout: 2000, requestTimeout: 8000 },
      }),
      identity: new STSClient({
        region: config?.region,
        maxAttempts: 2,
        requestHandler: { connectionTimeout: 2000, requestTimeout: 8000 },
      }),
    };
  }
  private configured() {
    assert(
      this.config,
      "AWS monitoring is not configured on this server.",
      503,
    );
    return this.config;
  }
  private identityAt = Number.NEGATIVE_INFINITY;
  private async verifyAccount() {
    const c = this.configured();
    if (Date.now() - this.identityAt < 300000) return;
    const identity = await this.clients.identity.send(
      new GetCallerIdentityCommand({}),
    );
    assert(
      identity.Account === c.account,
      "AWS credentials do not match the configured monitoring account.",
      503,
    );
    this.identityAt = Date.now();
  }
  private async readBudget(): Promise<Budget> {
    const c = this.configured();
    await this.verifyAccount();
    const result = await this.clients.budgets.send(
      new DescribeBudgetCommand({
        AccountId: c.account,
        BudgetName: c.budgetName,
      }),
    );
    assert(result.Budget, "The configured AWS budget is unavailable.", 503);
    return result.Budget;
  }
  private budgetView(budget: Budget): BudgetView {
    return {
      name: budget.BudgetName!,
      amount: budget.BudgetLimit?.Amount ?? "",
      currency: budget.BudgetLimit?.Unit ?? "",
      actual: budget.CalculatedSpend?.ActualSpend?.Amount ?? null,
      forecast: budget.CalculatedSpend?.ForecastedSpend?.Amount ?? null,
      period: budget.TimeUnit ?? "",
      editable:
        budget.BudgetType === "COST" &&
        budget.TimeUnit === "MONTHLY" &&
        !!budget.BudgetLimit &&
        !budget.AutoAdjustData &&
        !budget.PlannedBudgetLimits,
      updatedAt: budget.LastUpdatedTime?.toISOString(),
    };
  }
  async updateBudget(domain: Domain, user: User, body: any) {
    domain.require(user, ["admin"]);
    const c = this.configured();
    assert(body?.confirm === true, "Confirm the AWS budget change.");
    assert(
      typeof body.amount === "string" &&
        /^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(body.amount) &&
        Number(body.amount) >= 0.01 &&
        Number(body.amount) <= 100000,
      "Enter a budget between 0.01 and 100,000.",
    );
    const current = await this.readBudget(),
      view = this.budgetView(current);
    assert(
      view.editable,
      "Only a fixed monthly cost budget can be edited here.",
      409,
    );
    assert(
      body.name === c.budgetName &&
        body.currency === view.currency &&
        body.expectedAmount === view.amount,
      "The AWS budget changed. Refresh it before saving.",
      409,
    );
    // Retain all existing filters, periods and cost options. The limit is the only edit.
    const { CalculatedSpend, LastUpdatedTime, HealthStatus, ...preserved } =
      current;
    await domain.monitoring.activity(
      "budget_change_requested",
      `AWS budget limit change requested for ${c.budgetName}.`,
      { actor: actorFor(user), target: c.budgetName },
    );
    await this.clients.budgets.send(
      new UpdateBudgetCommand({
        AccountId: c.account,
        NewBudget: {
          ...preserved,
          BudgetLimit: { Amount: body.amount, Unit: view.currency },
        },
      }),
    );
    await domain.monitoring.activity(
      "budget_change",
      `AWS budget ${c.budgetName}: ${view.amount} to ${body.amount} ${view.currency} per month.`,
      { actor: actorFor(user), target: c.budgetName },
    );
    await domain.db.delete("monitoring", "aws-billing");
    await domain.db.delete("monitoring", "aws-snapshot");
    return this.budgetView(await this.readBudget());
  }
  async dashboard(domain: Domain, withLogs = true): Promise<AwsDashboard> {
    const now = Date.now();
    const c = this.config;
    if (!c)
      return {
        configured: false,
        fetchedAt: now,
        metrics: [],
        budget: null,
        costAnomalies: [],
        incidents: [],
        warnings: [
          "AWS monitoring is not configured. No AWS values have been substituted with zeros.",
        ],
      };
    await this.verifyAccount();
    const scope = `${c.account}:${c.stack}:${c.apiId}:${c.budgetName}`;
    const previous = await domain.db.get<{
      value: AwsDashboard;
      scope?: string;
      logsFetched?: boolean;
    }>("monitoring", "aws-snapshot");
    if (
      previous &&
      previous.scope === scope &&
      now - previous.value.fetchedAt < 60000 &&
      (!withLogs || previous.logsFetched)
    )
      return previous.value;
    const warnings: string[] = [];
    const metrics: AwsMetric[] = [];
    const specs: {
      id: string;
      label: string;
      namespace: string;
      name: string;
      stat: string;
      unit: string;
      dimensions: { Name: string; Value: string }[];
    }[] = [];
    const add = (
      id: string,
      label: string,
      namespace: string,
      name: string,
      stat: string,
      unit: string,
      dimensions: { Name: string; Value: string }[],
    ) => specs.push({ id, label, namespace, name, stat, unit, dimensions });
    const apiDim = [{ Name: "ApiId", Value: c.apiId }];
    add(
      "api_errors",
      "API errors (5xx)",
      "AWS/ApiGateway",
      "5xx",
      "Sum",
      "Count",
      apiDim,
    );
    add(
      "api_latency",
      "API response time (average)",
      "AWS/ApiGateway",
      "Latency",
      "Average",
      "Milliseconds",
      apiDim,
    );
    add(
      "api_p95",
      "API response time (p95)",
      "AWS/ApiGateway",
      "Latency",
      "p95",
      "Milliseconds",
      apiDim,
    );
    for (const name of ["api", "worker", "monitor"]) {
      const dims = [{ Name: "FunctionName", Value: `${c.stack}-${name}` }];
      add(
        `lambda_${name}_errors`,
        `${name} Lambda errors`,
        "AWS/Lambda",
        "Errors",
        "Sum",
        "Count",
        dims,
      );
      add(
        `lambda_${name}_throttles`,
        `${name} Lambda throttles`,
        "AWS/Lambda",
        "Throttles",
        "Sum",
        "Count",
        dims,
      );
    }
    for (const [index, operation] of [
      "GetItem",
      "Query",
      "TransactWriteItems",
    ].entries())
      add(
        `db_errors_${index}`,
        `Database failures (${operation})`,
        "AWS/DynamoDB",
        "SystemErrors",
        "Sum",
        "Count",
        [
          { Name: "TableName", Value: c.table },
          { Name: "Operation", Value: operation },
        ],
      );
    add(
      "db_application_errors",
      "Application database failures",
      "MyCafe/Monitoring",
      `${c.stack}-database-failures`,
      "Sum",
      "Count",
      [],
    );
    try {
      let token: string | undefined;
      let pages = 0;
      const received = new Map<string, { at: number; value: number }[]>();
      do {
        const result = await this.clients.metrics.send(
          new GetMetricDataCommand({
            StartTime: new Date(now - 86400000),
            EndTime: new Date(now),
            ScanBy: "TimestampDescending",
            NextToken: token,
            MetricDataQueries: specs.map((s) => ({
              Id: s.id,
              ReturnData: true,
              MetricStat: {
                Metric: {
                  Namespace: s.namespace,
                  MetricName: s.name,
                  Dimensions: s.dimensions,
                },
                Period: 300,
                Stat: s.stat,
              },
            })),
          }),
        );
        for (const item of result.MetricDataResults ?? []) {
          if (item.StatusCode !== "Complete")
            warnings.push(`Partial CloudWatch data: ${item.Id}.`);
          received.set(item.Id, [
            ...(received.get(item.Id) ?? []),
            ...(item.Values ?? []).map((value: number, i: number) => ({
              at: new Date(item.Timestamps[i]).getTime(),
              value,
            })),
          ]);
        }
        token = result.NextToken;
        pages++;
      } while (token && pages < 5);
      if (token)
        warnings.push(
          "CloudWatch returned additional pages; displayed metrics are partial.",
        );
      for (const s of specs) {
        const values = (received.get(s.id) ?? []).sort((a, b) => b.at - a.at);
        metrics.push({
          id: s.id,
          label: s.label,
          unit: s.unit,
          values,
          latest: values[0]?.value ?? null,
          ...(s.stat === "Sum" && values.length
            ? { total: values.reduce((sum, x) => sum + x.value, 0) }
            : {}),
        });
      }
    } catch {
      warnings.push(
        "CloudWatch metrics are unavailable. Check the monitoring role permissions.",
      );
    }
    let billing = await domain.db.get<{
      at: number;
      scope?: string;
      budget: BudgetView | null;
      anomalies: AwsDashboard["costAnomalies"];
      warnings: string[];
    }>("monitoring", "aws-billing");
    if (!billing || billing.scope !== scope || now - billing.at > 3600000) {
      let budget: BudgetView | null = null;
      const anomalies: AwsDashboard["costAnomalies"] = [],
        billingWarnings: string[] = [];
      await Promise.all([
        this.readBudget()
          .then((value) => {
            budget = this.budgetView(value);
          })
          .catch(() => {
            billingWarnings.push(
              "AWS budget data is unavailable. No spending limit has been assumed.",
            );
          }),
        (async () => {
          try {
            let next: string | undefined;
            let pages = 0;
            do {
              const result = await this.clients.costs.send(
                new GetAnomaliesCommand({
                  DateInterval: {
                    StartDate: new Date(now - 30 * 86400000)
                      .toISOString()
                      .slice(0, 10),
                    EndDate: new Date(now).toISOString().slice(0, 10),
                  },
                  NextPageToken: next,
                  MaxResults: 100,
                }),
              );
              for (const item of result.Anomalies ?? [])
                anomalies.push({
                  id: item.AnomalyId,
                  start: item.AnomalyStartDate,
                  end: item.AnomalyEndDate,
                  impact: item.Impact?.TotalImpact ?? 0,
                  currency: "USD",
                  service: item.RootCauses?.[0]?.Service,
                });
              next = result.NextPageToken;
              pages++;
            } while (next && pages < 5);
            if (next)
              billingWarnings.push(
                "Additional cost anomalies are available in AWS.",
              );
          } catch {
            billingWarnings.push(
              "AWS Cost Anomaly Detection is unavailable or not enabled for this account.",
            );
          }
        })(),
      ]);
      billing = {
        at: now,
        scope,
        budget,
        anomalies,
        warnings: billingWarnings,
      };
      await domain.db.put("monitoring", { id: "aws-billing", ...billing });
    }
    warnings.push(
      ...billing.warnings,
      "Billing and cost-anomaly data is delayed by AWS and is not a real-time spending cap.",
    );
    const incidents: AwsDashboard["incidents"] = [];
    if (withLogs)
      for (const fn of ["api", "worker", "monitor"]) {
        try {
          let next: string | undefined;
          let pages = 0;
          do {
            const result = await this.clients.logs.send(
              new FilterLogEventsCommand({
                logGroupName: `/aws/lambda/${c.stack}-${fn}`,
                startTime: now - 3600000,
                filterPattern:
                  '{ ($.kind = "api_error") || ($.kind = "database_failure") }',
                limit: 100,
                nextToken: next,
              }),
            );
            for (const event of result.events ?? [])
              try {
                const parsed = JSON.parse(event.message);
                incidents.push({
                  id: `${fn}:${event.eventId}`,
                  createdAt: event.timestamp,
                  category: parsed.kind,
                  summary:
                    parsed.kind === "database_failure"
                      ? "A database operation failed."
                      : `API request failed (${Number(parsed.status) || 500}).`,
                });
              } catch {}
            const previous = next;
            next = result.nextToken;
            pages++;
            if (next === previous) break;
          } while (next && pages < 5);
          if (next && pages === 5)
            warnings.push(`Recent ${fn} incident logs are partial.`);
        } catch {
          warnings.push(`Recent ${fn} incident logs are unavailable.`);
        }
      }
    const value: AwsDashboard = {
      configured: true,
      account: c.account,
      region: c.region,
      fetchedAt: now,
      metrics,
      budget: billing.budget,
      costAnomalies: billing.anomalies,
      incidents: incidents
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 50),
      warnings,
    };
    await domain.db.put("monitoring", {
      id: "aws-snapshot",
      value,
      scope,
      logsFetched: withLogs,
    });
    await this.alerts(domain, value);
    return value;
  }
  private async alerts(domain: Domain, snapshot: AwsDashboard) {
    const policy = await domain.monitoring.policy();
    const window = Date.now() - 15 * 60000;
    for (const metric of snapshot.metrics) {
      // CloudWatch five-minute buckets can arrive a few minutes late.
      const newest = metric.values.find(
        (x) => x.at >= window && x.at <= Date.now(),
      );
      const recent = newest ? [newest] : [];
      if (!recent.length) continue;
      const total = recent.reduce((sum, x) => sum + x.value, 0),
        maximum = Math.max(...recent.map((x) => x.value));
      if (
        (metric.id === "api_errors" && total >= policy.apiErrors) ||
        (metric.id === "api_p95" && maximum >= policy.responseTimeMs) ||
        ((metric.id.includes("throttles") ||
          metric.id.startsWith("db_errors") ||
          metric.id === "db_application_errors") &&
          total > 0)
      )
        await domain.monitoring.anomaly(
          `aws:${metric.id}`,
          "AWS service anomaly",
          `${metric.label} crossed its monitoring threshold. Review the AWS tab.`,
          "aws",
        );
    }
    const b = snapshot.budget;
    if (
      b &&
      Number(b.amount) > 0 &&
      ((b.actual !== null &&
        Number(b.actual) >= (Number(b.amount) * policy.budgetPercent) / 100) ||
        (b.forecast !== null && Number(b.forecast) > Number(b.amount)))
    )
      await domain.monitoring.anomaly(
        "aws:budget",
        "AWS spending warning",
        `The current or forecast AWS spending crossed the threshold for ${b.name}. Budget: ${b.amount} ${b.currency}.`,
        "aws",
      );
    for (const anomaly of snapshot.costAnomalies)
      if (anomaly.impact > 0)
        await domain.monitoring.anomaly(
          `aws:cost:${anomaly.id}`,
          "Unexpected AWS spending",
          `AWS detected a cost anomaly from ${anomaly.start}, estimated impact ${anomaly.impact.toFixed(2)} USD.`,
          "aws",
        );
  }
}
export function awsMonitoringConfig(
  env: Record<string, string | undefined> = process.env,
): AwsMonitoringConfig | null {
  const {
    MONITORING_ACCOUNT: account,
    MONITORING_STACK: stack,
    MONITORING_API_ID: apiId,
    MONITORING_TABLE,
    DYNAMODB_TABLE,
  } = env;
  const table = MONITORING_TABLE ?? DYNAMODB_TABLE;
  if (!account || !/^\d{12}$/.test(account) || !stack || !apiId || !table)
    return null;
  return {
    account,
    stack,
    apiId,
    table,
    region: env.AWS_REGION ?? "ap-southeast-2",
    budgetName: env.MONITORING_BUDGET_NAME ?? "My Monthly Cost Budget",
  };
}
