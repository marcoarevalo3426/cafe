import type { User } from "./types";

export const cardPaymentsAllowed = (
  user?: Pick<User, "role" | "cardPaymentsDisabled"> | null,
) => !(user?.role === "customer" && user.cardPaymentsDisabled === true);

export const cardPaymentsDisabledMessage =
  "Card, Apple Pay and Google Pay are disabled for your account. Use vouchers that cover the full order total.";
