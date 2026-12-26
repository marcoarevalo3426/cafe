# Admin guide

[Documentation index](README.md) · [Functionality overview](FUNCTIONALITY.md)

Use the [separate Admin portal](https://production.d38naj8x9pabp.amplifyapp.com).
Its first screen is the sign-in modal. Customer and Owner accounts cannot gain
Admin privileges merely by opening this URL. Main-app sign-in is not an Admin
entry point. Both portals share the same backend and business records.

## Navigation

Management sections are individual main-menu links before Vouchers:

| Section         | Purpose                                                                                |
| --------------- | -------------------------------------------------------------------------------------- |
| Cafes           | Cafe table, settings, ownership-related administration and configuration copies        |
| Accounts        | Search, create/edit accounts, roles, tiers, cafe allocation, disable, reset and delete |
| Import cafes    | CSV/JSON import                                                                        |
| Subscriptions   | View manually managed plan status and configured monthly prices                        |
| Tier management | Edit Basic, Premium and VIP definitions                                                |
| App logo        | Upload/save the platform default logo                                                  |
| Feedback        | All-cafe feedback inbox and CSV export                                                 |
| Announcements   | Queue push announcements for opted-in users                                            |
| App builds      | Export previously generated branded app configurations                                 |
| Error logs      | Category-filtered logs, CSV export and Delete all                                      |
| Reports         | Payments and Customer/Owner Account activity reports                                   |
| AWS             | Metrics, service health, anomaly settings and the configured budget                    |

Vouchers, Generate vouchers, Payment method, Profile and Settings are also
available as applicable. There is no old Manage dropdown to navigate these sections.

## Cafes

The table shows cafe name/address, subscription status, Edit and an X delete action.
Choose **Edit** to open the cafe details modal. It supports profile fields, tier,
configuration duplication, online-payment activation and payment integration.

- Changes to a cafe affect its Owner/customer experience on the shared platform.
- **Duplicate app config** creates a branded-build configuration record. It is
  not a deployment of another app and does not duplicate the live database.
- **Modify payment integration** opens the Square settings page. Verify credentials
  before enabling online payments; the selected location must match the cafe currency.
- Deletion requires confirmation and may be blocked by unresolved checkouts. Treat
  it as a business-data operation, not a way to hide a row temporarily.

## Settings: Testing and Production payments

In **Settings → Square payment settings**, select a cafe. Each cafe has separate
Square Sandbox and Production credentials. No cafe is selected automatically.

- **Configure Square Sandbox** and **Configure Square Production** open separate
  forms for the Application ID, Location ID and access token. Save verifies the
  location with Square and checks the cafe's currency and card capability.
- Saved tokens remain encrypted on the server and are never returned to the
  browser. Leave the token blank to keep the token for that same cafe/environment.
- Toggle between **Testing** and **Production**, then choose **Save payment
  environment**. Testing uses Sandbox; Production accepts real payments. The
  selected configuration must already be verified. Other cafes are unaffected.
- Saving an inactive configuration does not activate it. Editing the active
  configuration applies after verification. The other environment is preserved.
- Cafe online-payment activation remains a separate control. Selecting an
  environment does not enable online payments for a disabled cafe.
- Resolve pending Square checkouts and complete provider synchronization before
  changing the active configuration. Saved cards remain tied to their original
  cafe/environment. Open forms from another configuration must be reopened.

Existing single-environment integrations remain available and are preserved when
the second environment is saved.

## Accounts

The account table displays **Email address**, **Type**, **Cafe name** and **Tier**.
There is no separate Account name, Mobile, Edit or Delete column. Click an email
address to open **Account details**. Search includes account and cafe information.

In the modal, Admin can edit name, email, mobile, eligible role, assigned tier,
account-disabled status and Customer online-payment restrictions. Email changes
are applied to the existing identity and relevant associations; they do not create
a second account. Server protections remain in force for designated Admin accounts.

For an Owner, **Cafe store** allocates the selected cafe by transferring ownership
to that account. It is not shared access. Menus, orders, vouchers and payment setup
remain with the cafe. The prior Owner loses access to that cafe and can be linked
to another cafe they own; no unnecessary empty cafe is created for an account
promoted to manage an existing cafe.

Protected staff accounts have additional restrictions. One designated flexible
account can be changed between Customer and Owner by Admin while retaining its
Admin entitlement. These are Admin edits; there is no public Switch account flow.
The server's [account policy](../src/allowed-accounts.ts) is authoritative.

**Disable Card / Apple Pay / Google Pay** applies to Customer accounts. It does
not deactivate the cafe integration or cancel already-existing payments.

Use **Reset password** to send the account a generated seven-character temporary
password with a number and a special character. The reset is confirmed explicitly;
the relevant sign-in link uses the account's correct portal. Passwords cannot be
read back from the stored hash.

The **Delete account** action is inside the saved account's details modal and has
a separate confirmation. Protected Admin accounts cannot be deleted. Pending
checkouts or reserved credit can block deletion. Account/cafe-related records may
be removed or detached by this operation; exporting a report is not a backup.

## Import cafes

Upload or paste CSV/JSON. Up to 500 cafes are accepted in a batch.

| Field        | Required | Meaning                                                  |
| ------------ | -------- | -------------------------------------------------------- |
| `name`       | Yes      | Cafe display name                                        |
| `ownerEmail` | Yes      | Owner identity and import matching key                   |
| `ownerName`  | No       | Owner name for a new account                             |
| `address`    | No       | Cafe address used for discovery/maps/timezone resolution |

```csv
name,ownerEmail,ownerName,address
Harbour Example Cafe,owner@example.com,Alex Example,"123 Example Street, Melbourne VIC"
```

```json
[
  {
    "name": "Harbour Example Cafe",
    "ownerEmail": "owner@example.com",
    "ownerName": "Alex Example",
    "address": "123 Example Street, Melbourne VIC"
  }
]
```

An existing cafe is matched through its Owner email and updated. An email belonging
to an incompatible role is rejected rather than overwritten. Rows with a repeated
Owner email update that Owner's cafe rather than create another store; use distinct
Owner emails for distinct cafes in this import format. Imported accounts need an
appropriate password/reset before normal sign-in; import is not the public
business-verification email workflow. The file picker rejects files above its
700 KB import limit.

## Tier management and subscriptions

Select **Basic**, **Premium** or **VIP**, edit the values, then save that tier.

| Default plan | Monthly price (AUD) | Menu entries | Categories | Variations per item group | Menu images | Cafe logo |
| ------------ | ------------------: | -----------: | ---------: | ------------------------: | ----------- | --------- |
| Basic        |                0.00 |           50 |         20 |                        10 | Off         | Off       |
| Premium      |                7.99 |          100 |         25 |                        15 | On          | On        |
| VIP          |              159.99 |          150 |         30 |                        20 | On          | On        |

Prices, numeric limits and both feature flags are editable. Assign a plan through
Accounts or the cafe editor; an Owner's assigned tier controls the cafe. Legacy
Free/Paid values map to Basic/Premium. A Customer can have a tier recorded in
advance, but that does not grant Owner privileges.

Plan enforcement is server-side, including batch menu imports. Downgrading retains
content but hides unavailable image/branding features and prevents growth beyond
the new limits. **Subscriptions** shows status/prices; automatic recurring billing
and collection of the displayed plan fee are not implemented.

## Branding and app builds

**App logo** sets the platform default. The default is used where a cafe does not
have eligible custom branding, including Basic header contexts and Admin pages.
Owner logo display remains subject to the cafe's plan and current page context.

The cafe editor can create a duplicate app configuration. In **App builds**, export
its JSON configuration. A separately signed and deployed native/web app still needs
its own build, identifiers, credentials and release process. Export does not publish
to app stores or create another AWS service automatically.

## Vouchers and purchase management

Admin Vouchers includes code, associated email, value, validity, row selection and
**Assign**. The number/code/value/validity columns use compact widths. Value is
sortable; validity is not sortable.

Choose Assign, enter the destination email and Submit. The existing account is
used when present; otherwise a Customer account is created. Assignment replaces
the current association. Reserved, empty or expired vouchers cannot be reassigned.
Admin deletion and cash-confirmation actions also retain server-side validation.
Generate vouchers for the intended cafe and recipient, then use an eligible payment
method or truthfully confirm cash received.

## Feedback, announcements and error logs

**Feedback** includes customer feedback for all cafes and Owner feedback to Admin.
The inbox uses five-entry pagination and per-message deletion. Owner and Admin
deletion markers are independent. Export CSV by all cafes or a selected cafe list
and inclusive date range. Feedback/error-export date controls use Melbourne time;
they differ from the UTC operations reports below.

**Announcements** queues a push message for users who opted into announcements.
It is not a bulk email sender. Delivery also depends on registered devices and
configured native push credentials.

**Error logs** provides category filtering, date-range CSV export and a confirmed
Delete all action. At most 20 log records are shown in its frontend list. Export
is the date-range reporting path, not merely a copy of the visible 20 rows.

## Reports

The operations reports support cafe/date filters and CSV export. Their inclusive
date filters use **UTC**, with a maximum 12-month range.

### Payments

Select a cafe to generate its line graph; no cafe or payment data is selected by
default. Dates default to the last 7 days, including today. Click the Successful,
Failed, Pending, Cancelled and Refunded buttons to include multiple statuses.
All five start selected. The graph shows the cafe name and a separate daily count
line for each selected status, including days with no payments. Tap a day or use
the arrows to inspect each status count. Counts use current recorded statuses,
including refund records, rather than monetary amounts or status-change history.
The graph includes every matching record, beyond the previous 50-row page limit.
CSV export uses the same cafe/date/status filters. Reset clears the cafe and
restores the 7-day range and all statuses.

Provider synchronization reads Square payments/refunds and configured legacy
Stripe sources. The usual overlap window is 30 days; Admin may request a wider
range up to 12 months. Incomplete sources and retry/progress state are shown.
Unrelated Square POS sales are excluded from app-payment attribution.

Monitoring continues to flag duplicate successful charges, amount/currency
mismatches, stale pending payments, failed refunds and completed payments without
the expected app purchase. Voucher purchases are matched as voucher purchases.
Monitoring does not itself charge a card or issue a refund; the graph does not
delete or alter financial records.

### Account activity

The table defaults to all cafes/dates, paginates at 50 rows, and supports report-log
removal. The table and CSV export include only activity recorded with a Customer or Owner
actor role. Filtering happens before cafe/date filtering and pagination. An Admin
editing a Customer account is still an Admin action and is excluded. System,
unassigned and unverified sign-in actors are also excluded from this report.

Rows retain the actor, recorded role/email, action, target, cafe when relevant and
timestamp. Customer/Owner actions such as email changes, voucher sharing/claiming,
Owner payment settings and report exports remain visible. Admin actions and
unverified failed sign-ins remain in the internal audit stream for anomaly
detection and alerts. Historical activity without evidence is not fabricated.

**Delete all Account activity logs** opens a confirmation modal. Confirming
permanently deletes every Customer/Owner activity log from the database, including
previously hidden entries, for all cafes and dates regardless of the current
filters or page. This cannot be undone. Orders, vouchers, accounts and payment
records are kept, as are internal Admin/system/unverified/unassigned audit records
and existing monitoring alert markers. An Admin audit entry records the deletion
count and time. The report clears its filters and returns to page 1 afterwards.
Deleting an individual row with its X still only hides that entry from the report.

## AWS monitoring and anomaly alerts

**AWS** displays service metrics, API errors/latency, database failures, Lambda
throttling, cost anomalies and the configured AWS budget. Missing permissions or
data are shown as unavailable/partial rather than zero spending or healthy status.

An Admin can update the amount of the configured fixed monthly cost budget after
confirming its old/new values. Other budget attributes and notifications are
preserved. The background monitor cannot modify budgets. Budgets are alerts, not
an automatic spending cap or service shutoff.

Anomaly emails go to one predefined Admin alert recipient, through the server's
email outbox. Default policy values include:

| Rule                                   | Default              |
| -------------------------------------- | -------------------- |
| Failed sign-ins for an attempted email | 5 within 15 minutes  |
| Bulk monitored actions by an actor     | 10 within 15 minutes |
| Pending payment review                 | After 30 minutes     |
| Purchase-matching grace                | 5 minutes            |
| API error threshold                    | 5 in a sample        |
| Response-time threshold                | 3000 ms              |
| Actual-spend budget threshold          | 80%                  |
| Repeated-alert cooldown                | 60 minutes           |

Sensitive setting changes, forecast overruns, positive-impact AWS cost anomalies,
observed throttling and database failures also participate in monitoring. Policy
thresholds are configurable; deployed emergency CloudWatch alarm thresholds remain
in infrastructure configuration. The actual budget and telemetry are read at
runtime. See [Admin monitoring](ADMIN-MONITORING.md) for exact coverage and safeguards.

Source: [Admin screens](../src/Admin.tsx), [operations reports](../src/AdminMonitoring.tsx),
[feedback/error exports](../src/AdminReports.tsx), [monitoring policy](../src/monitoring.ts),
[API permissions](../server/app.ts).
