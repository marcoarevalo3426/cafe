import React, { useState } from "react";
import { Pressable, View } from "react-native";
import { Box, Copy, Section } from "./ui";

const guides = [
  {
    title: "Owners",
    topics: [
      {
        title: "Orders",
        steps: [
          "Open Orders to see incoming food and drink orders, the collection name, order number and time since each order was placed. Prepare the items, then tap the order box to mark it ready. Customers who enabled order notifications can receive a ready-to-collect alert.",
          "Cash voucher purchases appear below food and drink orders with a Voucher order label. Open the request to review it. After you receive the cash, select I confirm cash payment has been received and process the vouchers. The request stays visible until processing succeeds.",
          "Use Order history to review completed orders. For a dated CSV report of cafe orders and processed voucher purchases, open Settings → Reports.",
        ],
      },
      {
        title: "Menu",
        steps: [
          "Open Menu to build or edit your cafe menu. Choose a category and enter a subcategory before adding item groups and variations. Add names and prices, including decimal amounts, then save your changes.",
          "Create a new item group or select one or more item group templates. You can save a group as a template, rename or delete templates, and use pre-built Coffee, Tea, Food and Kids menus to get started.",
          "Turn on Allow multiple selections when customers may choose several variations in a group. Customers must choose from the first item group; later groups are optional. Select an item in Category Preview to bring its editor into view.",
        ],
      },
      {
        title: "Vouchers",
        steps: [
          "Open Vouchers and choose Generate Vouchers. Set the quantity, value and validity, then review the purchase. Enter the recipient email address to assign the vouchers to that email when the purchase succeeds.",
          "Choose an available payment method. For cash purchases, confirm payment has actually been received before processing. Online methods depend on your cafe's payment integration and online-payment setting.",
          "The recipient receives a branded receipt and their vouchers. A customer account is created for the recipient if needed. Your cafe owner email receives a separate purchase confirmation when it differs from the recipient email. If both addresses match, one receipt is sent.",
        ],
      },
      {
        title: "Profile",
        steps: [
          "Open Profile to update your contact details, cafe name, address and phone number. Save your changes when finished.",
          "Use the Password section to replace your temporary password. Enter your current password and confirm a new password with at least 7 characters, one number and one special character. Other sign-in sessions are signed out after a password change.",
          "Upload a cafe logo for your pages and purchase receipts. If there is no logo, receipts use the cafe name. You can also upload a cafe banner; supported images are resized automatically for display and storage.",
        ],
      },
      {
        title: "Settings",
        steps: [
          "Payments: configure Square through Modify payment integration, then activate online payments. Card, Apple Pay and Google Pay availability depends on your setup and the customer's device and account.",
          "Rewards: show or hide coffee rewards on your cafe menu and choose a target from 1 to 10 coffees. The default is buy 5 coffees, get 1 free. Save coffee rewards after making changes.",
          "Reports: view the order-trend graph above Order reports. Choose a date range of up to 12 months and switch between daily and monthly counts and averages. Use Update graph after changing dates. The Customer activity table shows new and returning purchasers, guest account conversions and Order again uses. Filter by this month, the last 3 or 6 months, or year to date. Guest conversions and Order again tracking begin with this update. Generate a detailed report to view it on a separate page, or download it as CSV. Report dates and daily totals use your cafe’s local timezone, detected from its shop address.",
          "Promote: switch between iOS and Android test QR codes. Download flyer (PDF) creates a one-page flyer with both codes that you can print or attach to an email. Until the native apps are listed, both test codes open the My Local Cafe website.",
          "Notifications: manage order notifications and announcements, save your preferences, and check for app updates. Mobile push alerts also need device permission and notification setup.",
          "Currency: choose a supported currency before your cafe has orders, vouchers or checkout history. Deactivate online payments before changing it. Existing purchases and balances are not converted to another currency.",
        ],
      },
    ],
  },
  {
    title: "Customers",
    topics: [
      {
        title: "Orders",
        steps: [
          "Find a cafe on My Local Cafe using search. Allow location access if you want nearby cafes to be prioritised, then choose a cafe and browse its menu. You can place an order as a guest.",
          "Your customer account works across cafes. Return to My Local Cafe and choose another cafe to order there using the same sign-in. Switching cafes clears the current cart so an order contains items from one cafe. Vouchers and coffee rewards remain specific to each cafe.",
          "Review View cart before paying. Tap an item name or its arrow to edit it. Use + and − to adjust quantity; reducing it to zero removes the item. Enter a collection name using letters and spaces, up to 20 characters, and provide an email for your receipt when requested.",
          "Choose an available payment method and complete checkout. Card payments open secure checkout; Apple Pay and Google Pay require a supported device and cafe payment setup. Enter and verify a voucher code to make its balance available, then select Voucher to apply it. If the balance is insufficient, the cart shows the card amount still to pay.",
          "Wait for confirmation that your order has been placed, then collect it from your selected cafe. Sign in to use Order history and Order again. If you check out as a guest, you can create an account after confirmation to keep your purchase history and eligible coffee stamps.",
        ],
      },
      {
        title: "Menu",
        steps: [
          "Use the horizontally scrolling category tabs to browse the cafe menu. Select an item, choose an option from its first item group and add any optional extras. Groups marked for multiple selection allow more than one choice. Review the calculated Add to cart total and set How many? before adding the item.",
          "Tap the circled i beside the cafe name to open its address on the map. When coffee rewards are enabled, the menu shows the cafe's target and your signed-in progress. Once eligible, add a coffee and select Use FREE coffee reward in the cart. One reward covers the lowest-priced eligible coffee in that order; free coffees do not earn another stamp.",
        ],
      },
      {
        title: "Vouchers",
        steps: [
          "Sign in and open Vouchers to see active vouchers associated with your email address. Choose Buy Vouchers, search for a cafe and select it. The vouchers belong to that selected cafe. Choose quantity, value and validity, then review and pay. Guests can also buy vouchers through Buy Vouchers in the side menu.",
          "Cash in store purchases stay pending until the cafe receives the cash and processes them. Online voucher payments are available only when the cafe enables them. Voucher credit cannot be used to purchase more vouchers.",
          "To spend a voucher on food or drinks, enter its code in View cart and tap Verify. It must belong to that cafe, be unexpired and have a positive balance. To give an existing voucher to someone else, choose Share in Vouchers and enter their email; sharing transfers the voucher and its remaining credit.",
        ],
      },
      {
        title: "Profile",
        steps: [
          "Create an account after guest checkout or sign in through the side menu using your email address and password to access your Profile. Use its Password section to update your password. If you forget your password, choose Forgot my password on the sign-in form. Enter your registered email, then use the seven-digit temporary password from your email to sign in within 30 minutes. Change it in Profile → Password.",
          "Use Profile to update your name, company name and contact details, then save. Use Payment method in the side menu to add or manage cards securely. Saved cards are linked to the relevant cafe's payment setup; the app shows masked card details.",
        ],
      },
      {
        title: "Settings",
        steps: [
          "Open Settings to choose whether to receive order notifications and announcements, then save your preferences. Order-ready alerts depend on your notification choice. Mobile push notifications also require device permission and setup.",
          "Use Check for app updates in a configured mobile release. On the web, refresh the page to load the latest published app. Coffee reward targets, currency and online-payment availability are controlled by each cafe.",
        ],
      },
    ],
  },
];

function Disclosure({
  title,
  children,
  section = false,
}: {
  title: string;
  children: React.ReactNode;
  section?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={{ borderWidth: 1, borderColor: "#d9d9d9", borderRadius: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={{
          minHeight: 52,
          padding: 16,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        }}
      >
        <Copy
          style={{ flex: 1, fontWeight: "600", fontSize: section ? 20 : 16 }}
        >
          {title}
        </Copy>
        <Copy accessible={false}>{expanded ? "−" : "+"}</Copy>
      </Pressable>
      {expanded && (
        <Box style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}>
          {children}
        </Box>
      )}
    </View>
  );
}
export default function HowToUse() {
  return (
    <Section>
      <Copy>
        Choose Owners or Customers, then open a topic for step-by-step help.
      </Copy>
      {guides.map((guide) => (
        <Disclosure key={guide.title} title={guide.title} section>
          {guide.topics.map((topic) => (
            <Disclosure key={topic.title} title={topic.title}>
              {topic.steps.map((step, index) => (
                <Copy key={step} style={{ fontSize: 14, lineHeight: 21 }}>
                  {index + 1}. {step}
                </Copy>
              ))}
            </Disclosure>
          ))}
        </Disclosure>
      ))}
    </Section>
  );
}
