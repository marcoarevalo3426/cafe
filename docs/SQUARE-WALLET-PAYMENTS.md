# Square wallet payments

Apple Pay and Google Pay use the cafe's Square application, location and
environment. The cafe must enable online payments. Wallets do not require a
card saved in the app. Card payment still requires a saved card for signed-in
accounts.

## Production setup

1. Verify and save the cafe's production Square integration in Settings.
2. Deploy both the backend and the website. The website includes Square's public
   Apple Pay association file at
   `/.well-known/apple-developer-merchantid-domain-association`. This URL must
   return the file directly over HTTPS, without redirects or app HTML. Amplify
   uses an exact HTTP 200 rewrite to `apple-pay-domain-association.txt` to avoid
   its trailing-slash redirect for extensionless static assets.
3. In the same application's Square Developer Dashboard, select **Production →
   Apple Pay → Add Domain**. Register the exact hostname used by customers,
   including any subdomain. Complete Square's domain verification and terms.
   Repeat for any additional hostname where customers pay.
4. Test Apple Pay in Safari with an eligible Apple Wallet card and Google Pay in
   a supported browser with an eligible wallet. Production payments charge real
   money; only the customer should authorize the final payment.

Use a Square sandbox integration and a registered HTTPS test domain for payment
testing. The current Square SDK rejects the plain HTTP localhost payment form.
Apple Pay additionally does not support localhost, even with HTTPS. Local test
cards remain available through the app's existing local testing flow.

## Implementation and verification

- The delivered browser program is JavaScript text, avoiding unbound helpers
  inserted when a TypeScript-transformed function is serialized with `toString`.
- Wallet tokenization begins directly within the user's click handler. Buyer
  verification runs next; its token is forwarded to Square's Payments API and
  encrypted if an authorization needs to be retried.
- Square requests use the server-calculated amount and an idempotent checkout
  ID. Opening the form does not submit a payment. Cancelled wallet sheets and
  failed buyer verification do not submit payment tokens to the server.
- Same-origin payment frames delegate the payment permission and validate
  completion messages. The cart polls pending payments without a manual status
  button; completed or cancelled payments are reflected automatically.
- Regression tests execute both the local and minified production scripts with
  fake wallets and mocked network responses. Backend tests use disposable
  databases and a mocked Square transport; no real funds are used.

The association file was downloaded from Square on 14 December 2026. Check the
official file when maintaining the integration; Square may update it.

References:

- [Square Apple Pay setup](https://developer.squareup.com/docs/web-payments/apple-pay)
- [Square Google Pay setup](https://developer.squareup.com/docs/web-payments/google-pay)
- [Official association file](https://app.squareup.com/digital-wallets/apple-pay/apple-developer-merchantid-domain-association)
