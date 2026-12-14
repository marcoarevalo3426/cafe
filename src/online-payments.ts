import type { Bootstrap, Store } from "./types";

export function onlinePaymentsAvailable(
  data: Pick<Bootstrap, "paymentsEnabled">,
  store?: Store,
) {
  if (!store || store.onlinePaymentsEnabled !== true) return false;
  return store.paymentProvider === "square"
    ? store.onlinePaymentsEnabled === true &&
        store.onlinePaymentsAvailable === true
    : data.paymentsEnabled;
}

export function cardsForCafe(
  cards: import("./types").SavedCard[],
  store?: Store,
  testing = false,
) {
  return cards.filter(
    (card) =>
      card.usable !== false &&
      (card.provider === "testing"
        ? testing && store?.paymentEnvironment !== "production"
        : store?.paymentProvider === "square"
          ? card.provider === "square" && card.storeId === store.id
          : card.provider !== "square") &&
      (card.exp_year > new Date().getFullYear() ||
        (card.exp_year === new Date().getFullYear() &&
          card.exp_month >= new Date().getMonth() + 1)),
  );
}
