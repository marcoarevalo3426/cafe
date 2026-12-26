# Square pickup orders

New food/drink orders for the cafe whose saved Square connection uses
`L107N115R739E` are mirrored to Square. Voucher purchases and other cafes are
excluded. Existing historical orders are not replayed.

- `POST /v2/orders` uses a persisted UUID and the app's seven-digit order number
  as `reference_id`. Snapshot line items contain the subcategory name, quantity,
  unit price in minor currency units, selected cafe currency and variation notes.
- Pickup is `PROPOSED`, `ASAP`, with `PT0S` preparation duration, order name,
  optional mobile number and customer notes.
- Card/Apple Pay/Google Pay authorizations reference the created Square order.
  Voucher and free-coffee credits are fixed-amount discounts. A zero-balance
  order is settled with PayOrder without creating another payment.
- Legacy hosted Square checkout links already have a merchant order; they are
  not copied into a second Square order. Existing pending hosted payments can
  still reconcile normally.
- Local demo mode never sends orders through production Square credentials.
  Configure a Sandbox integration with the target location in an isolated test
  environment to exercise the complete flow with a real Sandbox merchant.

## Webhooks and state

Subscription `my-local-cafe-webhook`
(`wbhk_bd90d9d7caa94b7a93d1e0ab46806c06`) should enable
`order.updated` and `order.fulfillment.updated`, with notification URL
`https://mylocalcafe.online/hooks`.

Set server-only `SQUARE_WEBHOOK_SIGNATURE_KEY` in the existing SSM SecureString
configuration, and `SQUARE_WEBHOOK_URL` to that exact public URL. Lambda loads
both values; the signature key must never appear in the frontend or repository.
Keep the existing payment encryption key and SMTP settings unchanged.

`POST /hooks` validates HMAC-SHA256 over the notification URL plus exact raw body
with a constant-time comparison, persists a minimal inbox record, and returns
202. Invalid signatures receive 403. Duplicate event IDs are ignored. A worker
retrieves the authoritative Square order, checks its identity, reference,
location and version, then updates the corresponding app order. Stale event
bodies cannot reverse the current provider state. Other merchant orders are
ignored.

Owners can complete or cancel incoming orders. These requests enter the durable
outbox and update Square fulfillment to `COMPLETED` or `CANCELED`. Square POS
changes flow back through the inbox without creating an outbound event loop.
`PREPARED` events show a ready notification. Customer alerts respect current
notification preferences; customers can also see the status in Order history.
Cancelling changes fulfillment only: it does not refund money or restore voucher
credit. Owners must arrange refunds separately.

Square failures use capped exponential retry delays and are logged under Payments.
Order creation payloads and UUIDs remain stable after timeouts; update requests
use persisted UUID/version pairs and restart safely after version conflicts.

## Deployment checks

Run `npm run check`, `npm run build:admin`, `npm run build:aws`,
`node scripts/verify-web-surfaces.mjs`, cfn-lint and the configured cfn-guard rules.
The main Amplify `/hooks` reverse-proxy rule must precede the SPA fallback and
target the existing API's `/hooks` route. Apply the SSM values before deploying
the new Lambda code so its configuration cache starts with the signature key.
Then verify the supplied Square subscription, enable the two event types, and
test signed delivery without placing a real order or charging a card.

Official references:
[CreateOrder](https://developer.squareup.com/reference/square/orders/create-order),
[fulfillments](https://developer.squareup.com/docs/orders-api/fulfillments),
[webhook signature validation](https://developer.squareup.com/docs/webhooks/step3validate).
