import React, { useState } from "react";
import { Pressable, View } from "react-native";
import { Box, Copy, Section, Small } from "./ui";

const sections = [
  {
    title: "Ordering",
    questions: [
      {
        question: "Can I order without an account?",
        answer:
          "Yes. Choose a cafe, select your items and review your cart. Enter a name for collection and an email for your receipt, then choose an available payment method. You can create an account after checkout.",
      },
      {
        question: "How do I customise or remove an item?",
        answer:
          "Choose an option from the first item group. Other groups are optional, and groups that allow multiple selections let you choose more than one option. In your cart, tap the item name or arrow to edit it. Use + and − to adjust quantity; reducing it to zero removes the item.",
      },
      {
        question: "Where do I collect my order?",
        answer:
          "Collect it from the cafe you selected. On the cafe's Menu page, tap the circled i beside its name to open its address on the map. When the cafe marks your order ready, customers with Order notifications enabled in Settings can receive a ready-to-collect alert. Device push alerts also require notification permission and setup in the mobile app.",
      },
      {
        question: "Can I order the same items again?",
        answer:
          "Sign in to your customer account, open Order history and choose Order again. Available items and options are added to your cart using current menu prices, so review them before submitting.",
      },
      {
        question: "Can I change an order after submitting it?",
        answer:
          "You can edit your cart before submitting. If you need to change an order that has already been placed, contact the cafe directly.",
      },
    ],
  },
  {
    title: "Vouchers",
    questions: [
      {
        question: "How do I buy vouchers?",
        answer:
          "Open Buy Vouchers in the side menu, search for a cafe and select it. Choose the quantity, value and validity, then review and pay. You can buy as a guest or while signed in.",
      },
      {
        question: "Can I use a voucher at any cafe?",
        answer:
          "A voucher can only be used at the cafe it was purchased for. Check the selected cafe before buying or applying a voucher.",
      },
      {
        question: "How do I use a voucher code?",
        answer:
          "Enter the code in View cart and tap Verify. If it is valid, has credit and belongs to this cafe, its balance becomes available under Voucher. Select Voucher as your payment method to apply it. Voucher codes cannot be used to buy more vouchers.",
      },
      {
        question: "What happens if my voucher does not cover the total?",
        answer:
          "Your cart shows the voucher credit applied and the remaining amount to pay by card. The cafe must have online payments enabled, and signed-in customers need a valid saved card. If the voucher covers the whole order, no card payment is needed.",
      },
      {
        question: "Why is my voucher invalid or missing?",
        answer:
          "Check the code, selected cafe, remaining balance and validity date. Expired vouchers and vouchers with no credit cannot be used. Your customer account shows active vouchers associated with your email address; sign in with that email to see them.",
      },
      {
        question: "Can I share a voucher?",
        answer:
          "Yes. Sign in to your customer account, open Vouchers and choose Share beside a voucher. Enter the recipient's email and send it. This transfers the voucher and its remaining balance to that email address, and the recipient is emailed the voucher details.",
      },
      {
        question: "When can I use vouchers paid for with cash?",
        answer:
          "If you choose Cash in store, confirm that you will pay at the cafe. The vouchers stay pending until the cafe confirms cash has been received and processes the purchase.",
      },
    ],
  },
  {
    title: "Payments",
    questions: [
      {
        question: "Which payment methods can I use?",
        answer:
          "Your cart offers Voucher, Card payment, Apple Pay and Google Pay. Online methods depend on the cafe's payment setup, your account permissions and device support. Cash in store is also available when buying vouchers.",
      },
      {
        question: "Why are online payment options unavailable?",
        answer:
          "The cafe must enable online payments and configure its payment integration. Your account must also allow online payments. Signed-in customers need a valid saved card for Card payment; Apple Pay and Google Pay use their own wallets and do not require a card saved in this app.",
      },
      {
        question: "How do I add a card or pay as a guest?",
        answer:
          "Signed-in customers can open Payment method from the side menu to add a card securely. Guests can select Card payment and enter card details in the secure checkout for that purchase. The app displays masked saved-card details rather than full card numbers or security codes.",
      },
      {
        question: "How do I know my payment and order are complete?",
        answer:
          "Complete the secure payment window and wait for the order confirmation. The cart updates automatically after payment. If checkout is still pending, reopen secure payment or use Cancel checkout before starting again.",
      },
    ],
  },
  {
    title: "Free coffee rewards",
    questions: [
      {
        question: "How many coffees do I need for a free one?",
        answer:
          "Each cafe chooses its own target, shown above the coffee stamps on its menu. The default is buy 5 coffees, get 1 free. Progress and rewards are tracked separately for each cafe.",
      },
      {
        question: "Which purchases earn stamps?",
        answer:
          "Paid items in the cafe's Coffee menu category earn stamps. A free coffee redeemed with a reward does not earn another stamp. Sign in to your customer account to see your progress on that cafe's menu.",
      },
      {
        question: "Can I collect stamps after a guest purchase?",
        answer:
          "The menu shows the reward target to guests too. If you create a customer account from the invitation after checkout, the completed guest order is added to that account and eligible coffee purchases count towards its rewards.",
      },
      {
        question: "How do I redeem my free coffee?",
        answer:
          "Once you reach the cafe's target, add an eligible coffee to your cart and select Use FREE coffee reward. One reward covers the lowest-priced eligible coffee in that order. The cart shows any remaining amount to pay. A reward does not automatically apply, and you can save it for a later order.",
      },
    ],
  },
];

export default function FAQ() {
  const [open, setOpen] = useState<Set<string>>(new Set());
  return (
    <Section>
      <Copy>Questions about your next cafe order? Find the answers below.</Copy>
      {sections.map((section) => (
        <Box key={section.title} style={{ gap: 12 }}>
          <Copy
            accessibilityRole="header"
            style={{ fontSize: 18, fontWeight: "600" }}
          >
            {section.title}
          </Copy>
          <Box style={{ gap: 8 }}>
            {section.questions.map(({ question, answer }) => {
              const expanded = open.has(question);
              return (
                <View
                  key={question}
                  style={{
                    borderWidth: 1,
                    borderColor: "#d9d9d9",
                    borderRadius: 8,
                  }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={question}
                    accessibilityState={{ expanded }}
                    onPress={() =>
                      setOpen((current) => {
                        const next = new Set(current);
                        if (next.has(question)) next.delete(question);
                        else next.add(question);
                        return next;
                      })
                    }
                    style={{
                      minHeight: 52,
                      padding: 16,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 12,
                    }}
                  >
                    <Copy style={{ flex: 1, fontWeight: "600" }}>
                      {question}
                    </Copy>
                    <Copy accessible={false}>{expanded ? "−" : "+"}</Copy>
                  </Pressable>
                  {expanded && (
                    <Copy
                      style={{
                        fontSize: 14,
                        lineHeight: 21,
                        paddingHorizontal: 16,
                        paddingBottom: 16,
                      }}
                    >
                      {answer}
                    </Copy>
                  )}
                </View>
              );
            })}
          </Box>
        </Box>
      ))}
      <Small>
        For help with a specific order or voucher purchase, contact the cafe you
        ordered from.
      </Small>
    </Section>
  );
}
