# Cafe Owner guide

[Documentation index](README.md) · [Functionality overview](FUNCTIONALITY.md)

Owner access is limited to cafes allocated to that account. It does not grant
platform-wide account management or visibility into another cafe's orders.

## Register a business

1. Open the main app's side menu and choose **Register my business** at the bottom.
2. Enter Shop name, Shop Address, Owner name and Email address, then Register.
3. Read the thank-you modal and check the confirmation email.
4. Open its activation link. The verification page confirms activation and shows
   a ten-second countdown before returning to Sign in.
5. Sign in with the emailed temporary password, then change it in Profile.

Business registration generates a seven-character temporary password containing
a number and special character. The email includes the submitted business details
and activation link. Unverified businesses cannot sign in. An email already used
by an account is not silently converted into another Owner account.

Admins can also create/manage Owner accounts, import cafes and transfer an
existing cafe to another eligible Owner. New business registrations start with
the default Basic/legacy Free tier and online payments disabled.

## Work through incoming orders

Owners land on **Orders**. Food/drink order boxes show the collection name, item
quantities, selected variations and notes. Their border makes each order distinct.
The time-since label uses the placement timestamp and refreshes every 30 seconds.
Order numbers are not shown in these incoming Owner boxes.

- Tap a food/drink box or **Complete order** to complete it.
- Choose **Cancel order** and confirm to cancel an incoming order.
- The fixed Order history control opens today's completed/cancelled history.
- Customer order notifications depend on their current preferences and device setup.
- Cancellation changes fulfillment status only. It does not automatically refund
  the card, restore voucher credit or reverse loyalty/accounting entries.

At the configured Square location, new non-voucher orders are sent to Square with
itemized pickup details. App completion/cancellation sends fulfillment state
`COMPLETED`/`CANCELED`. POS status changes return through signed webhooks. A pending
Square retry is recorded; the system does not create another order with a new
UUID simply because the original request timed out.

### Pending voucher orders

Cash voucher orders appear after food/drink boxes and are labelled **Voucher order**.
Select a box to open its Generate Vouchers review page. Check the purchase and
only tick **I confirm cash payment has been received** after receiving the cash.
Process it to issue the vouchers and remove the pending box. Opening the review
page alone does not issue vouchers or mark cash received.

## Build and maintain a menu

Open **Menu** to use Menu Builder. A menu entry has a category, subcategory name,
one or more item groups, and priced variations within those groups.

1. Enter the category and subcategory. Item/variation editing appears after the
   subcategory is filled.
2. Create an item group, or choose one or more existing item-group templates.
3. Add variations and their amounts. Decimal amounts are converted to integer
   minor units when saved.
4. Set **Allow multiple selections** if Customers may choose more than one
   variation in that group.
5. Use **Save as Item template**, inside the item section, to make the group reusable.
6. Save a new entry or Update the existing entry.

The first item group is required at ordering time; later groups are optional.
Customers do not have to choose a value in every group to add the item to a cart.

Other controls:

- **Generate using** imports current Coffee, Tea, Food or Kids menu pre-built data.
- Template selection uses checkboxes so several groups can be added together.
- Reusable templates can be renamed and deleted independently of the chooser label.
- Group removal uses the X aligned with the Item title. With two or more groups,
  the first group may also be removed; retain at least one valid group.
- **Category Preview** selects an entry for editing and scrolls to the editor.
- Category/subcategory removal asks for confirmation.
- Saving reports **Menu updated.** without appending the cafe name.

### Menu images and tier limits

When the cafe's plan enables menu images, choose an image in the menu entry's
image section. PNG, JPEG and WebP inputs may be up to 8 MB. The server verifies
the decoded image and converts it to WebP, with at most 1 MB stored per entry.
An existing entry has another **Update** button at the bottom of the image section.

The API enforces the assigned tier's item, category and variation limits, including
whole pre-built imports. Lowering a tier retains stored content: over-limit menus
can be edited/reduced but cannot grow past the new limits. See the default plan
table in the [Admin guide](ADMIN-GUIDE.md).

## Generate and monitor vouchers

When voucher data is available, open **Vouchers → Generate Vouchers**. There is no
Owner Buy Vouchers link in the side menu. The Owner Vouchers table shows row
number, associated email, value, validity and deletion selection. It hides the
voucher-code column and does not provide the Admin Assign action.

For a new purchase:

1. Set quantity, face value and future validity month/year.
2. Review the purchase and recipient email. Use the intended recipient's email;
   this determines the account association of the issued vouchers.
3. Select an enabled payment method. Card and wallets require cafe online payments.
4. If processing Owner cash issuance, confirm cash was received before submitting.

On success, vouchers are assigned to the recipient. A Customer account is created
for a recipient that has no account yet. The recipient receives the receipt, and
the Owner receives a separate confirmation if the addresses differ. If they are
the same, one receipt is queued. The receipt uses eligible cafe branding or an
available fallback and includes the purchase details.

The current purchase screen does not offer voucher credit as funding for new
vouchers. Voucher verification in the cart is for food/drink purchases.

Use the row selections and delete confirmation to remove eligible vouchers.
Reserved vouchers cannot be removed while a checkout is unresolved. Voucher
assignment is an Admin feature; the earlier Owner assignment flow was removed.

## Profile and visual branding

**Profile** contains the Owner's name/contact details and cafe name, address,
phone and applicable currency fields. Save after editing. Address changes can
affect cafe search, map links and the reporting timezone lookup.

When the plan allows branded logos, upload a cafe logo. It is used in the Owner
experience and relevant customer cafe/menu, cart and order-success context.
The logo picker accepts PNG, JPEG and WebP, with a small-logo limit of about
130 KB. Header logos display at a maximum height of 30px with proportional width.
Without branded-logo entitlement, the app header uses Admin's default branding;
the Menu page does not repeat the default logo before the cafe name.

A cafe banner appears on its homepage card and at the top of the Menu page.
Accepted inputs are WebP, JPEG/JPG, HEIC and PNG, up to 2000px on either side and
4 MB. The server converts them to a compact WebP at 200px height, capped at
2000px width and 256 KiB. The Menu banner displays at 100px height and follows
the menu width.

Use Profile's email-change section to verify a new address. In **Password**, enter
the current password and confirm a new 7–20-character password containing a
number and a special character. Existing sessions are revoked after a password change.

## Settings tabs

| Tab           | Controls                                                        |
| ------------- | --------------------------------------------------------------- |
| Payments      | Activate online payments; open Modify payment integration       |
| Rewards       | Enable/disable coffee rewards and set the coffee target         |
| Reports       | Order trends, customer activity and detailed order reports      |
| Promote       | iOS/Android QR preview and downloadable PDF flyer               |
| Notifications | Order alerts, announcements and app-update checks               |
| Currency      | Select a supported cafe currency before business history exists |

### Payments and Square setup

Open **Modify payment integration**, choose environment, and enter the Square
Application ID, Location ID and access token. Verify/save the integration, then
activate online payments in the main Payments tab. The instructions modal describes
Production setup and links to the Square Developer Dashboard.

Use Sandbox credentials only with the Sandbox environment. A saved blank token
field preserves an existing compatible token. An unresolved payment may prevent
connection changes. Deactivation blocks new online payments but does not abandon
existing attempts that still need provider reconciliation.

Apple Pay requires the provider/domain configuration and a supported device/browser.
Google Pay also depends on the provider and device environment. Saved cards remain
associated with the integration that vaulted them. See [payment setup](SQUARE-PAYMENTS.md),
[wallet setup](SQUARE-WALLET-PAYMENTS.md), and [Square order sync](square-orders.md).

### Rewards

Toggle whether the cafe's Menu shows the coffee reward section. Set a target
from 1–10, default 5, and Save coffee rewards. Customers select an earned reward
in their cart; enabling the section does not issue a free coffee automatically.

### Reports

All three report sections are scoped to the Owner's cafe:

1. **Order trends:** choose a range up to 12 months and daily/monthly grouping;
   use the Orders and average button filters. The calculated average remains
   visible and the graph is shown above detailed reports.
2. **Customer activity:** use This month, 3 months, 6 months or Year to date.
   Metrics include new purchasers, returning purchasers, guest-to-account
   conversions and Order again uses. New and returning counts can overlap in a
   period. Conversion/reorder metrics require recorded events and are not
   reconstructed for earlier history.
3. **Order reports:** select inclusive start/end dates, Generate report to open
   the table page, or download CSV. Current code accepts up to 12 months. The report
   includes food/drink orders and processed voucher purchases with quantities,
   totals, rewards, voucher credit and other payment amounts.

Report calendar dates use the cafe's location-derived timezone. If it cannot be
resolved, check the address and retry; the app does not silently assign every
cafe Melbourne time. See the [technical guide](TECHNICAL-GUIDE.md) for the current
cancelled-order export-label limitation.

### Promote

Select iOS or Android to preview/download the corresponding test QR code.
**Download flyer (PDF)** generates a one-page flyer headed **Download My Local
Cafe app to skip the line**, with both codes. It can be printed or emailed as an
attachment. The current test codes open the website; they do not imply App Store
or Google Play availability.

### Notifications and currency

Save order/announcement preferences in Notifications. Mobile push also requires
permission, tokens and platform configuration. App-update checks depend on a
configured native release; web users refresh for the latest frontend.

Supported currencies are AUD, USD, NZD, GBP and EUR. Deactivate online payments
before changing currency. A cafe with orders, vouchers or checkout history cannot
change it through this flow; stored business amounts are not converted.

## Feedback and help

**Feedback** sends an Owner message to Admin. Below the form, the received inbox
shows customer feedback addressed to this cafe, five entries per page, with dates,
ratings, sender details and delete icons. Deleting from the Owner inbox does not
remove Admin's copy. Feedback is delivered in-app, not by automatic feedback email.

**How to use**, below Feedback in the side menu, contains expandable Owner and
Customer sections with Orders, Menu, Vouchers, Profile and Settings topics. They
start collapsed. **FAQ** remains available for common questions.

Source: [Owner order UI](../src/App.tsx), [Menu Builder](../src/MenuBuilder.tsx),
[settings/profile](../src/Account.tsx), [reports](../src/OrderReport.tsx),
[Square orders](../server/square-orders.ts).
