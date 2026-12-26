import type { Voucher, VerifiedVoucher, User } from "./types";
import { cardPaymentsAllowed } from "./payment-policy";

export function cartCardOptionAvailable(
  user: Pick<User, "role" | "cardPaymentsDisabled"> | null | undefined,
  hasSavedCard: boolean,
  onlinePayments: boolean,
) {
  return cardPaymentsAllowed(user) && (user ? hasSavedCard : onlinePayments);
}

export type CartPaymentMethod =
  "coffee-reward" | "voucher" | "card" | "apple-pay" | "google-pay";
export type CartPaymentChoice = { storeId: string; method: CartPaymentMethod };

export function cartVoucherBalance(
  vouchers: Voucher[],
  storeId: string,
  userEmail: string | undefined,
  pendingCheckout = "",
  now = Date.now(),
  verified?: VerifiedVoucher | null,
) {
  const wallet = vouchers.filter(
    (v) =>
      !!userEmail &&
      v.storeId === storeId &&
      v.email === userEmail &&
      v.balance > 0 &&
      // Keep this checkout's reserved credit visible until payment completes.
      ((!v.reservedBy && v.expiresAt > now) ||
        (pendingCheckout && v.reservedBy === pendingCheckout)),
  );
  const credit = new Map(wallet.map((v) => [v.id, v.balance]));
  const knownVoucher = vouchers.find((v) => v.id === verified?.id);
  if (
    verified &&
    verified.storeId === storeId &&
    (verified.expiresAt > now || !!pendingCheckout) &&
    verified.balance > 0 &&
    (!knownVoucher?.reservedBy || knownVoucher.reservedBy === pendingCheckout)
  ) {
    // Verification is fresher than bootstrap. Replace the same voucher's
    // balance instead of ignoring it or adding its value a second time.
    credit.set(verified.id, verified.balance);
  }
  return [...credit.values()].reduce((sum, balance) => sum + balance, 0);
}

export function cartPaymentMethod(
  balance: number,
  storeId: string,
  choice: CartPaymentChoice | null = null,
  rewardAmount = 0,
): CartPaymentMethod | null {
  if (
    choice?.storeId === storeId &&
    (choice.method !== "voucher" || balance > 0) &&
    (choice.method !== "coffee-reward" || rewardAmount > 0)
  )
    return choice.method;
  return null;
}
