# Customer and guest guide

[Documentation index](README.md) · [Functionality overview](FUNCTIONALITY.md)

## Browse and find a cafe

1. Open [My Local Cafe](https://mylocalcafe.online). Sign-in is not required to browse.
2. Search by cafe name, address or suburb. Allow location access if you want
   approximate nearby cafes prioritised; otherwise use search.
3. Select a cafe card to open its menu. The circled **i** beside the cafe name
   opens its address on a map.
4. Browse the horizontally scrolling category tabs and choose an item.

Your account works across cafes. Selecting a different cafe clears the current
cart so items from different cafes are not mixed in one order.

## Select an item and use the cart

Choose an option in the first item group. Later groups are optional. A group
allows one option unless its Owner enabled multiple selection. The Add to cart
amount is calculated from the selected variations and quantity. Use **How many?**
to set quantity and add any preparation notes.

Open the cart icon beside the hamburger menu. In **View cart**:

- Tap an item name or its small right arrow to modify the selections.
- Use **+** and **−** to change quantity. Zero removes a line; removing the last
  line returns to the previous page.
- Enter **Name for the order**. It accepts letters and spaces, up to 20 characters.
  The previous collection name is prefilled when available.
- Optionally enter a mobile number for pickup details.
- Guests enter an email address for their receipt.
- Select a payment method explicitly; none is selected automatically.

The server checks prices and availability again at checkout. Old prices in a cart
or order history are not an authority for a new order.

## Pay for food or drinks

| Method                 | How to use it                                                                                                                                                                           |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use FREE coffee reward | Appears when eligible progress and an eligible coffee make a reward available; select it to apply one reward                                                                            |
| Voucher                | Enter a code and Verify, or use eligible associated wallet credit; select Voucher to apply it                                                                                           |
| Card payment           | Selectable with an eligible saved card for signed-in Customers; opens the secure payment modal. Cafe online payments must be active to continue checkout; guests enter one-time details |
| Apple Pay              | Available only with enabled cafe payments and supported provider/device/browser configuration                                                                                           |
| Google Pay             | Available only with enabled cafe payments and supported provider/device/browser configuration                                                                                           |

If voucher or reward credit does not cover the order, the cart shows the remaining
card balance. A voucher must belong to the selected cafe, have a positive balance,
be unexpired and not be reserved by another checkout. Verification can associate
the voucher with a signed-in account. Guest use does not grant access to the
voucher owner's profile or account.

An Admin may disable online payment for a Customer account. A cafe may also turn
off online payments. In either case, unavailable methods cannot be enabled by
selecting them in the browser. Eligible credit-only orders remain possible.

Wait for **Your order has been placed**. A payment redirect alone does not prove
that payment succeeded. Your confirmation contains the collection name, ordered
items, total and seven-digit order number. A receipt is queued to your email.

## Track or order again

Sign in and open **Order history** to see your orders, dates and statuses. Choose
**Order again** to return the available items to View cart. Check the selections,
current prices and payment method before submitting a new purchase.

The Owner can complete or cancel an order. The configured Square cafe also
synchronizes POS updates. With order notifications enabled, eligible status
updates appear in the app and can be delivered to a configured native device.
For changes, collection questions or refunds, contact the cafe. Cancellation
does not automatically issue a refund.

## Buy vouchers

Signed-in Customers open **Vouchers → Buy Vouchers**. Guests use **Buy Vouchers**
in the side menu.

1. Search for and select the cafe that will issue the vouchers. The page identifies
   that cafe; its vouchers are not a platform-wide cash balance.
2. Set quantity, amount per voucher, validity month and year.
3. Review the total and choose Card payment, Apple Pay, Google Pay or Cash in store.
4. For cash, tick **I confirm I'll pay cash in store** and submit.

Online methods require that cafe's online-payment activation. Cash purchases stay
pending until the cafe confirms cash was received. They do not create spendable
vouchers immediately. Voucher credit is not offered as a way to purchase new
vouchers in this UI. For value, quantity and validity limits, see the
[overview](FUNCTIONALITY.md).

## View and share your vouchers

The Customer Vouchers page shows codes, remaining values, validity and Share
buttons. It does not show the account email column or an Admin Assign action.
Value sorting is supported; Valid is not a sortable column. Only active vouchers
associated with your account are available in the normal wallet.

Choose **Share**, read the transfer message, enter the recipient email and submit.
Sharing transfers that voucher's remaining credit. Expired or reserved credit
cannot be shared. Admins can help with assignment where their permissions allow it.

## Coffee stamps and free rewards

When enabled by the cafe, its Menu page displays a stamp for each coffee needed
and a final **FREE** stamp. The cafe chooses a target from one to ten; the default
is five paid coffees for one free coffee.

- Signed-in Customers see their progress at that cafe.
- Guests see empty stamps until eligible purchases are linked through account creation.
- Earned stamps and vouchers do not combine across cafes.
- When eligible, the heading becomes **Get your free coffee today**.
- Add a coffee, open the cart and select **Use FREE coffee reward**.
- One reward per order covers the lowest-priced eligible coffee. Other items
  and any remaining balance still need payment.

## Create or access an account

After checkout, the confirmation offers account creation and explains the extra
features. Set and confirm a password to create the Customer account, link eligible
guest purchases and show the account-created confirmation. A welcome email is
queued with sign-in information and a description of vouchers, sharing and rewards.
It does not send your chosen password back in plaintext.

If the email already belongs to an account, sign in to that account rather than
creating a duplicate. Use the side menu's **Sign in** link and your email/password.
Admin accounts use the separate Admin portal.

## Profile, password and payment methods

**Profile** lets you edit your name, company name and mobile number. Customer
profiles do not have a Shop Address field. To change your email, request a code
for the new email and complete verification. Use **Profile → Password** to enter
your current password and confirm a new one. Customer forms accept 7–20 characters,
including a number and a special character. Changing it revokes other sessions.

For recovery, choose **Forgot my password** under Sign in. Enter your email and
check inbox/junk folders for a seven-digit temporary password and sign-in link.
The temporary password expires after 30 minutes. A recovery request does not
immediately invalidate the current password; using the recovery password replaces
the active credential. Change it in Profile afterwards.

In **Payment method**, select the relevant cafe and choose **Add card securely
with Square**. Complete provider verification and consent, then return to the app.
Saved cards are tied to that cafe's integration. You can remove a card when it is
not needed by a pending checkout. The simple local Add Card form is for local
testing and is not a production vaulting flow.

## Settings, feedback and help

- **Settings** controls order notifications and announcements. Native push needs
  device permission and configured delivery as well as these preferences.
- **Send feedback** lets you select any cafe, give a rating, subject and message,
  and submit to its Owner and Admin in-app inboxes. Feedback is not emailed.
- **FAQ** answers common ordering, payment, voucher and reward questions.
- **Register my business**, at the bottom of the side menu, starts the separate
  business-registration flow described in the [Owner guide](OWNER-GUIDE.md).

Source: [customer screens](../src/Customer.tsx), [vouchers](../src/Vouchers.tsx),
[account screens](../src/Account.tsx), [authentication](../src/Auth.tsx).
