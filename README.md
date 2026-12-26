# My Local Cafe

A cafe ordering and voucher platform for guests, Customers, Cafe Owners and
Admins. Shared React Native and TypeScript screens run on the web through React
Native Web/Webpack, with Expo configuration for iOS and Android.

- Main app: [mylocalcafe.online](https://mylocalcafe.online).
- Admin: [separate Admin portal](https://production.d38naj8x9pabp.amplifyapp.com).
- Both production sites use the same API, authentication data and database.

## Documentation

Start with the [documentation index](docs/README.md).

| Guide                                               | Contents                                                                           |
| --------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [App functionality](docs/FUNCTIONALITY.md)          | Feature/access matrix, account flows, payments, vouchers, rewards and limits       |
| [Customers and guests](docs/CUSTOMER-GUIDE.md)      | Cafe discovery, ordering, secure checkout, vouchers, loyalty and profiles          |
| [Cafe Owners](docs/OWNER-GUIDE.md)                  | Business registration, orders, menus, vouchers, reports, settings and promotion    |
| [Admins](docs/ADMIN-GUIDE.md)                       | Cafe/account management, tiers, imports, feedback, reporting and AWS monitoring    |
| [Technical and operations](docs/TECHNICAL-GUIDE.md) | Architecture, data relationships, API areas, development, releases and limitations |

These guides describe current functionality. Older specialist notes and screenshots
may retain historical names or layouts; the index links the current references.

## Main features

- Public cafe discovery with search and optional approximate nearby ordering.
- Guest checkout and post-purchase Customer account creation.
- Email/password sign-in, business activation, password recovery and profile email verification.
- Menus with category tabs, item groups, optional extras and configurable multiple selections.
- Explicit cart payment selection, cafe-specific vouchers, saved-card payments, Apple Pay and Google Pay.
- Cafe-specific coffee stamps, configurable targets and customer-selected free rewards.
- Owner menu/profile/settings tools, cash voucher processing, reports, activity metrics and QR/PDF promotion.
- Basic, Premium and VIP entitlements with editable limits, branding and menu-image features.
- Separate Admin management, payment/activity reports, anomaly alerts and AWS budget/health controls.
- Square pickup-order creation and signed bidirectional status updates for the configured location.

The API owns prices, credit allocation, account/cafe permissions and purchase
fulfillment. Displayed tier fees are manually managed; recurring subscription
billing is not enabled. Native wallet, push and distribution features require
appropriate service/device configuration.

## Run locally

Use Node.js 24+ and an existing MySQL 8.4 database/user.

```sh
npm ci
cp .env.example .env
# Configure the MySQL settings in .env.
# Enable DEV_DEMO=1 only for local demo data and helpers.
npm run dev
```

- Main app: <http://localhost:8080>.
- Local Admin: <http://localhost:8080/admin>.
- Shared local API: <http://127.0.0.1:4000>.
- Optional standalone Admin: `npm run web:admin` on port 8081.

Normal sign-in requires an existing account password. Use account recovery/Admin
reset if an account has no usable credential. Local demo mode can preview recovery
email and support test-card helpers; it does not reset saved passwords at startup.
The `/admin` route is development-only; production Admin remains a separate site.

## Build and verify

```sh
npm run check
npm run build:admin
node scripts/verify-web-surfaces.mjs
npm run build:server
npm run build:aws
```

The [CI workflow](.github/workflows/ci.yml) validates the application with an isolated
MySQL service, both web bundles, server/Lambda packaging and native exports.
Integration tests use disposable data; Square tests use mocked requests.
Documentation-only changes can be checked for formatting and relative-link integrity
without rerunning the application test suite.

## Architecture and integrations

The Express domain layer uses MySQL locally/conventionally and DynamoDB for the
current AWS deployment. Amplify hosts the main/Admin frontends; API Gateway routes
to Lambda. The active production table is `anchortag-cafe-production-data`.
Server secrets are stored in SSM SecureString, outside browser bundles and Git.

Square provides per-cafe secure payment forms and vaulting. The configured pickup
integration uses persisted UUIDs, app order references and signed
`POST https://mylocalcafe.online/hooks` notifications. Voucher purchases are excluded
from pickup-order creation; voucher/reward credit appears as discounts on applicable
food/drink orders. See [Square orders](docs/square-orders.md) and
[Square payments](docs/SQUARE-PAYMENTS.md).

SMTP and Expo jobs deliver account email, receipts and opted-in native alerts.
Owner reports use the cafe's timezone; platform operations reports use UTC.
See the [technical guide](docs/TECHNICAL-GUIDE.md) for data relationships, API areas,
reporting distinctions and current implementation boundaries.

## Release and transfer

A GitHub push validates source; manual Amplify publication deploys each frontend
archive separately. Preserve the existing database, deployment parameters, signing
keys and payment-encryption key when releasing. The historical
`infra/aws-test.json` filename also defines the current production stack.

For a private bundle of code, database data and configuration, use the
[AWS account-transfer workflow](docs/AWS-ACCOUNT-TRANSFER.md). Migration archives,
keys, real customer exports and environment files are excluded from GitHub.
