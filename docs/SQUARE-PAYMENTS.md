# Per-cafe Square payments

Admin → Cafes → Edit opens cafe profile, tier, online-payment activation and app-configuration controls. **Modify payment integration** opens the Square details page. Cafe owners can open the same page from **Settings → Modify payment integration**, limited to their own cafe.

## Connection

1. Configure `PAYMENT_ENCRYPTION_KEY` on the server: 32 random bytes encoded as 64 hexadecimal characters. Keep it private and stable. Local `.env` and hosting secrets are ignored by Git. The local development server already has a generated key.
2. Enter the Square environment, Application ID, Location ID and access token. All three credentials are required. Tokens need merchant-profile read, order read/write, payment read/write, customer read/write and card read/write permissions. Sandbox is the default environment for testing.
3. **Verify and save Square integration** checks the token's location, active status, card capability and currency. The location currency must match the cafe. Leave the token blank on subsequent saves to preserve it in the same environment.
4. Turn on **Activate online payments** after saving the connection. Saving integration details alone keeps a newly configured cafe inactive.

The **Square integration instructions** button opens a scrollable modal containing Production setup only: open or create an application, select Production, and copy the Application ID, Personal Access Token and Location ID. Its dashboard button opens [Square Developer Dashboard](https://developer.squareup.com/console/en/apps).

The access token is encrypted using AES-256-GCM, bound to the cafe ID, in the private `paymentIntegrations` collection. APIs return connection status and non-secret identifiers, never the token or its ciphertext. Owners cannot read or modify another cafe's integration. Existing Square checkouts must finish or be cancelled before credentials can be replaced.

For a later AWS deployment, put the encryption key in the ignored `.env.hosting` configuration or the existing `/cafe-test/config` SecureString parameter. The Lambda loader reads it server-side. The deployment script preserves an existing key when `.env.hosting` does not supply one. Credentials, saved cards and payment capabilities are excluded from business-data copies; configure each deployed cafe separately. Do not rotate the key without re-encrypting saved credentials.

## Saved cards and local testing

Customers can add cards from **Payment method**, independently of cafe checkout activation. Square's SDK handles card entry and tokenization; Square's vault holds the card. The app stores only the provider reference, merchant/customer identifiers and masked metadata. No raw card number or CVC reaches app storage. Saving requires cardholder consent. Cards are scoped to their customer and cafe integration, checked for expiry, and disabled at Square before local deletion. See [Square's Cards API](https://developer.squareup.com/docs/cards-api/overview) and [charge and store cards](https://developer.squareup.com/docs/web-payments/charge-and-store-cards).

On the local demo only, **Add Card** offers fixed example Visa or Mastercard details, name, expiry and consent. This accepts no card number or CVC. These test records appear with a clear test label and work only in local demo checkouts with a Sandbox cafe. They never enable Production payments. **Add card securely with Square** uses a configured integration when testing a real Sandbox vault flow.

## Checkout

The cart presents separate Voucher, Card payment, Apple Pay and Google Pay radio choices. Online choices require explicit cafe activation and account permission. Card payment and the card portion of a voucher shortfall additionally require an owned, unexpired, eligible saved card. Wallets do not require a card saved in this app. Actual wallet availability depends on merchant configuration, browser and device.

New Square payments use an isolated Web Payments SDK page. A short-lived, random capability expires after 15 minutes. The selected method determines which payment control is shown. Saved-card verification and wallet tokenization return an opaque provider nonce; the server calculates the amount, validates ownership and authorizes without capture. It verifies location, currency, amount and checkout reference, plus the saved-card fingerprint/customer for Card payment, before capturing and fulfilling exactly once. See [Square CreatePayment](https://developer.squareup.com/reference/square/payments-api/create-payment).

Payment creation uses a stable checkout idempotency key. An uncertain network response retains an encrypted nonce and integration snapshot privately for reconciliation rather than releasing reserved voucher credit or creating a second charge. Cancellation records the cancellation request before reconciling so an outstanding authorization is cancelled without capture. Partial vouchers remain reserved until payment or confirmed cancellation. A redirect alone never marks an order paid. Existing hosted-link checkouts remain resumable for compatibility.

The reconciliation worker checks pending Square payments even when Stripe is not configured. Unsubmitted direct payment forms expire after 15 minutes; attempts that may have reached Square are resolved with the provider first. Generic domain cleanup never releases Square reservations on its own. Turning online payments off blocks new payments while allowing existing attempts to settle safely. Cash voucher purchases and fully voucher-funded orders remain available while online payments are disabled.

The SDK page uses its own Content Security Policy and no-store/referrer headers. The AWS template includes a matching payment-form header rule; verify hosted header behavior and Square domain configuration when deploying. The client bundles contain no merchant access token or encryption key.

## Validation

`test/saved-cards.test.ts` covers local-only example cards, consent, field restrictions, vault storage/redaction, customer isolation, cafe activation, mandatory saved cards, wallet independence, authoritative pricing, saved-card mismatches, voucher reservations, uncertain responses and cancellation. `test/square-payments.test.ts` covers configuration, authorization and legacy pending hosted-link compatibility. Tests use mocked Square transport and disposable databases; they do not contact Square, charge money or send emails.

Real merchant credentials, Sandbox card setup/payment and supported-device wallet checks are still required before enabling live payments. No live Square transaction has been tested by this change.
