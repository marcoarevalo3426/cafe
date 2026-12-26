import { PAYMENT_STATES, type PaymentState } from "./monitoring";

export function defaultPaymentDates(now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10);
  return {
    startDate: new Date(Date.parse(today + "T00:00:00Z") - 6 * 86400000)
      .toISOString()
      .slice(0, 10),
    endDate: today,
  };
}

export const emptyPaymentCounts = (): Record<PaymentState, number> =>
  Object.fromEntries(PAYMENT_STATES.map((state) => [state, 0])) as Record<
    PaymentState,
    number
  >;
