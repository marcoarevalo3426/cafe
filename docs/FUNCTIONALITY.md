# App functionality overview

[Documentation index](README.md) · [Customer](CUSTOMER-GUIDE.md) · [Owner](OWNER-GUIDE.md) · [Admin](ADMIN-GUIDE.md)

My Local Cafe lets people discover cafes, order food and drinks, buy and share
cafe-specific vouchers, and collect coffee rewards. Owners manage their cafe;
Admins manage the platform through a separate portal.

## Roles and access

| Function                                      | Guest                    | Customer                 | Cafe Owner                                                     | Admin                          |
| --------------------------------------------- | ------------------------ | ------------------------ | -------------------------------------------------------------- | ------------------------------ |
| Discover cafes and browse menus               | Yes                      | Yes                      | Main app access                                                | Separate management portal     |
| Purchase food and drinks                      | Yes                      | Yes                      | Available through the main app where the ordering flow is used | Not a customer browsing portal |
| Buy vouchers                                  | Public Buy Vouchers flow | Buy Vouchers in Vouchers | Generate for owned cafe                                        | Generate for selected cafe     |
| Use a valid voucher code at checkout          | Yes                      | Yes                      | Ordering permissions apply                                     | Management permissions apply   |
| Save cards and maintain a profile             | No; register first       | Yes                      | Account features                                               | Account features               |
| Maintain menus, cafe settings and reports     | No                       | No                       | Own cafe                                                       | Managed cafes                  |
| Reassign vouchers through Assign              | No                       | No                       | No Owner Assign control                                        | Yes                            |
| Manage accounts, cafe ownership and plans     | No                       | No                       | No customer-account management section                         | Yes                            |
| View customer feedback                        | No                       | Own submission flow      | Feedback for own cafe                                          | Platform-wide feedback         |
| View platform payments, audit and AWS reports | No                       | No                       | No                                                             | Yes                            |

Access is enforced by the API as well as by navigation. Admin rights are designated
server-side; public registration cannot create an Admin. Protected accounts may
retain Admin access when an Admin changes their main-app role. There is no
in-app Switch account menu or role-switch modal.

## Entry, registration and authentication

- The main app opens on **My Local Cafe** without requiring sign-in.
- **Sign in** opens an email/password form. The server detects the account's role.
  Normal sign-in requires a stored password; historical email-only login is not
  the current sign-in flow.
- **Register my business** is at the bottom of the main side menu. It creates a
  pending cafe and Owner, sends a verification link and a temporary password,
  and requires email activation before Owner sign-in.
- Guests can create a password-protected Customer account after a completed
  purchase, including a pending cash voucher purchase. Eligible guest purchase
  history and coffee progress are attached during conversion.
- **Forgot my password** sends a seven-digit temporary password to an existing
  eligible account. The public response does not disclose whether an email exists.
- Disabled accounts cannot sign in. Password changes require the current password
  and revoke existing sessions. Admins can reset eligible account passwords.
- Profile email changes use a six-digit verification code. This is distinct from
  business activation links and password recovery.

See the role guides for the full steps and the [technical guide](TECHNICAL-GUIDE.md)
for password-policy and development-mode details.

## Finding and choosing a cafe

The homepage searches cafe names and addresses. Browser location permission can
prioritise approximate nearby results; search remains usable when permission is
declined. Cards show the cafe image, name and available distance. The Menu page's
circled **i** opens the cafe address on a map.

A cart belongs to one cafe. Choosing another cafe clears that cart. A Customer
account can order from different cafes; voucher credit, saved Square cards and
coffee loyalty retain their applicable cafe associations.

## Food and drink purchase lifecycle

```mermaid
flowchart LR
    Browse[Choose cafe and menu item] --> Options[Choose first item group and optional extras]
    Options --> Cart[Review cart and enter collection name]
    Cart --> Method[Choose payment method]
    Method --> Credit[Apply selected voucher or reward credit]
    Credit --> Due{Balance remaining?}
    Due -->|Yes| Secure[Complete secure payment]
    Due -->|No| Fulfill[Confirm checkout]
    Secure --> Fulfill
    Fulfill --> Incoming[Owner receives order]
    Incoming --> Complete[Complete order]
    Incoming --> Cancel[Cancel order]
    Complete --> History[Customer history and permitted notifications]
    Cancel --> History
```

The backend calculates prices from menu variations, validates selections, reserves
voucher credit when needed, and fulfills a checkout once. A redirect or a client
success message alone is not payment confirmation. Orders have a seven-digit
display number separate from their internal ID.

Cart controls include editable item names/arrows, circular quantity buttons, notes,
an optional mobile number, and a required collection name. Reducing an item to zero
removes it; removing the last item returns to the preceding page. A cart icon appears
when the cart contains items; there is no floating bottom View Cart button.

## Payments and receipts

- The cart starts with **no payment method selected**.
- Options are **Use FREE coffee reward** when eligible, **Voucher**, **Card payment**,
  **Apple Pay**, and **Google Pay**. Selecting credit can leave an amount to pay by card.
- Online methods require a configured cafe integration and activated online payments.
  Admin account-level payment restrictions also apply.
- A signed-in Customer must select an eligible saved card for Card payment.
  Guests can enter one-time card details in the secure modal. Wallets depend on
  provider setup, domain registration, device and browser support.
- Square securely handles card entry and vaulting. The app retains provider references
  and masked card information rather than full card numbers or security codes.
- Receipts cover food, drinks and vouchers. Cafe branding is used where the plan
  and available logo allow; app branding or the cafe name provides a fallback.
- Cancelling an order changes fulfillment status. It does not automatically refund
  money, return voucher credit or reverse all associated account activity.

For the configured Square pickup location, new non-voucher orders are created using
`POST /v2/orders`, a persisted UUID and the app order number as `reference_id`.
Pickup details carry the collection name, optional mobile number and notes.
Voucher/reward credit is represented as discounts; the remaining Square payment is
linked to that order. Signed webhooks support POS/app status synchronization.
See [Square orders](square-orders.md) for the exact scope and legacy-checkout exceptions.

## Voucher purchase lifecycle

```mermaid
flowchart LR
    Cafe[Choose issuing cafe] --> Draft[Quantity, value and validity]
    Draft --> Review[Review purchase and recipient]
    Review --> Online[Card or supported wallet]
    Review --> Cash[Confirm intention to pay cash in store]
    Online --> Verified[Payment verified]
    Cash --> Pending[Pending purchase appears in Owner Orders]
    Pending --> Received[Owner confirms cash received]
    Verified --> Issue[Issue vouchers and send receipt]
    Received --> Issue
```

Vouchers have unique six-character lowercase alphanumeric codes, an issuing cafe,
an associated email, an initial amount, a remaining balance and an expiry time.
They cannot be spent at another cafe. Invalid, expired, empty or reserved credit
cannot be newly applied. Spending deducts only the allocated balance.

Customers can share an existing voucher to another email. Admins can assign one
to an email and create a Customer account if needed. An authenticated user verifying
a valid bearer code can claim its email association; guest verification exposes
usable credit without transferring the associated account. Protect voucher codes
as spendable credit.

The voucher purchase UI has no voucher-code funding control. Some legacy backend
paths support voucher-funded issuance; this is not offered by the current purchase UI.

## Coffee rewards

Coffee-category purchases earn cafe-specific progress. The default offer is buy
five coffees, get one free; Owners can enable/disable the display and set a target
from one to ten. Guests see empty example stamps. Signed-in Customers see their
recorded progress; eligible guest purchases can count after account creation.

Once a reward is available, the title changes to **Get your free coffee today**.
The Customer chooses **Use FREE coffee reward** in the cart. At most one reward
is applied per order, covering the lowest-priced eligible coffee. A redeemed free
coffee does not earn another stamp. Reaching a target does not silently select a
payment method or redeem a reward without the Customer's selection.

## Current limits and defaults

| Setting               | Current behavior                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| Collection name       | Required; letters and spaces; maximum 20 characters; previous name reused                             |
| Cart                  | 1–50 lines; quantity 1–99 per line                                                                    |
| Item selection        | First item group required; later groups optional; multiple selection only when enabled for that group |
| Coffee target         | Default 5; configurable 1–10                                                                          |
| Voucher quantity      | 1–100 per purchase                                                                                    |
| Voucher face value    | 10–10,000 major currency units per voucher                                                            |
| Voucher month/year UI | Months 1–12; current year plus five years; future validity required                                   |
| Voucher expiry        | Start of the following month in UTC; selected month is the final valid month                          |
| Owner report range    | Up to 12 months in the current implementation                                                         |
| Menu image            | PNG/JPEG/WebP input up to 8 MB; WebP storage at most 1 MB                                             |
| Cafe banner           | Up to 2000px per side and 4 MB; stored at 200px high, at most 256 KiB; displayed at 100px high        |

Default tiers are described in the [Admin guide](ADMIN-GUIDE.md). Admin edits can
change plan prices, numeric limits and image/branding flags.

## Feedback, notifications and help

Customer feedback goes to the selected cafe's in-app inbox and Admin. Owner
feedback goes to Admin. Owners see only their cafe's received customer feedback;
Admins see all customer and Owner feedback. Inbox deletion is separate for each
recipient. Feedback is not automatically emailed.

Order alerts and announcements respect saved preferences. Native push also needs
device permission, registered tokens and service configuration. The website shows
in-app order alerts for eligible signed-in users; it does not implement background
browser push. **FAQ** is public. Owners have a **How to use** page with collapsed
Owner and Customer sections.

Source: [navigation](../src/navigation.ts), [domain rules](../server/domain.ts),
[cart methods](../src/cart-payment.ts), [reward rules](../src/coffee-rewards.ts),
[API](../server/app.ts).
