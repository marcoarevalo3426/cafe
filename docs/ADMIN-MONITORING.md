# Admin reports and AWS monitoring

Deployment requires the updated Lambda package, admin frontend and CloudFormation
template. No live budget is changed by installing
or building the code. The existing named AWS budget is not recreated.

## Reports

Management → Reports has a Payments line graph and an Account activity table.
Both support cafe/date filters and CSV export. Date ranges are inclusive and use
UTC, with a maximum of 12 months.

Payments requires an explicit cafe selection before it requests or generates a
graph. The default range is the last 7 UTC calendar days, including today. All
five status buttons (Successful, Failed, Pending, Cancelled and Refunded) start
selected and can be toggled independently. Clearing every status prompts for at
least one selection. Reset restores the 7-day range and clears the cafe selection.
The graph is labelled with the cafe name, with one daily count series per selected
status and zero-filled days. It aggregates all matching records, regardless of the
old report page size. Tap a day or use the arrows to inspect its counts. Counts
reflect current recorded statuses, including refund records, rather than monetary
totals or historical status transitions. CSV exports use the same cafe, dates and
multiple-status selection. Provider synchronization remains available.

Account activity defaults to all cafes and all dates and paginates at 50 rows.
Per-row removal hides report entries using deletion markers; the underlying
observations are retained. This cannot refund a charge, erase an order/voucher,
or disable anomaly detection. The deletion itself has an actor and timestamp in
activity history.

Account activity is scoped to Customer and Owner actors using the role recorded
on each event. This applies before pagination and to CSV exports and selectable
report-log removals. Admin, system, unassigned and unverified actors are excluded;
an Admin action targeting a Customer account is still excluded. These excluded
events remain in the internal audit collection for monitoring.

"Delete all Account activity logs" opens a confirmation modal. After confirmation,
the Admin-only action permanently deletes all Customer/Owner activity records
from the database, including previously hidden entries, across every cafe and
date. It ignores the current filters and page. Corresponding report-deletion
markers are also removed, and the report resets to page 1 with cleared filters.
Orders, vouchers, accounts, payment records, monitoring settings and existing alert
markers are preserved. Admin/system/unverified/unassigned audit records are
preserved, and an Admin audit entry records the deletion count and time. Deleted
Customer/Owner history cannot be recovered or used in subsequent history checks;
new activity continues to be recorded and monitored.

Payment status separates successful, failed, pending, cancelled and refunded
observations. A cancelled checkout is not labelled a failed charge. Historical
checkout records are included immediately; provider reconciliation imports actual
Square payments/refunds and Stripe charges/refunds. Reports show current observed
transaction status rather than counting each polling update as a new charge.
Provider reference, checkout/order, amount and currency are retained; card details,
access tokens and request payloads are not stored in report records.

Sync defaults to a rolling 30-day provider window; an Admin can request a range up
to 12 months. Cursors, overlap windows, retries and progress are persisted. Provider
pages are imported atomically. Older Square payments can be retrieved to match a
recent refund. Stripe session references link older charges to existing app
checkouts; new payment intents carry app/checkout/cafe metadata. Unattributed
Stripe payments are explicitly marked for ownership review. Unrelated Square POS
sales are excluded. Failed sources remain visibly incomplete and can be retried.

Monitoring flags distinct successful provider charges for one checkout, completed
payments missing the expected order/purchase, amount/currency mismatches, stale
pending payments and failed refunds. Voucher purchases do not require a coffee/
food order, and pending cash purchases are excluded from the stale-card rule.
Flags require human review; monitoring never creates charges or refunds.

Activity records include actor ID, email and role at the time of the action,
action, target, cafe where applicable and timestamp. Failed sign-in emails are
labelled unverified attempts, not authenticated actors. Instrumented activity
covers failed sign-ins, email changes, voucher assignment/sharing/claiming,
payment integration/activation/currency edits, report/configuration exports,
report-log removal, monitoring-setting edits and AWS budget changes. Older activity
without actor/timestamp evidence is not fabricated or backfilled.

## Alerts

All anomaly emails go only to **marco.arevalo3426@gmail.com**. They use the existing
SMTP outbox and retry handling. Local demo mode simulates delivery. No real test
email is required. Defaults in the AWS tab are configurable:

- Five failed sign-ins for one attempted email in 15 minutes.
- Ten voucher assignments/report exports/log removals by one actor in 15 minutes.
- Sensitive email, payment-setting, budget and monitoring-setting changes.
- Payments pending over 30 minutes; a five-minute order-matching grace period.
- Five API 5xx responses per five-minute sample, p95 latency of 3000 ms, any
  observed Lambda throttling or database failure.
- Actual spending at 80% of the budget, forecast above the budget, or an AWS cost
  anomaly with positive estimated impact.

Emails are deduplicated with a configurable 60-minute cooldown. Activity and
payment observations remain available even when an email is suppressed. Alert
state and queued jobs commit together. The recipient is fixed server-side and
cannot be changed through a report request.

## AWS tab and budget editing

The AWS tab uses AWS SDK v3 with runtime credentials, verifies the AWS account
with STS, and reads CloudWatch/API Gateway/Lambda/DynamoDB metrics, recent structured
failure logs, the configured AWS budget and Cost Anomaly Detection. It shows
missing/partial sources explicitly. Missing measurements are never presented as
zero spending or a healthy service. API statistics cover 24 hours; recent failure
records cover one hour and show at most 50 rows. Billing is cached for an hour
and inherits AWS's own update delay. Budget limits are alerts, not spending caps.

Only an authenticated Admin can view or change budget settings. The UI requires
an explicit confirmation naming the account, budget, currency and old/new limit.
The server re-reads the budget, rejects stale expected values, and edits only the
amount of a fixed monthly COST budget. Existing cost filters, cost types, dates,
notifications and subscribers are preserved. Usage, planned and automatically
adjusted budgets are read-only here. The background monitor has no budget write
permission, and request bodies cannot select another AWS account or budget.

The currently configured production budget discovered during development is
`My Monthly Cost Budget`, USD 30/month. This value is read from AWS at runtime;
it is not substituted when the AWS service is unavailable.

## Infrastructure and local configuration

`infra/aws-test.json` adds a small monitor Lambda, a five-minute schedule, six
CloudWatch emergency alarms and structured database-failure metric filters. It
uses the same active DynamoDB table and existing secure SMTP parameter. CloudWatch
and Lambda add usage charges when deployed; logs retain seven days. The main
website does not contain Admin report/monitoring screens or AWS credentials.

The emergency EventBridge route matches this account, region and alarm prefix.
It loads SMTP configuration and sends the selected Admin an email before any
database initialisation, so a database outage cannot block that alert path.
CloudWatch missing samples do not trigger emergency alarms. These emergency
thresholds live in the template; changing application polling thresholds does
not silently modify deployed CloudWatch alarms.

Backend configuration:

- `MONITORING_ACCOUNT`, `MONITORING_STACK`, `MONITORING_API_ID`.
- `MONITORING_TABLE` (defaults to the Lambda's `DYNAMODB_TABLE`).
- `MONITORING_BUDGET_NAME` (existing budget, defaults to `My Monthly Cost Budget`).
- `AWS_REGION` (Sydney for this deployment).
- `MONITORING_TELEMETRY=1` for secret-free structured request/failure logs.
- `MONITORING_ENABLED=1` to enable the five-minute loop on a local Node server.

The local server can use `AWS_PROFILE=anchortag`; credentials stay outside source
and browser bundles. A local MySQL database remains separate from AWS monitoring
reads. Unconfigured local AWS monitoring shows an explicit unavailable state.

Runtime IAM permits reading metrics/cost anomalies, the named budget and the
application's log groups. Only the API execution role has `budgets:ModifyBudget`,
scoped to `MonitoringBudgetName`. No budget actions, purchases or service shutdown
permissions are added. Account-restore templates pause the monitor and both its
schedule and alarm rule, so restoring a bundle cannot start sending alerts or
writing monitoring state before data verification finishes.
