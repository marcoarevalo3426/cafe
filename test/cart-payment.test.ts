import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cartPaymentMethod,
  cartVoucherBalance,
  cartCardOptionAvailable,
} from "../src/cart-payment";
import { cardsForCafe } from "../src/online-payments";
import type { Store, SavedCard } from "../src/types";
import type { Voucher, VerifiedVoucher } from "../src/types";

test("a valid saved card enables the cart Card option even while cafe checkout is inactive, without selecting it by default", () => {
  const customer = { role: "customer" as const };
  const store = {
    id: "cafe",
    paymentProvider: "square",
    paymentEnvironment: "production",
    onlinePaymentsEnabled: false,
  } as Store;
  const card: SavedCard = {
    id: "saved",
    provider: "square",
    storeId: store.id,
    usable: true,
    brand: "visa",
    last4: "1111",
    exp_month: 12,
    exp_year: new Date().getFullYear() + 2,
  };
  assert.equal(
    cartCardOptionAvailable(
      customer,
      cardsForCafe([card], store).length > 0,
      false,
    ),
    true,
  );
  assert.equal(cartCardOptionAvailable(customer, true, true), true);
  assert.equal(cartPaymentMethod(0, store.id), null);
  for (const invalid of [
    { ...card, usable: false },
    { ...card, storeId: "other-cafe" },
    { ...card, exp_year: new Date().getFullYear() - 1 },
  ])
    assert.equal(
      cartCardOptionAvailable(
        customer,
        cardsForCafe([invalid], store).length > 0,
        true,
      ),
      false,
    );
  assert.equal(cartCardOptionAvailable(customer, false, true), false);
  assert.equal(
    cartCardOptionAvailable(
      { ...customer, cardPaymentsDisabled: true },
      true,
      true,
    ),
    false,
  );
  assert.equal(cartCardOptionAvailable(null, false, true), true);
  assert.equal(cartCardOptionAvailable(null, true, false), false);
});

test("guests can apply verified bearer credit without gaining access to an email wallet", () => {
  const voucher: VerifiedVoucher = {
    id: "guest",
    code: "guest1",
    storeId: "cafe",
    balance: 1500,
    expiresAt: 2000,
    currency: "AUD",
  };
  const wallet = [{ ...voucher, email: undefined, initialAmount: 1500 }];
  assert.equal(cartVoucherBalance(wallet, "cafe", undefined, "", 1000), 0);
  assert.equal(
    cartVoucherBalance(wallet, "cafe", undefined, "", 1000, voucher),
    1500,
  );
  assert.equal(
    cartVoucherBalance(wallet, "cafe", undefined, "", 2000, voucher),
    0,
  );
  assert.equal(
    cartVoucherBalance(wallet, "other", undefined, "", 1000, voucher),
    0,
  );
});

test("cart starts without a payment selection regardless of voucher credit", () => {
  assert.equal(cartPaymentMethod(1500, "cafe"), null);
  assert.equal(cartPaymentMethod(1, "cafe"), null);
  assert.equal(cartPaymentMethod(0, "cafe"), null);
  assert.equal(cartPaymentMethod(-1, "cafe"), null);
});

test("cart respects explicit choices and clears selection when credit expires or the cafe changes", () => {
  assert.equal(
    cartPaymentMethod(1500, "cafe", { storeId: "cafe", method: "card" }),
    "card",
  );
  assert.equal(
    cartPaymentMethod(0, "cafe", { storeId: "cafe", method: "voucher" }),
    null,
  );
  assert.equal(
    cartPaymentMethod(1500, "other", { storeId: "cafe", method: "card" }),
    null,
  );
  assert.equal(
    cartPaymentMethod(0, "other", { storeId: "cafe", method: "voucher" }),
    null,
  );
});

test("coffee rewards require selection and an eligible reward amount; other payment choices preserve the reward", () => {
  const reward = { storeId: "cafe", method: "coffee-reward" } as const;
  assert.equal(cartPaymentMethod(1500, "cafe", null, 500), null);
  assert.equal(cartPaymentMethod(0, "cafe", null, 500), null);
  assert.equal(cartPaymentMethod(1500, "cafe", reward, 500), "coffee-reward");
  assert.equal(cartPaymentMethod(0, "cafe", reward, 500), "coffee-reward");
  assert.equal(cartPaymentMethod(1500, "cafe", reward, 0), null);
  assert.equal(cartPaymentMethod(0, "cafe", reward, 0), null);
  assert.equal(cartPaymentMethod(0, "other", reward, 500), null);
  assert.equal(
    cartPaymentMethod(
      1500,
      "cafe",
      { storeId: "cafe", method: "voucher" },
      500,
    ),
    "voucher",
  );
  assert.equal(
    cartPaymentMethod(1500, "cafe", { storeId: "cafe", method: "card" }, 500),
    "card",
  );
});

test("cart credit includes only the customer's usable cafe vouchers and this checkout's own reservations", () => {
  const voucher: Voucher = {
    id: "one",
    code: "abc123",
    storeId: "cafe",
    email: "customer@example.com",
    balance: 500,
    initialAmount: 500,
    expiresAt: 2000,
  };
  const vouchers: Voucher[] = [
    voucher,
    { ...voucher, id: "two", balance: 200 },
    { ...voucher, id: "expired", expiresAt: 1000 },
    { ...voucher, id: "empty", balance: 0 },
    { ...voucher, id: "negative", balance: -100 },
    { ...voucher, id: "other-cafe", storeId: "other" },
    { ...voucher, id: "other-person", email: "other@example.com" },
    { ...voucher, id: "reserved", reservedBy: "other-checkout" },
    { ...voucher, id: "pending", reservedBy: "my-checkout", expiresAt: 1000 },
  ];
  assert.equal(
    cartVoucherBalance(vouchers, "cafe", "customer@example.com", "", 1000),
    700,
  );
  assert.equal(
    cartVoucherBalance(
      vouchers,
      "cafe",
      "customer@example.com",
      "my-checkout",
      1000,
    ),
    1200,
  );
  assert.equal(cartVoucherBalance(vouchers, "cafe", undefined, "", 1000), 0);
});

test("verified bearer credit updates the cart without counting a wallet voucher twice", () => {
  const own: Voucher = {
    id: "own",
    code: "own001",
    storeId: "cafe",
    email: "customer@example.com",
    balance: 500,
    initialAmount: 500,
    expiresAt: 2000,
  };
  const verified: VerifiedVoucher = {
    id: "bearer",
    code: "bearer",
    storeId: "cafe",
    balance: 1000,
    expiresAt: 2000,
    currency: "AUD",
  };
  const balance = (code: VerifiedVoucher | null) =>
    cartVoucherBalance([own], "cafe", own.email, "", 1000, code);
  assert.equal(balance(verified), 1500);
  assert.equal(balance({ ...verified, id: own.id, balance: 500 }), 500);
  assert.equal(balance({ ...verified, storeId: "other" }), 500);
  assert.equal(balance({ ...verified, expiresAt: 1000 }), 500);
  assert.equal(balance({ ...verified, balance: 0 }), 500);
  assert.equal(balance(null), 500);
});

test("verification replaces stale wallet credit so positive verified vouchers remain selectable", () => {
  const own: Voucher = {
    id: "own",
    code: "own001",
    storeId: "cafe",
    email: "customer@example.com",
    balance: 0,
    initialAmount: 1000,
    expiresAt: 2000,
  };
  const verified: VerifiedVoucher = { ...own, balance: 700, currency: "AUD" };
  assert.equal(
    cartPaymentMethod(
      cartVoucherBalance([own], "cafe", own.email, "", 1000),
      "cafe",
    ),
    null,
  );
  const balance = cartVoucherBalance(
    [own],
    "cafe",
    own.email,
    "",
    1000,
    verified,
  );
  assert.equal(balance, 700);
  assert.equal(cartPaymentMethod(balance, "cafe"), null);
  assert.equal(
    cartVoucherBalance(
      [{ ...own, balance: 1000 }],
      "cafe",
      own.email,
      "",
      1000,
      verified,
    ),
    700,
  );
  assert.equal(
    cartVoucherBalance(
      [{ ...own, reservedBy: "another-checkout" }],
      "cafe",
      own.email,
      "",
      1000,
      verified,
    ),
    0,
  );
});
