import type { Bootstrap } from "./types";
export const homePage = (data: Pick<Bootstrap, "user">) =>
  !data.user
    ? "My Cafe"
    : !data.user.role
      ? "Sign up"
      : data.user.role === "owner"
        ? "Orders"
        : data.user.role === "admin"
          ? "Management"
          : "My Cafe";
export const publicPages = [
  "FAQ",
  "Register my business",
  "Verify business email",
  "Sign up",
  "My Cafe",
  "Cafe menu",
  "Menu item",
  "View cart",
  "Buy Vouchers",
  "Voucher confirmation",
  "Payment successful",
  "Account created",
];
export function navigationItems(data: Pick<Bootstrap, "user" | "vouchers">) {
  if (!data.user) return ["My Cafe", "Buy Vouchers"];
  const role = data.user.role;
  const first =
    role === "owner"
      ? ["Orders", "Menu", "Profile"]
      : role === "admin"
        ? ["Management", "Profile"]
        : ["My Cafe", "Order history", "Profile", "Payment method"];
  return [
    ...first,
    ...(role === "customer" || data.vouchers.length ? ["Vouchers"] : []),
    ...(role === "owner" || role === "customer" ? [] : ["Buy Vouchers"]),
    "Settings",
    ...(role === "admin"
      ? []
      : [role === "owner" ? "Feedback" : "Send feedback"]),
    ...(role === "owner" ? ["How to use"] : []),
  ];
}
