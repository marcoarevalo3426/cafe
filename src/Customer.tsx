import React, { useRef, useState } from "react";
import { View, Pressable, ScrollView } from "react-native";
import {
  Box,
  Row,
  Copy,
  Small,
  Section,
  Btn,
  Field,
  Select,
  Choice,
  Empty,
  Link,
} from "./ui";
import { useApp } from "./context";
import { money, type CartLine, type VerifiedVoucher } from "./types";
import { VoucherCodeField } from "./VoucherCodeField";
import { cleanOrderName, isOrderName } from "./order-name";
import { MenuVariations } from "./MenuVariations";
import CafeBanner, { CafeButtonBackground } from "./CafeBanner";
import { selectedVariations, hasRequiredVariation } from "./menu-selections";
import {
  cardPaymentsAllowed,
  cardPaymentsDisabledMessage,
} from "./payment-policy";
import { api, requestKey } from "./api";
import { externalLink, openLink } from "./platform";
import { onlinePaymentsAvailable, cardsForCafe } from "./online-payments";
import {
  cartVoucherBalance,
  cartPaymentMethod,
  type CartPaymentChoice,
  type CartPaymentMethod,
} from "./cart-payment";
export function MyCafe() {
  const { data, nav, setStoreId } = useApp();
  const cafes = data.stores.filter(
    (store) => store.name.trim().toLowerCase() === "gordon",
  );
  return (
    <Section>
      <Row style={{ flexWrap: "wrap", gap: 16 }}>
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            data.user ? nav("Generate vouchers") : nav("Sign up")
          }
          style={{
            minHeight: 85,
            flexBasis: 173,
            flexGrow: 1,
            backgroundColor: "#d9d9d9",
            borderRadius: 10,
            justifyContent: "center",
            alignItems: "center",
            padding: 16,
          }}
        >
          <Copy style={{ fontWeight: "600" }}>Buy Vouchers</Copy>
        </Pressable>
        {cafes.map((s) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={s.name}
            key={s.id}
            onPress={() => {
              setStoreId(s.id);
              nav("Cafe menu");
            }}
            style={{
              minHeight: 85,
              flexBasis: 173,
              flexGrow: 1,
              backgroundColor: "#d9d9d9",
              borderRadius: 10,
              overflow: "hidden",
              justifyContent: "center",
              alignItems: "center",
              padding: 16,
            }}
          >
            <CafeButtonBackground uri={s.banner} />
            <Copy style={{ fontWeight: "600" }}>{s.name}</Copy>
          </Pressable>
        ))}
      </Row>
      {!cafes.length && <Empty>No cafes are available yet.</Empty>}
    </Section>
  );
}
export function CafeMenu() {
  const { data, nav, storeId, setSelectedItem, cart } = useApp();
  const [filter, setFilter] = useState("All");
  const store = data.stores.find((s) => s.id === storeId);
  const menu = data.menu.filter((m) => m.storeId === storeId);
  const categories = ["All", ...new Set(menu.map((m) => m.category))];
  return (
    <Section>
      <CafeBanner
        uri={store?.banner}
        label={`${store?.name ?? "Cafe"} banner`}
      />
      <Copy style={{ fontSize: 20, fontWeight: "600" }}>
        {store?.name ?? "Cafe"}
      </Copy>
      {store?.address && (
        <Box style={{ gap: 0 }}>
          <Small>{store.address}</Small>
          <Link
            onPress={() =>
              void externalLink(
                `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(store.address)}`,
              )
            }
          >
            Locate on map
          </Link>
        </Box>
      )}
      <ScrollView
        horizontal
        accessibilityRole="tablist"
        accessibilityLabel="Menu categories"
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ gap: 12, paddingBottom: 4 }}
      >
        {categories.map((category) => (
          <Pressable
            key={category}
            accessibilityRole="tab"
            accessibilityLabel={category}
            accessibilityState={{ selected: filter === category }}
            onPress={() => setFilter(category)}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 16,
              paddingVertical: 12,
              borderWidth: 1,
              borderColor: "#2c2c2c",
              borderRadius: 8,
              justifyContent: "center",
              backgroundColor: filter === category ? "#000" : "#fff",
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Copy style={{ color: filter === category ? "#fff" : "#000" }}>
              {category}
            </Copy>
          </Pressable>
        ))}
      </ScrollView>
      {menu
        .filter((m) => filter === "All" || m.category === filter)
        .map((item) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Order ${item.subcategory}`}
            key={item.id}
            onPress={() => {
              setSelectedItem(item);
              nav("Menu item");
            }}
            style={{
              paddingVertical: 20,
              borderBottomWidth: 1,
              borderColor: "#d9d9d9",
              gap: 8,
            }}
          >
            <Row>
              <Copy style={{ flex: 1, fontWeight: "600" }}>
                {item.subcategory}
              </Copy>
              <Copy>＋</Copy>
            </Row>
          </Pressable>
        ))}
      {!menu.length && <Empty>The cafe is still preparing its menu.</Empty>}
      {cart.length > 0 && (
        <Btn onPress={() => nav(data.user ? "View cart" : "Sign up")}>
          View Cart ({cart.reduce((s, l) => s + l.quantity, 0)})
        </Btn>
      )}
    </Section>
  );
}
export function MenuItemScreen() {
  const {
    selectedItem: item,
    data,
    storeId,
    cart,
    setCart,
    nav,
    notice,
  } = useApp();
  const [choices, setChoices] = useState<CartLine["selections"]>({}),
    [quantity, setQuantity] = useState(1),
    [note, setNote] = useState("");
  if (!item) return <Empty>Select an item from the cafe menu.</Empty>;
  const selected = selectedVariations(item, choices);
  const total =
    selected.reduce((sum, variation) => sum + variation.amount, 0) * quantity;
  function add() {
    if (!hasRequiredVariation(item!, choices)) {
      notice(
        `Select a variation for ${item!.groups[0]?.name ?? "the first item group"}.`,
      );
      return;
    }
    setCart([
      ...cart,
      { itemId: item!.id, selections: choices, quantity, note },
    ]);
    nav("View cart");
  }
  return (
    <Section>
      <Copy style={{ fontSize: 24, fontWeight: "600" }}>
        {item.subcategory}
      </Copy>
      {item.groups.map((g, index) => (
        <MenuVariations
          key={g.id}
          group={g}
          required={index === 0}
          selection={choices[g.id]}
          currency={data.stores.find((s) => s.id === storeId)?.currency}
          onChange={(ids) =>
            setChoices((current) => ({ ...current, [g.id]: ids }))
          }
        />
      ))}
      <Field
        label="Note"
        placeholder="Anything we should know?"
        value={note}
        onChange={setNote}
        multiline
        maxLength={500}
      />
      <Box style={{ gap: 12, alignItems: "center" }}>
        <Copy style={{ textAlign: "center" }}>How many?</Copy>
        <Row style={{ justifyContent: "center" }}>
          <Btn
            label="Decrease quantity"
            circle
            outline
            disabled={quantity === 1}
            onPress={() => setQuantity(quantity - 1)}
          >
            −
          </Btn>
          <Copy accessibilityLabel="Quantity">{quantity}</Copy>
          <Btn
            label="Increase quantity"
            circle
            outline
            disabled={quantity === 99}
            onPress={() => setQuantity(quantity + 1)}
          >
            +
          </Btn>
        </Row>
      </Box>
      <Btn
        onPress={() => {
          if (!data.user) {
            notice("Sign in before adding items to your cart.");
            nav("Sign up");
            return;
          }
          add();
        }}
      >
        Add to cart
        {selected.length > 0 && (
          <>
            {" "}
            ·{" "}
            {money(total, data.stores.find((s) => s.id === storeId)?.currency)}
          </>
        )}
      </Btn>
      <Btn outline onPress={() => nav(cart.length ? "View cart" : "Cafe menu")}>
        View Cart ({cart.length})
      </Btn>
    </Section>
  );
}
export function Cart() {
  const {
    data,
    cart,
    setCart,
    storeId,
    nav,
    run,
    refresh,
    setLastOrder,
    notice,
  } = useApp();
  const [paymentChoice, setPaymentChoice] = useState<CartPaymentChoice | null>(
      null,
    ),
    [pending, setPending] = useState(""),
    [editIndex, setEditIndex] = useState<number | null>(null);
  const key = useRef(requestKey());
  const [nameChoice, setNameChoice] = useState<{
    userId: string;
    name: string;
  } | null>(null);
  const userId = data.user?.id ?? "";
  const orderName =
    nameChoice?.userId === userId
      ? nameChoice.name
      : isOrderName(data.user?.lastOrderName)
        ? data.user.lastOrderName
        : "";
  const [verifiedVoucher, setVerifiedVoucher] =
    useState<VerifiedVoucher | null>(null);
  const store = data.stores.find((s) => s.id === storeId);
  let total = 0;
  const onlinePayments = onlinePaymentsAvailable(data, store);
  const savedCards = cardsForCafe(data.cards, store, data.testingModeAvailable);
  const [cardChoice, setCardChoice] = useState("");
  const savedCard =
    savedCards.find((card) => card.id === cardChoice) ?? savedCards[0];
  const rows = cart.map((line, index) => {
    const item = data.menu.find((m) => m.id === line.itemId);
    const variants = item ? selectedVariations(item, line.selections) : [];
    const unit = variants.reduce((sum, v) => sum + v.amount, 0);
    total += unit * line.quantity;
    return { line, index, item, unit, variants };
  });
  const balance = cartVoucherBalance(
    data.vouchers,
    storeId,
    data.user?.email,
    pending,
    Date.now(),
    verifiedVoucher,
  );
  const allowCard = cardPaymentsAllowed(data.user);
  const preferredPayment = allowCard
    ? cartPaymentMethod(balance, storeId, paymentChoice)
    : balance > 0
      ? "voucher"
      : null;
  const selectedPayment =
    preferredPayment !== "voucher" &&
    (!onlinePayments ||
      !allowCard ||
      (preferredPayment === "card" && !savedCard))
      ? balance > 0
        ? "voucher"
        : null
      : preferredPayment;
  const useVoucher = selectedPayment === "voucher";
  const applied = useVoucher ? Math.min(total, balance) : 0;
  const remaining = total - applied;
  function selectPayment(method: CartPaymentMethod) {
    if (
      pending ||
      (method === "voucher" && balance <= 0) ||
      (method !== "voucher" && (!allowCard || !onlinePayments)) ||
      (method === "card" && !savedCard)
    )
      return;
    setPaymentChoice({ storeId, method });
    key.current = requestKey();
  }
  async function submit() {
    await run(async () => {
      if (!cart.length) throw new Error("Your cart is empty.");
      for (const { item, line } of rows)
        if (item && !hasRequiredVariation(item, line.selections))
          throw new Error(
            `Select a variation for ${item.groups[0]?.name ?? "the first item group"} in ${item.subcategory}.`,
          );
      if (!allowCard && remaining > 0)
        throw new Error(cardPaymentsDisabledMessage);
      if (
        remaining > 0 &&
        (selectedPayment === "card" || useVoucher) &&
        !savedCard
      )
        throw new Error(
          "Save a card in Payment method before choosing Card payment.",
        );
      if (!isOrderName(orderName))
        throw new Error(
          "Enter a name using letters and spaces (maximum 20 characters).",
        );
      const r = await api(
        "/checkout",
        {
          type: "order",
          orderName,
          storeId,
          lines: cart,
          useVouchers: useVoucher,
          ...(useVoucher && verifiedVoucher?.storeId === storeId
            ? { voucherCode: verifiedVoucher.code }
            : {}),
          payment:
            selectedPayment === "apple-pay" || selectedPayment === "google-pay"
              ? selectedPayment
              : "card",
          ...((selectedPayment === "card" || useVoucher) && savedCard
            ? { savedCardId: savedCard.id }
            : {}),
        },
        { "Idempotency-Key": key.current },
      );
      if (r.url) {
        setPending(r.checkoutId);
        await openLink(r.url);
      } else {
        setLastOrder(r.result);
        setCart([]);
        await refresh();
        nav("Payment successful");
      }
    });
  }
  async function check() {
    await run(async () => {
      const r = await api(`/checkout/${pending}`);
      if (r.status === "fulfilled") {
        setLastOrder(r.result);
        setCart([]);
        await refresh();
        nav("Payment successful");
      } else
        notice(
          "Your payment is still pending. Complete checkout or cancel it to release your vouchers.",
        );
    });
  }
  return (
    <Section>
      {!cart.length ? (
        <Empty>Your cart is empty.</Empty>
      ) : (
        <>
          <Box style={{ gap: 8 }}>
            <Field
              label="Name for the order"
              placeholder="Enter name"
              value={orderName}
              editable={!pending}
              maxLength={20}
              autoComplete="off"
              autoCapitalize="words"
              onChange={(value) => {
                setNameChoice({ userId, name: cleanOrderName(value) });
                key.current = requestKey();
              }}
            />
            <Small>Required. Letters and spaces, up to 20 characters.</Small>
          </Box>
          {rows.map(({ line, index, item, unit, variants }) => (
            <Box
              key={index}
              style={{
                paddingBottom: 20,
                borderBottomWidth: 1,
                borderColor: "#d9d9d9",
              }}
            >
              <Row>
                <Copy style={{ flex: 1, fontWeight: "600" }}>
                  {item?.subcategory ?? "Unavailable item"}
                </Copy>
                <Copy>{money(unit * line.quantity, store?.currency)}</Copy>
              </Row>
              <Small>{variants.map((v) => v!.name).join(", ")}</Small>
              {line.note && <Small>Note: {line.note}</Small>}
              <Link
                disabled={!!pending}
                onPress={() => setEditIndex(editIndex === index ? null : index)}
              >
                Modify item
              </Link>
              {editIndex === index && (
                <Box>
                  {item?.groups.map((g, groupIndex) => (
                    <MenuVariations
                      key={g.id}
                      group={g}
                      required={groupIndex === 0}
                      selection={line.selections[g.id]}
                      currency={store?.currency}
                      disabled={!!pending}
                      onChange={(ids) => {
                        key.current = requestKey();
                        setCart(
                          cart.map((x, i) =>
                            i === index
                              ? {
                                  ...x,
                                  selections: {
                                    ...x.selections,
                                    [g.id]: ids,
                                  },
                                }
                              : x,
                          ),
                        );
                      }}
                    />
                  ))}
                  <Field
                    label="Note"
                    value={line.note}
                    onChange={(note) => {
                      key.current = requestKey();
                      setCart(
                        cart.map((x, i) => (i === index ? { ...x, note } : x)),
                      );
                    }}
                    multiline
                    maxLength={500}
                  />
                </Box>
              )}
              <Row>
                <Btn
                  circle
                  outline
                  disabled={!!pending || line.quantity === 1}
                  label={`Decrease ${item?.subcategory} quantity`}
                  onPress={() => {
                    key.current = requestKey();
                    setCart(
                      cart.map((x, i) =>
                        i === index ? { ...x, quantity: x.quantity - 1 } : x,
                      ),
                    );
                  }}
                >
                  −
                </Btn>
                <Copy>{line.quantity}</Copy>
                <Btn
                  circle
                  outline
                  disabled={!!pending || line.quantity === 99}
                  label={`Increase ${item?.subcategory} quantity`}
                  onPress={() => {
                    key.current = requestKey();
                    setCart(
                      cart.map((x, i) =>
                        i === index ? { ...x, quantity: x.quantity + 1 } : x,
                      ),
                    );
                  }}
                >
                  +
                </Btn>
                <Link
                  disabled={!!pending}
                  onPress={() => {
                    key.current = requestKey();
                    setCart(cart.filter((_, i) => i !== index));
                  }}
                >
                  Remove
                </Link>
              </Row>
            </Box>
          ))}
          <Link disabled={!!pending} onPress={() => nav("Cafe menu")}>
            Add more items
          </Link>
          <VoucherCodeField
            key={storeId}
            storeId={storeId}
            initialVoucher={
              verifiedVoucher?.storeId === storeId ? verifiedVoucher : null
            }
            disabled={!!pending}
            onVerified={(voucher) => {
              setVerifiedVoucher(voucher);
              if (voucher) setPaymentChoice({ storeId, method: "voucher" });
              key.current = requestKey();
            }}
          />
          <Copy style={{ fontWeight: "600" }}>Payment method</Copy>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="Payment method"
          >
            <Choice
              selected={useVoucher}
              disabled={!!pending || balance <= 0}
              onPress={() => selectPayment("voucher")}
            >
              Voucher ({money(balance, store?.currency)})
            </Choice>
            <Choice
              selected={selectedPayment === "card"}
              disabled={
                !!pending || !allowCard || !onlinePayments || !savedCard
              }
              onPress={() => selectPayment("card")}
            >
              Card payment
            </Choice>
            <Choice
              selected={selectedPayment === "apple-pay"}
              disabled={
                !!pending ||
                !allowCard ||
                !onlinePayments ||
                store?.paymentProvider !== "square"
              }
              onPress={() => selectPayment("apple-pay")}
            >
              Apple Pay
            </Choice>
            <Choice
              selected={selectedPayment === "google-pay"}
              disabled={
                !!pending ||
                !allowCard ||
                !onlinePayments ||
                store?.paymentProvider !== "square"
              }
              onPress={() => selectPayment("google-pay")}
            >
              Google Pay
            </Choice>
          </View>
          {!onlinePayments && (
            <Small>
              Online payments are inactive for this cafe. Card, Apple Pay and
              Google Pay are unavailable.
            </Small>
          )}
          {!savedCard && (
            <Small>Save a card in Payment method to enable Card payment.</Small>
          )}
          {!!savedCards.length &&
            (selectedPayment === "card" || (useVoucher && remaining > 0)) && (
              <Select
                label="Saved card"
                value={savedCard.id}
                onChange={(value) => {
                  setCardChoice(value);
                  key.current = requestKey();
                }}
                options={savedCards.map((card) => ({
                  value: card.id,
                  label: `${card.brand.toUpperCase()} •••• ${card.last4}${card.provider === "testing" ? " · Test card" : ""}`,
                }))}
              />
            )}
          {!allowCard && <Small>{cardPaymentsDisabledMessage}</Small>}
          {useVoucher && applied > 0 && (
            <Small>
              Voucher credit applied: {money(applied, store?.currency)}. Voucher
              balance after this order:{" "}
              {money(balance - applied, store?.currency)}.
            </Small>
          )}
          <Row accessibilityLiveRegion="polite">
            <Copy style={{ flex: 1, fontWeight: "600" }}>
              {allowCard
                ? selectedPayment === "apple-pay"
                  ? "Remaining to pay by Apple Pay"
                  : selectedPayment === "google-pay"
                    ? "Remaining to pay by Google Pay"
                    : "Remaining to pay by card"
                : "Additional voucher balance needed"}
            </Copy>
            <Copy style={{ fontWeight: "600" }}>
              {money(remaining, store?.currency)}
            </Copy>
          </Row>
          {remaining > 0 && allowCard && (
            <>
              {useVoucher && (
                <Small>
                  The remaining balance requires a saved card and active online
                  payments.
                </Small>
              )}
              <Link disabled={!!pending} onPress={() => nav("Payment method")}>
                Add or manage saved cards
              </Link>
              <Small>
                {onlinePayments
                  ? "Available wallets and saved cards appear at secure checkout."
                  : "Card payments are not configured. An order can be placed using vouchers that cover the full total."}
              </Small>
            </>
          )}
          <Box>
            <Row>
              <Copy style={{ flex: 1 }}>Subtotal</Copy>
              <Copy>{money(total, store?.currency)}</Copy>
            </Row>
            {applied > 0 && (
              <Row>
                <Copy style={{ flex: 1 }}>Vouchers</Copy>
                <Copy>−{money(applied, store?.currency)}</Copy>
              </Row>
            )}
            <Row>
              <Copy style={{ flex: 1, fontWeight: "600" }}>Total to pay</Copy>
              <Copy style={{ fontWeight: "600" }}>
                {money(remaining, store?.currency)}
              </Copy>
            </Row>
          </Box>
          {pending ? (
            <>
              <Btn onPress={() => void check()}>Check payment status</Btn>
              <Btn
                outline
                onPress={() =>
                  void run(async () => {
                    await api("/checkout/cancel", { id: pending });
                    setPending("");
                    key.current = requestKey();
                    await refresh();
                  }, "Checkout cancelled.")
                }
              >
                Cancel checkout
              </Btn>
            </>
          ) : (
            <Btn
              disabled={
                !isOrderName(orderName) ||
                (remaining > 0 &&
                  (!onlinePayments ||
                    !allowCard ||
                    !selectedPayment ||
                    ((selectedPayment === "card" || useVoucher) && !savedCard)))
              }
              onPress={() => void submit()}
            >
              Submit Order
            </Btn>
          )}
        </>
      )}
    </Section>
  );
}
export function Success() {
  const { lastOrder: order, nav, data } = useApp();
  return (
    <Section>
      <Copy style={{ fontSize: 26, textAlign: "center", marginTop: 40 }}>
        ✓
      </Copy>
      <Copy style={{ fontWeight: "600", textAlign: "center", fontSize: 22 }}>
        Your order has been placed
      </Copy>
      <Copy style={{ textAlign: "center" }}>
        Your order will be ready shortly. Thank you.
      </Copy>
      {order && (
        <Box>
          <Copy>Name: {order.customer}</Copy>
          {order.lines.map((l, i) => (
            <Copy key={i}>
              {l.quantity} x {l.name} · {l.description}
            </Copy>
          ))}
          <Copy style={{ fontWeight: "600" }}>
            Total:{" "}
            {money(
              order.total,
              data.stores.find((s) => s.id === order.storeId)?.currency,
            )}
          </Copy>
          {order.voucherAmount > 0 && (
            <Small>Paid with vouchers: {money(order.voucherAmount)}</Small>
          )}
          <Small>Order #{order.id.slice(0, 8)}</Small>
        </Box>
      )}
      <Btn onPress={() => nav("My Cafe")}>Back to My Cafe</Btn>
      <Btn outline onPress={() => nav("Order history")}>
        Order history
      </Btn>
    </Section>
  );
}
