# Technical and operations guide

[Documentation index](README.md) · [Functionality](FUNCTIONALITY.md)

## Application surfaces and stack

| Layer                       | Implementation                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Shared app                  | React Native, React, TypeScript and Emotion Native components                                              |
| Web rendering/build         | React Native Web and Webpack                                                                               |
| Native runtime/build        | Expo, EAS profiles and platform projects/configuration                                                     |
| API                         | Express with server-side domain validation                                                                 |
| Conventional/local database | MySQL 8.4 through `mysql2`                                                                                 |
| AWS database                | DynamoDB on-demand adapter using the same domain/storage interface                                         |
| Online payments             | Per-cafe Square credentials; compatibility paths for existing Stripe/hosted checkouts                      |
| Images/PDF/QR               | Sharp, HEIC decoding, pdf-lib and QR generation                                                            |
| Email/push                  | SMTP email outbox and Expo push jobs/receipts                                                              |
| AWS hosting                 | Separate main/Admin Amplify sites, API Gateway HTTP API and Lambda                                         |
| Monitoring                  | CloudWatch, scheduled monitoring, AWS budget/cost-anomaly reads and application audit/payment observations |

```mermaid
flowchart TD
    Main[Customer and Owner frontend] --> Proxy[Amplify same-origin API proxy]
    Admin[Separate Admin frontend] --> Proxy
    Native[iOS and Android shared app] --> API
    Proxy --> API[API Gateway and Express Lambda]
    API --> Domain[Domain rules and authorization]
    Domain --> DB[(Shared DynamoDB or local MySQL)]
    API --> Square[Square payments and orders]
    Square --> Hooks[Signed POST /hooks]
    Hooks --> DB
    DB --> Worker[Outbox and reconciliation worker]
    Worker --> Square
    Worker --> Email[SMTP receipts and account email]
    Worker --> Push[Expo push service]
    SSM[Server-only SSM SecureString] --> API
    SSM --> Worker
    Monitor[Scheduled monitoring Lambda] --> Metrics[CloudWatch, budget and cost anomalies]
    Monitor --> DB
```

The production main hostname is `mylocalcafe.online`; Admin uses its separate
Amplify hostname. Both share the existing API, authentication data, secure
configuration and active `anchortag-cafe-production-data` table. The main Amplify
branch is still named `test`, but its custom-domain deployment is the current
production app. The Admin branch is `production`.

## Repository map

| Path                                                       | Responsibility                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `src/App.tsx`, `src/Customer.tsx`                          | Main shell, cart, ordering and Owner order UI                       |
| `src/AdminApp.tsx`, `src/Admin.tsx`                        | Separate Admin shell and management                                 |
| `src/MenuBuilder.tsx`, `src/MenuVariations.tsx`            | Menu authoring and customer choices                                 |
| `src/Vouchers.tsx`                                         | Wallets, generation, purchase, assignment/sharing and review        |
| `src/Account.tsx`, `src/Auth.tsx`                          | Profile, settings, payment methods, feedback and sign-in            |
| `src/tiers.ts`, `src/coffee-rewards.ts`                    | Shared plan/reward definitions                                      |
| `server/app.ts`                                            | HTTP routes, middleware, audience and session checks                |
| `server/domain.ts`                                         | Accounts, cafes, menu/checkout rules, vouchers, loyalty and reports |
| `server/db.ts`, `server/dynamodb.ts`                       | Transactional storage adapters                                      |
| `server/square.ts`, `server/square-page.ts`                | Encrypted per-cafe credentials and secure payment forms             |
| `server/square-order-outbox.ts`, `server/square-orders.ts` | Durable pickup-order creation, status updates and webhook inbox     |
| `server/integrations.ts`, `server/lambda.ts`               | Jobs, payment reconciliation and AWS runtime dispatch               |
| `server/monitoring.ts`, `server/payment-monitoring.ts`     | Audit observations, anomaly policy and provider matching            |
| `infra/`, `scripts/`, `.github/workflows/`                 | Infrastructure, release/migration tools and CI                      |

## Data model and relationships

MySQL uses JSON records in `cafe_records`, unique email/voucher indexes and an
InnoDB transaction lock. DynamoDB uses ordered collections split into roughly
300 KB binary chunks with conditional revision checks and atomic writes. These
are logical application relationships, not separate SQL tables with foreign keys.

| Collection                          | Identity and relationship                                                                           |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| `users`                             | Customer/Owner/Admin account; `id` is stable; `email` is unique                                     |
| `guests`                            | Pre-registration purchase identity, separate from registered users                                  |
| `stores`                            | Cafe; `ownerId` references an account; `User.storeId` identifies its primary cafe context           |
| `menu`, `templates`                 | Entries/templates belong to a cafe by `storeId`                                                     |
| `orders`                            | Food/drink order; `storeId`, `userId`, line snapshots and seven-digit `orderNumber`                 |
| `checkouts`                         | Authoritative purchase attempt; type `order` or `vouchers`; result links fulfilled purchase data    |
| `vouchers`                          | Unique code, issuing `storeId`, associated email, balance, expiry and optional checkout reservation |
| `coffeeLoyalty`                     | Account/cafe progress, earned purchases, rewards spent and redeemed                                 |
| `savedCards`, `paymentIntegrations` | Account/cafe vault references and encrypted cafe credentials                                        |
| `squareConfigurations`              | Cafe/environment-keyed saved Sandbox and Production connections; tokens remain encrypted            |
| `passwords`, `passwordResets`       | Account-ID-linked hashes and recovery records                                                       |
| `sessions`                          | Expiring account/guest sessions                                                                     |
| `feedback`                          | Sender/cafe association and independent recipient deletion markers                                  |
| `customerActivity`                  | Recorded guest conversions and Order again events                                                   |
| `jobs`, `devices`, `pushReceipts`   | Email/push outbox and native delivery state                                                         |
| `squareOrders`                      | Checkout-keyed immutable order payload, UUID, provider/local IDs, versions and retry state          |
| `squareWebhookEvents`               | Deduplicated minimal signed-event inbox                                                             |
| `settings`, `builds`                | Platform defaults/tier plans and branded build configurations                                       |
| Monitoring collections              | Audit/payment observations, alert deduplication and provider synchronization state                  |

```mermaid
erDiagram
    USERS ||--o{ STORES : owns
    STORES ||--o{ MENU : offers
    STORES ||--o{ VOUCHERS : issues
    STORES ||--o{ ORDERS : receives
    USERS ||--o{ ORDERS : places
    GUESTS ||--o{ ORDERS : places
    GUESTS ||--o{ CHECKOUTS : starts
    USERS ||--o{ CHECKOUTS : starts
    USERS ||--o{ COFFEE_LOYALTY : earns
    STORES ||--o{ COFFEE_LOYALTY : scopes
    USERS ||--o{ SAVED_CARDS : saves
    STORES ||--o{ SAVED_CARDS : scopes
    STORES ||--o| PAYMENT_INTEGRATION : configures
    CHECKOUTS ||--o| SQUARE_ORDER_SYNC : tracks
```

Voucher ownership is associated by email; orders/checkouts retain stable identity
references and purchase snapshots. Guest conversion and Admin email changes update
the relevant associations. The diagram is conceptual: not every relationship is
a physical key or a directly stored reverse pointer.

## Purchase and transaction boundaries

Money uses integer minor units; display formatting uses the cafe currency. Menu
variation prices are loaded on the server, not accepted from client totals.
Checkout idempotency keys prevent repeated local fulfillment, voucher issuance
and balance deductions.

Checkouts move through `pending`, `fulfilled` or `cancelled`. Food/drink orders
use `incoming`, `done` or `cancelled`; a Square `PREPARED` update can additionally
record `readyAt` while the order remains incoming. These are different lifecycles:
an order cancellation is not a payment reversal.

Voucher credit is validated, reserved for unresolved payment where necessary,
and deducted on fulfillment. Earliest-expiring eligible credit is used first.
Provider-confirmed cancellation releases reservations. A browser leaving a payment
page does not establish that an uncertain payment is cancelled.

Square pickup synchronization is currently scoped to the configured connection
for `L107N115R739E`, not every cafe in the database. It excludes voucher purchases
and avoids copying existing hosted-link orders. Creation reuses a persisted UUID
and immutable body; updates use persisted UUID/version pairs. The webhook verifies
the exact public notification URL plus raw bytes, queues a minimal event and
retrieves authoritative provider state. See [Square orders](square-orders.md).

## Main API areas

Routes below are grouped for orientation; `server/app.ts` defines exact request
schemas, middleware and permissions. Never use a UI-hidden control as authorization.

| Area                           | Representative routes                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Public discovery               | `GET /api/bootstrap`, `GET /api/cafes/locations`                                                                                                 |
| Authentication/recovery        | `POST /api/auth/request`, `POST /api/auth/forgot-password`, `POST /api/auth/logout`                                                              |
| Business/customer registration | `POST /api/business/register`, `/api/business/verify`, `/api/guest/start`, `/api/guest/register`                                                 |
| Profile and password           | `POST /api/profile`, `/api/profile/email/request`, `/api/profile/email/verify`, `/api/account/password`                                          |
| Menu and media                 | `POST /api/menu`, `/api/menu/delete`, `/api/menu/image/prepare`, `/api/profile/banner/prepare`                                                   |
| Purchases                      | `POST /api/checkout`, `GET /api/checkout/:id`, `POST /api/checkout/cancel`                                                                       |
| Order actions                  | `POST /api/orders/complete`, `/api/orders/cancel`, `/api/orders/order-again`, `/api/orders/ready/read`                                           |
| Voucher actions                | `POST /api/vouchers/verify`, `/api/vouchers/share`, `/api/vouchers/assign`, `/api/vouchers/delete`, `/api/vouchers/confirm-cash`                 |
| Square and cards               | `/api/cafes/:id/square`, `/api/cafes/:id/payments`, `/api/payments/form/:token`, `/api/cards/setup`, `/api/cards/delete`                         |
| Owner settings/reports         | `/api/cafes/:id/currency`, `/api/cafes/:id/coffee-rewards`, `/api/reports/orders`, `/api/reports/order-trends`, `/api/reports/customer-activity` |
| Owner promotion                | `GET /api/cafes/:id/promotion`, `POST /api/cafes/:id/promotion/flyer`                                                                            |
| Feedback                       | `POST /api/feedback`, `/api/feedback/delete`                                                                                                     |
| Admin                          | `/api/admin/bootstrap`, `/api/admin/auth/request`, `/api/admin`, `/api/admin/operations/:kind`, `/api/admin/aws`, `/api/admin/aws/budget`        |
| Square webhook                 | `POST /hooks`; `/api/square/webhook` is an API alias                                                                                             |
| Health                         | `GET /health`                                                                                                                                    |

Admin account-management actions use the authenticated Admin API. Owners are
checked against the requested cafe; customers/guests are checked against their
purchase identity. Unknown `/api` routes return JSON rather than the SPA HTML.

## Startup recovery and request tracing

Main and Admin bootstrap GETs make up to three attempts for network failures,
timeouts and HTTP 408/429/500/502/503/504. Each attempt has a 15-second deadline;
retry delays use one- and two-second backoff with small jitter. Short Retry-After
values are respected, while waits above five seconds stop automatic retries.
Authentication/validation failures and malformed successful responses are not
retried. Sign-in, checkout, payment and cancellation POSTs are never automatically
replayed by this mechanism. Background refreshes do not overlap each other.

Every server request receives an `X-Request-ID` before parsing/authentication.
Lambda uses its trusted invocation ID; local requests receive a generated UUID.
Client-supplied IDs are not trusted. Server-error JSON includes the reference, and final
startup errors display it. CloudWatch request, database and initialization errors
carry that ID, safe error types and available AWS provider request IDs. Unhandled
application error-log records also include it. Raw request URLs, payment-form
tokens, request bodies, cookies, credentials and exception messages/stacks are not
included in these diagnostics. Routes use templates or a safe startup allowlist.

The cart closes its review dialog immediately after Continue to secure payment;
an embedded secure form opens when checkout preparation finishes. Square SDK
source tokens are treated as opaque, bounded values instead of requiring old
`cnon:`/`wnon:` prefixes. Raw numeric card values and malformed input are rejected;
existing saved-card ownership, environment, fingerprint, amount/currency and
checkout-idempotency checks remain in force before capture.

## Credentials, sessions and outbound messages

- Passwords use salted, versioned scrypt hashes and constant-time verification.
  They are not stored as reversibly encrypted plaintext. Older valid hashes can
  be upgraded after successful authentication.
- Business/Admin-generated temporary passwords contain seven characters including
  a number and special character. Forgot-password recovery uses a separate
  seven-digit, 30-minute credential with attempt limits.
- A reset request keeps the existing password usable until the recovery credential
  is accepted. Acceptance/password changes revoke applicable sessions.
- Production browser sessions use secure HttpOnly cookies and origin checks.
  Local Admin uses a separate cookie name from the local main app. Logout and
  credential changes can revoke account sessions server-side, regardless of cookies.
- Native session secrets use SecureStore. API authentication also supports the
  native bearer-session flow.
- Square access tokens are encrypted server-side using a stable payment-encryption
  key. Secure forms expose the provider's public configuration, not merchant tokens.
  Admin Settings manages two saved connections per cafe in `squareConfigurations`;
  `paymentIntegrations` remains the active connection used for new payments. Legacy
  active records are read without automatic writes. Admin-only configuration and
  environment endpoints are under `/api/admin/cafes/:id/square/`. Activation requires
  a valid saved connection and no pending Square checkout/provider-sync tasks.
  Cafe online-payment activation is preserved. Saved cards and forms cannot cross
  environments, and existing Square order jobs can resolve their original saved
  environment after a mode change. Cafe/account deletion also removes the saved
  configurations. Migration bundles require the original encryption key for both
  active and saved connections.
- AWS runtime secrets are loaded from the existing SSM SecureString. The Square
  signature key and exact webhook URL are server configuration, never web variables.
- Email/push jobs are persisted and retried. Sensitive temporary-access email
  bodies are removed after delivery/expiry handling. Local demo email delivery is
  simulated. Customer welcome emails never include the chosen password.

## Local development and verification

Use Node.js 24+ and an existing local MySQL 8.4 database/user. Keep `.env` private.

```sh
npm ci
cp .env.example .env
# Set MYSQL_HOST, MYSQL_DATABASE, MYSQL_USER and MYSQL_PASSWORD.
# Set MYSQL_SOCKET if using a socket, and DEV_DEMO=1 only for local demo data.
npm run dev
```

Main: `http://localhost:8080`; local Admin: `http://localhost:8080/admin`;
API: `http://127.0.0.1:4000`. `npm run web:admin` additionally serves standalone
Admin on 8081. `/admin` is a development route, not a production main-app Admin page.
The development proxy forwards `/api`, `/health` and `/hooks` to the local API.

Demo mode must be explicit. It does not reset real passwords at startup. Normal
sign-in has no Testing mode button. Local-only test-card helpers and recovery
email previews require the local/demo checks. New pickup orders are not sent using
production Square credentials from demo mode.

```sh
npm run check
npm run build:admin
node scripts/verify-web-surfaces.mjs
npm run build:server
npm run build:aws
```

`check` runs TypeScript, the test suite and the main production build. Unit tests
use a disposable SQLite adapter; `npm run test:mysql` and `npm run test:dynamodb`
exercise isolated integration databases. The [CI workflow](../.github/workflows/ci.yml)
uses MySQL 8.4 and also checks Admin separation, Lambda packaging, Expo dependency
compatibility and native exports. Square integration tests use mocked transport;
they do not place real merchant orders or charge cards.

### Native development and updates

Use `npm run native` for Expo, or `npm run ios` / `npm run android` for the
platform projects. Configure the public API URL for a device-reachable server;
`localhost` on a physical device is not the developer's computer.

`app.config.ts` reads the bundle/package identifiers, app scheme, optional cafe
scope, API URL and Expo project ID. `eas.json` defines development, preview and
production build channels. A production native release needs signing identities
and store setup; exporting a cafe configuration does not supply them.

`npm run update:preview` and `npm run update:production` target the matching EAS
Update channels. The runtime uses a fingerprint policy: native dependency changes
need a compatible native build, not only an over-the-air JavaScript update.

## Deployment, monitoring and transfer

Production uses the existing CloudFormation stack and separate Amplify archives.
Prepare reviewed changes, validate the template with cfn-lint and project cfn-guard
rules, then inspect AWS change-set validation before execution. Confirm the AWS
account/profile and preserve existing infrastructure parameters and database data.
The `infra/aws-test.json` filename is historical; it also defines the current
production resources.

Update only required SSM values, preserving the payment-encryption key, SMTP and
unrelated settings. Deploy new Lambda code after secret updates so its configuration
cache starts with the intended values. Keep `/hooks` ahead of the SPA fallback,
verify signatures, and test the named Square subscription. Publish `dist` and
`dist-admin` separately; a GitHub push alone is not the complete manual Amplify release.
Ignored `.aws-deployment.json` and `.aws-admin-deployment.json` record active targets.

The outbox worker handles email, native notifications and Square order retries;
payment reconciliation resolves uncertain captures independently of a browser.
Scheduled monitoring records payment/activity observations and AWS anomalies.
The API can edit only the configured budget amount; background monitoring cannot.
Configure durable CloudTrail retention separately where required: event history
alone is not a long-term audit trail.

For transfer, use the [encrypted account-bundle workflow](AWS-ACCOUNT-TRANSFER.md).
Private database snapshots, environment files, archive keys and provider secrets
remain outside Git. Resolve unfinished provider payments before restoring into
another account, and keep restored delivery/monitoring paused until verification.
`scripts/test-business-data.ts` is a deliberately sanitized business-data copy
workflow, not a complete credential-preserving production migration.

## Current implementation boundaries

These describe current behavior; this documentation change does not alter it.

| Area                     | Boundary                                                                                                                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Password length          | Customer/Owner and guest-registration forms cap new passwords at 20; the shared server policy and Admin password form allow up to 128. Minimum/number/special-character rules still apply.                  |
| Voucher validity years   | Purchase UI offers current year plus five; server validation permits current year plus ten.                                                                                                                 |
| Owner voucher navigation | Owner Vouchers navigation depends on available voucher data; a newly empty cafe may need Admin assistance for initial issuance.                                                                             |
| Cancelled-order exports  | Current detailed Owner report maps `done` to Completed and other cafe-order statuses to Ready for preparation. Cancelled UI/history status is available, but that report label does not distinguish it yet. |
| Order cancellation       | No automatic card refund, voucher-credit restoration or full loyalty reversal is implemented by the cancellation action.                                                                                    |
| Reward redemption        | Explicit customer selection, at most one reward per order; no general-purpose cross-cafe points currency.                                                                                                   |
| Tiers                    | Manual entitlements and displayed pricing; no automatic recurring billing.                                                                                                                                  |
| App promotion            | QR links are test website links, not proof of native store publication.                                                                                                                                     |
| Push                     | Native Expo delivery plus signed-in in-app alerts; no background web-push implementation.                                                                                                                   |
| Square pickup rollout    | One explicitly configured location; historical and existing hosted-link orders are not replayed into new pickup orders.                                                                                     |
| Voucher-funded issuance  | Hidden from the current UI, though legacy backend paths remain.                                                                                                                                             |
| Monitoring               | Reflects available sources and configured permissions; alerts and budgets do not automatically block spending or refund anomalies.                                                                          |
| DynamoDB adapter         | Uses whole-collection snapshots and revision-checked chunks for the current small deployment; a changed transaction is limited to 99 data chunks and about 3.5 MB before its revision record.               |

Source of truth: [types](../src/types.ts), [domain](../server/domain.ts),
[password policy](../src/password-policy.ts), [API](../server/app.ts),
[infrastructure](../infra/aws-test.json).
