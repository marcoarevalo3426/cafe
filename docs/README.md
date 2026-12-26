# My Local Cafe documentation

This documentation describes the implemented app, reviewed against application
release [`601b3b3`](https://github.com/marcoarevalo3426/cafe/commit/601b3b3dbbe07e0af14eddaa982be33c700d0333).
It covers the web experience and shared React Native functionality. Native
distribution, device wallets and push notifications also depend on their service setup.

## Start here

| Guide                                                | What it covers                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [Functionality overview](FUNCTIONALITY.md)           | Roles, feature matrix, shared rules and complete purchase lifecycles                       |
| [Customer and guest guide](CUSTOMER-GUIDE.md)        | Finding cafes, ordering, payments, vouchers, rewards and account management                |
| [Cafe Owner guide](OWNER-GUIDE.md)                   | Registration, menu building, orders, vouchers, settings, reports and promotion             |
| [Admin guide](ADMIN-GUIDE.md)                        | Cafes, accounts, tiers, imports, branding, feedback, reporting and AWS monitoring          |
| [Technical and operations guide](TECHNICAL-GUIDE.md) | Architecture, data relationships, API areas, local setup, releases and current limitations |

## Specialist references

| Topic                                              | Reference                                                                    |
| -------------------------------------------------- | ---------------------------------------------------------------------------- |
| Square orders, idempotency, pickup and webhooks    | [Square order integration](square-orders.md)                                 |
| Saved cards and direct card/wallet payments        | [Square payments](SQUARE-PAYMENTS.md)                                        |
| Apple Pay and Google Pay setup                     | [Wallet payments](SQUARE-WALLET-PAYMENTS.md)                                 |
| Guest purchase and account conversion              | [Guest checkout](GUEST-CHECKOUT.md)                                          |
| Separate main and Admin deployments                | [Admin portal](ADMIN-PORTAL.md)                                              |
| Payments, activity, alerts and AWS budget controls | [Admin monitoring](ADMIN-MONITORING.md)                                      |
| Password hashing and credential handling           | [Password storage](PASSWORD-STORAGE.md)                                      |
| Encrypted exports and another AWS account          | [Account transfer](AWS-ACCOUNT-TRANSFER.md)                                  |
| Active table migration                             | [Table migration](TABLE-MIGRATION.md)                                        |
| Brand and artwork                                  | [Branding](BRANDING.md), [coffee rewards artwork](COFFEE-REWARDS-ARTWORK.md) |
| Deployment and validation background               | [AWS deployment notes](AWS-TEST.md), [validation notes](VALIDATION.md)       |

The role guides and technical guide are the current entry points. Specialist
documents and screenshots can retain historical release names or older layouts;
check current source and active deployment metadata before following old commands.

## Live entry points

- Customer and Owner app: [mylocalcafe.online](https://mylocalcafe.online).
- Admin app: [separate Admin portal](https://production.d38naj8x9pabp.amplifyapp.com).
- Square notification endpoint: `POST https://mylocalcafe.online/hooks`.

Both production frontends use the same backend and database. The Admin app is a
separate frontend, not a separate copy of customer, cafe or voucher data.

## Maintaining these documents

Update the relevant role guide when a screen or workflow changes. Update the
overview for changes to access, limits or purchase rules, and the technical guide
for API, data or deployment changes. Keep credentials, real customer exports,
payment tokens and private migration bundles out of documentation and Git.
