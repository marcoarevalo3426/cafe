import React, { useRef, useState, useEffect } from "react";
import { View, Pressable, ScrollView, Image } from "react-native";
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
  Dialog,
  ErrorText,
  Asset,
} from "./ui";
import { useApp } from "./context";
import {
  money,
  emailValid,
  type CartLine,
  type VerifiedVoucher,
  type Store,
} from "./types";
import { VoucherCodeField } from "./VoucherCodeField";
import { cleanOrderName, isOrderName } from "./order-name";
import { MenuVariations } from "./MenuVariations";
import CafeBanner, { CafeCardContent } from "./CafeBanner";
import { selectedVariations, hasRequiredVariation } from "./menu-selections";
import {
  cardPaymentsAllowed,
  cardPaymentsDisabledMessage,
} from "./payment-policy";
import { api, requestKey, setSession } from "./api";
import { externalLink, openLink, currentLocation } from "./platform";
import { onlinePaymentsAvailable, cardsForCafe } from "./online-payments";
import {
  cartVoucherBalance,
  cartPaymentMethod,
  cartCardOptionAvailable,
  type CartPaymentChoice,
  type CartPaymentMethod,
} from "./cart-payment";
import { searchCafes, type Coordinates } from "./cafe-search";
import PaymentFrame from "./PaymentFrame";
import AccountInvitation from "./AccountInvitation";
import CoffeeRewards from "./CoffeeRewards";
import AppLogo from "./AppLogo";
import { cafePlan, normalizeTier } from "./tiers";
import InfoIcon from "./InfoIcon";
import { coffeeRewardDiscount, isCoffeeItem } from "./coffee-rewards";
import { useCafeMenu } from "./useCafeMenu";
import { MenuImage, MenuImageProvider } from "./MenuImages";
import { appIsVisible, apiBase } from "./platform";

function CafeMapButton({ store }: { store: Pick<Store, "name" | "address"> }) {
  if (!store.address.trim()) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View ${store.name} location on map`}
      onPress={() =>
        void externalLink(
          `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(store.address)}`,
        )
      }
      style={{
        minWidth: 44,
        minHeight: 44,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <InfoIcon />
    </Pressable>
  );
}

export function MyCafe() {
  const { data, nav, setStoreId } = useApp();
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState<Coordinates>();
  const [locations, setLocations] = useState<(Coordinates & { id: string })[]>(
    [],
  );
  const [locationStatus, setLocationStatus] = useState(
    "Finding cafes near you…",
  );
  useEffect(() => {
    let active = true;
    void currentLocation()
      .then(async (coordinates) => {
        if (!active) return;
        setPosition(coordinates);
        const mapped =
          await api<(Coordinates & { id: string })[]>("/cafes/locations");
        if (active) {
          setLocations(mapped);
          setLocationStatus(
            mapped.length ? "" : "Search all cafes by name or suburb.",
          );
        }
      })
      .catch((error) => {
        if (active) setLocationStatus(error.message);
      });
    return () => {
      active = false;
    };
  }, []);
  const cafes = searchCafes(data.stores, query, position, locations);
  return (
    <Section>
      <Field
        label="Find a cafe"
        placeholder="Search cafe name, address or suburb"
        value={query}
        onChange={setQuery}
        autoComplete="off"
      />
      {!!locationStatus && (
        <Small accessibilityLiveRegion="polite">{locationStatus}</Small>
      )}
      <Row style={{ flexWrap: "wrap", gap: 16, alignItems: "stretch" }}>
        {cafes.map(({ store: s, distance }) => (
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
              backgroundColor: "rgba(217, 217, 217, 0.5)",
              borderRadius: 10,
              overflow: "hidden",
              justifyContent: "center",
              alignItems: "stretch",
            }}
          >
            <CafeCardContent uri={s.banner} name={s.name} distance={distance} />
          </Pressable>
        ))}
      </Row>
      {!cafes.length && (
        <Empty>
          {query
            ? "No cafes match your search."
            : "No cafes are available yet."}
        </Empty>
      )}
    </Section>
  );
}
export function CafeMenu() {
  const { data, nav, storeId, setSelectedItem, cart } = useApp();
  const [filter, setFilter] = useState("All");
  const menuState = useCafeMenu(storeId);
  const store = data.stores.find((s) => s.id === storeId);
  const plan = cafePlan(store, data.tierPlans);
  const menuLogo =
    (plan.brandedLogo && store?.logo) ||
    (normalizeTier(store?.tier) !== "basic" ? data.appLogo : undefined);
  const menu = data.menu.filter((m) => m.storeId === storeId);
  const categories = ["All", ...new Set(menu.map((m) => m.category))];
  if (menuState.loading)
    return (
      <Section>
        <Small>Loading menu…</Small>
      </Section>
    );
  if (menuState.error)
    return (
      <Section>
        <ErrorText>{menuState.error}</ErrorText>
        <Btn onPress={menuState.retry}>Try again</Btn>
      </Section>
    );
  return (
    <MenuImageProvider
      urls={menu
        .filter((m) => filter === "All" || m.category === filter)
        .map((m) => m.image)
        .filter((url): url is string => !!url)}
    >
      <Section>
        <CafeBanner
          uri={store?.banner}
          label={`${store?.name ?? "Cafe"} banner`}
        />
        <Row>
          {!!menuLogo && (
            <AppLogo
              uri={menuLogo}
              label={`${store?.name ?? "Cafe"} logo`}
              maxWidth={120}
            />
          )}
          <Copy style={{ flex: 1, fontSize: 20, fontWeight: "600" }}>
            {store?.name ?? "Cafe"}
          </Copy>
          {store && <CafeMapButton store={store} />}
        </Row>
        <CoffeeRewards storeId={storeId} />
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
                paddingBottom: 20,
                borderBottomWidth: 1,
                borderColor: "#d9d9d9",
                gap: 8,
              }}
            >
              <Row>
                {plan.menuImages && !!item.image && (
                  <MenuImage uri={item.image} label={item.subcategory} />
                )}
                <Copy style={{ flex: 1, fontWeight: "600" }}>
                  {item.subcategory}
                </Copy>
                <Copy>＋</Copy>
              </Row>
            </Pressable>
          ))}
        {!menu.length && <Empty>The cafe is still preparing its menu.</Empty>}
        {cart.length > 0 && (
          <Btn onPress={() => nav("View cart")}>
            View Cart ({cart.reduce((s, l) => s + l.quantity, 0)})
          </Btn>
        )}
      </Section>
    </MenuImageProvider>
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
      {cafePlan(
        data.stores.find((store) => store.id === storeId),
        data.tierPlans,
      ).menuImages &&
        !!item.image && (
          <Image
            source={{
              uri: item.image.startsWith("/")
                ? apiBase + item.image
                : item.image,
            }}
            accessibilityLabel={item.subcategory}
            style={{ width: "100%", height: 220, borderRadius: 8 }}
            resizeMode="cover"
          />
        )}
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
      <Btn onPress={add}>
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
    goBack,
    run,
    refresh,
    setLastOrder,
    notice,
  } = useApp();
  const menuState = useCafeMenu(storeId);
  const [paymentChoice, setPaymentChoice] = useState<CartPaymentChoice | null>(
      null,
    ),
    [pending, setPending] = useState(""),
    [editIndex, setEditIndex] = useState<number | null>(null);
  const guest = !data.user;
  const [guestEmail, setGuestEmail] = useState(data.guestEmail ?? "");
  const [cardModal, setCardModal] = useState(false);
  const [cardUrl, setCardUrl] = useState("");
  const [pendingRewardAmount, setPendingRewardAmount] = useState(0);
  const key = useRef(requestKey());
  const [nameChoice, setNameChoice] = useState<{
    userId: string;
    name: string;
  } | null>(null);
  const userId = data.user?.id ?? "";
  const [phoneChoice, setPhoneChoice] = useState<{
    userId: string;
    phone: string;
  } | null>(null);
  const customerPhone =
    phoneChoice?.userId === userId
      ? phoneChoice.phone
      : (data.user?.phone ?? "");
  const orderName =
    nameChoice?.userId === userId
      ? nameChoice.name
      : isOrderName(data.user?.lastOrderName)
        ? data.user.lastOrderName
        : "";
  const [verifiedVoucher, setVerifiedVoucher] =
    useState<VerifiedVoucher | null>(null);
  const store = data.stores.find((s) => s.id === storeId);
  let subtotal = 0;
  const onlinePayments = onlinePaymentsAvailable(data, store);
  const savedCards = cardsForCafe(data.cards, store, data.testingModeAvailable);
  const [cardChoice, setCardChoice] = useState("");
  const savedCard =
    savedCards.find((card) => card.id === cardChoice) ?? savedCards[0];
  const rows = cart.map((line, index) => {
    const item = data.menu.find((m) => m.id === line.itemId);
    const variants = item ? selectedVariations(item, line.selections) : [];
    const unit = variants.reduce((sum, v) => sum + v.amount, 0);
    subtotal += unit * line.quantity;
    return { line, index, item, unit, variants };
  });
  const rewards =
    data.user?.role === "customer"
      ? data.coffeeRewards?.find((p) => p.storeId === storeId)
      : undefined;
  const calculatedRewardAmount = coffeeRewardDiscount(
    rows.map(({ line, item, unit }) => ({
      unitAmount: unit,
      quantity: line.quantity,
      coffeeEligible: isCoffeeItem(item),
    })),
    rewards?.available ?? 0,
  );
  const balance = cartVoucherBalance(
    data.vouchers,
    storeId,
    data.user?.email,
    pending,
    Date.now(),
    verifiedVoucher,
  );
  const allowCard = cardPaymentsAllowed(data.user);
  const cardOptionAvailable = cartCardOptionAvailable(
    data.user,
    !!savedCard,
    onlinePayments,
  );
  const preferredPayment = cartPaymentMethod(
    balance,
    storeId,
    paymentChoice,
    pending ? pendingRewardAmount : calculatedRewardAmount,
  );
  const selectedPayment =
    preferredPayment !== "voucher" &&
    preferredPayment !== "coffee-reward" &&
    ((preferredPayment === "card" ? !cardOptionAvailable : !onlinePayments) ||
      !allowCard ||
      ((preferredPayment === "apple-pay" ||
        preferredPayment === "google-pay") &&
        store?.paymentProvider !== "square"))
      ? null
      : preferredPayment;
  const useCoffeeReward = selectedPayment === "coffee-reward";
  const rewardAmount = pending
    ? pendingRewardAmount
    : useCoffeeReward
      ? calculatedRewardAmount
      : 0;
  const total = subtotal - rewardAmount;
  const showCoffeeReward =
    (rewards?.available ?? 0) > 0 || (!!pending && pendingRewardAmount > 0);
  const useVoucher = selectedPayment === "voucher";
  const applied = useVoucher ? Math.min(total, balance) : 0;
  const remaining = total - applied;
  function selectPayment(method: CartPaymentMethod) {
    if (
      pending ||
      (method === "coffee-reward" && calculatedRewardAmount <= 0) ||
      (method === "voucher" && balance <= 0) ||
      (method !== "voucher" &&
        method !== "coffee-reward" &&
        method !== "card" &&
        (!allowCard || !onlinePayments)) ||
      (method === "card" && !cardOptionAvailable)
    )
      return;
    setPaymentChoice({ storeId, method });
    key.current = requestKey();
    if (method === "card") {
      setCardModal(true);
    }
  }
  async function submit(forceCard = false) {
    await run(async () => {
      if (!cart.length) throw new Error("Your cart is empty.");
      for (const { item, line } of rows)
        if (item && !hasRequiredVariation(item, line.selections))
          throw new Error(
            `Select a variation for ${item.groups[0]?.name ?? "the first item group"} in ${item.subcategory}.`,
          );
      const payingWithVoucher = !forceCard && useVoucher;
      const amountDue = forceCard ? total : remaining;
      const method = forceCard ? "card" : selectedPayment;
      if (!method) throw new Error("Choose a payment method.");
      if (!allowCard && amountDue > 0)
        throw new Error(cardPaymentsDisabledMessage);
      if (amountDue > 0 && !onlinePayments)
        throw new Error(
          "This cafe has not enabled online payments yet. Use vouchers that cover the full order or try again once payments are enabled.",
        );
      if (
        !guest &&
        amountDue > 0 &&
        (method === "card" || payingWithVoucher || useCoffeeReward) &&
        !savedCard
      )
        throw new Error(
          "Save a card in Payment method before choosing Card payment.",
        );
      if (!isOrderName(orderName))
        throw new Error(
          "Enter a name using letters and spaces (maximum 20 characters).",
        );
      if (guest) {
        if (!emailValid(guestEmail.trim()))
          throw new Error("Enter a valid email address for your receipt.");
        const session = await api("/guest/start", { email: guestEmail });
        if (session.token) await setSession(session.token);
      }
      const r = await api(
        "/checkout",
        {
          type: "order",
          useCoffeeReward: !forceCard && useCoffeeReward,
          orderName,
          customerPhone,
          storeId,
          lines: cart,
          useVouchers: payingWithVoucher,
          ...(payingWithVoucher && verifiedVoucher?.storeId === storeId
            ? { voucherCode: verifiedVoucher.code }
            : {}),
          payment:
            method === "apple-pay" || method === "google-pay" ? method : "card",
          ...((selectedPayment === "card" || useVoucher || useCoffeeReward) &&
          savedCard
            ? { savedCardId: savedCard.id }
            : {}),
        },
        { "Idempotency-Key": key.current },
      );
      if (r.url) {
        setPendingRewardAmount(r.coffeeRewardAmount ?? 0);
        setPending(r.checkoutId);
        if (r.embedded) {
          setCardUrl(r.url);
          setCardModal(true);
        } else await openLink(r.url);
      } else {
        setCardModal(false);
        setLastOrder(r.result);
        setCart([]);
        await refresh();
        nav("Payment successful");
      }
    });
  }
  async function check(quiet = false, active = () => true) {
    const update = async () => {
      const r = await api(`/checkout/${pending}`);
      if (!active()) return;
      if (r.status === "fulfilled") {
        setCardModal(false);
        setLastOrder(r.result);
        setCart([]);
        await refresh();
        nav("Payment successful");
      } else if (r.status === "cancelled") {
        setPending("");
        setCardUrl("");
        setCardModal(false);
        key.current = requestKey();
        await refresh();
      } else if (!quiet)
        notice(
          "Your payment is still pending. Complete checkout or cancel it to release your vouchers.",
        );
    };
    if (quiet) {
      try {
        await update();
      } catch {
        // A temporary network failure should not interrupt secure checkout.
        // Poll again; the user can still reopen or cancel their payment.
      }
    } else await run(update);
  }
  const checkLatest = useRef(check);
  checkLatest.current = check;
  useEffect(() => {
    if (!pending) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (appIsVisible()) await checkLatest.current(true, () => active);
      if (active) timer = setTimeout(() => void poll(), 12000);
    };
    timer = setTimeout(() => void poll(), 12000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pending]);
  if (menuState.loading)
    return (
      <Section>
        <Small>Loading cart…</Small>
      </Section>
    );
  if (menuState.error)
    return (
      <Section>
        <ErrorText>{menuState.error}</ErrorText>
        <Btn onPress={menuState.retry}>Try again</Btn>
      </Section>
    );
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
            <Field
              label="Mobile number (optional)"
              value={customerPhone}
              maxLength={40}
              editable={!pending}
              keyboardType="phone-pad"
              autoComplete="tel"
              onChange={(phone) => {
                setPhoneChoice({ userId, phone });
                key.current = requestKey();
              }}
            />
          </Box>
          {guest && (
            <Box style={{ gap: 8 }}>
              <Field
                label="Email for your receipt"
                placeholder="you@example.com"
                value={guestEmail}
                editable={!pending}
                onChange={(value) => {
                  setGuestEmail(value);
                  key.current = requestKey();
                }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
              />
            </Box>
          )}
          {rows.map(({ line, index, item, unit, variants }) => (
            <Box
              key={index}
              style={{
                paddingBottom: 20,
                borderBottomWidth: 1,
                borderColor: "#d9d9d9",
              }}
            >
              <Box style={{ gap: 4 }}>
                <Row>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Modify ${item?.subcategory ?? "item"}`}
                    accessibilityState={{ expanded: editIndex === index }}
                    disabled={!!pending || !item}
                    onPress={() =>
                      setEditIndex(editIndex === index ? null : index)
                    }
                    style={{
                      flex: 1,
                      minWidth: 0,
                      minHeight: 44,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      opacity: pending || !item ? 0.35 : 1,
                    }}
                  >
                    <Copy style={{ flexShrink: 1, fontWeight: "600" }}>
                      {item?.subcategory ?? "Unavailable item"}
                    </Copy>
                    <View
                      style={{
                        minWidth: 20,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Asset
                        name="16-371-imgImage2.png"
                        width={7.5}
                        height={7.5}
                        style={{ opacity: 0.5 }}
                      />
                    </View>
                  </Pressable>
                  <Copy>{money(unit * line.quantity, store?.currency)}</Copy>
                </Row>
                <Small style={{ fontSize: 14, paddingBottom: 10 }}>
                  {variants.map((v) => v!.name).join(", ")}
                </Small>
              </Box>
              {line.note && <Small>Note: {line.note}</Small>}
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
              <Row style={{ flexWrap: "wrap" }}>
                <Btn
                  circle
                  outline
                  disabled={!!pending}
                  label={`Decrease ${item?.subcategory} quantity`}
                  onPress={() => {
                    key.current = requestKey();
                    const nextCart =
                      line.quantity <= 1
                        ? cart.filter((_, i) => i !== index)
                        : cart.map((x, i) =>
                            i === index
                              ? { ...x, quantity: x.quantity - 1 }
                              : x,
                          );
                    setCart(nextCart);
                    if (line.quantity <= 1) {
                      setEditIndex((current) =>
                        current === index
                          ? null
                          : current !== null && current > index
                            ? current - 1
                            : current,
                      );
                      if (!nextCart.length && !goBack()) nav("Cafe menu");
                    }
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
              </Row>
            </Box>
          ))}
          <VoucherCodeField
            key={storeId}
            storeId={storeId}
            initialVoucher={
              verifiedVoucher?.storeId === storeId ? verifiedVoucher : null
            }
            disabled={!!pending}
            onVerified={(voucher) => {
              setVerifiedVoucher(voucher);
              key.current = requestKey();
            }}
          />
          <Copy style={{ fontWeight: "600" }}>Payment method</Copy>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="Payment method"
          >
            {showCoffeeReward && (
              <Choice
                selected={useCoffeeReward}
                disabled={!!pending || calculatedRewardAmount <= 0}
                onPress={() => selectPayment("coffee-reward")}
              >
                Use FREE coffee reward
              </Choice>
            )}
            <Choice
              selected={useVoucher}
              disabled={!!pending || balance <= 0}
              onPress={() => selectPayment("voucher")}
            >
              Voucher ({money(balance, store?.currency)})
            </Choice>
            <Choice
              selected={selectedPayment === "card"}
              disabled={!!pending || !cardOptionAvailable}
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
          {showCoffeeReward && !pending && calculatedRewardAmount <= 0 && (
            <Small>
              Add a coffee to your cart to use your free coffee reward.
            </Small>
          )}
          {!onlinePayments && (
            <Small>
              This cafe has not enabled online payments. Card checkout, Apple
              Pay and Google Pay will be available once payments are activated.
            </Small>
          )}
          {!guest && !savedCard && (
            <Small>Save a card in Payment method to enable Card payment.</Small>
          )}
          {!!savedCards.length &&
            !guest &&
            (useVoucher || useCoffeeReward) &&
            remaining > 0 && (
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
              {!selectedPayment
                ? "Amount to pay"
                : allowCard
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
              {(useVoucher || useCoffeeReward) && (
                <Small>
                  {guest
                    ? "Enter card details securely to pay the remaining balance."
                    : "The remaining balance requires a saved card and active online payments."}
                </Small>
              )}
              {!guest && (
                <Link
                  disabled={!!pending}
                  onPress={() => nav("Payment method")}
                >
                  Add or manage saved cards
                </Link>
              )}
              <Small>
                {onlinePayments
                  ? guest
                    ? "Enter your payment details at secure checkout. No card is saved."
                    : "Available wallets and saved cards appear at secure checkout."
                  : "Card payments are not configured. An order can be placed using vouchers that cover the full total."}
              </Small>
            </>
          )}
          <Box>
            <Row>
              <Copy style={{ flex: 1 }}>Subtotal</Copy>
              <Copy>{money(subtotal, store?.currency)}</Copy>
            </Row>
            {rewardAmount > 0 && (
              <>
                <Row>
                  <Copy style={{ flex: 1 }}>Free coffee reward</Copy>
                  <Copy>−{money(rewardAmount, store?.currency)}</Copy>
                </Row>
                <Small>
                  Your free coffee reward is applied to the lowest priced coffee
                  in this order.
                </Small>
              </>
            )}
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
              {!!cardUrl && (
                <Btn onPress={() => setCardModal(true)}>
                  Open secure payment
                </Btn>
              )}
              <Small>Your order updates automatically after payment.</Small>
              <Btn
                outline
                onPress={() =>
                  void run(async () => {
                    await api("/checkout/cancel", { id: pending });
                    setPending("");
                    setCardUrl("");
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
                !selectedPayment ||
                !isOrderName(orderName) ||
                (guest && !emailValid(guestEmail.trim())) ||
                (remaining > 0 &&
                  (!onlinePayments ||
                    !allowCard ||
                    !selectedPayment ||
                    ((selectedPayment === "card" ||
                      useVoucher ||
                      useCoffeeReward) &&
                      !guest &&
                      !savedCard)))
              }
              onPress={() =>
                selectedPayment === "card" ? setCardModal(true) : void submit()
              }
            >
              Submit Order
            </Btn>
          )}
        </>
      )}
      <Dialog
        visible={cardModal}
        title={
          selectedPayment === "apple-pay"
            ? "Apple Pay"
            : selectedPayment === "google-pay"
              ? "Google Pay"
              : "Secure card payment"
        }
        onClose={() => setCardModal(false)}
      >
        {cardUrl ? (
          <PaymentFrame
            url={cardUrl}
            checkoutId={pending}
            onComplete={() => void check()}
          />
        ) : (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ gap: 16 }}
          >
            <Copy>
              {guest
                ? "Enter your order details, then add your card securely with the cafe's payment provider."
                : "Review your order details and saved card, then continue to secure payment."}
            </Copy>
            <Field
              label="Name for the order"
              value={orderName}
              maxLength={20}
              onChange={(value) => {
                setNameChoice({ userId, name: cleanOrderName(value) });
                key.current = requestKey();
              }}
            />
            <Field
              label="Mobile number (optional)"
              value={customerPhone}
              maxLength={40}
              keyboardType="phone-pad"
              autoComplete="tel"
              onChange={(phone) => {
                setPhoneChoice({ userId, phone });
                key.current = requestKey();
              }}
            />
            {guest ? (
              <Field
                label="Email for your receipt"
                value={guestEmail}
                onChange={(value) => {
                  setGuestEmail(value);
                  key.current = requestKey();
                }}
                keyboardType="email-address"
                autoCapitalize="none"
              />
            ) : (
              <>
                <Small>Receipt email: {data.user?.email}</Small>
                {!!savedCard && (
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
              </>
            )}
            <Small>
              {guest
                ? "Your card is used for this order and won't be saved to an account."
                : "Your saved card is processed securely by the cafe's payment provider."}
            </Small>
            {!onlinePayments && (
              <Small>
                This cafe has not enabled online payments yet. You can continue
                to secure payment once they are activated.
              </Small>
            )}
            <Btn
              disabled={
                !isOrderName(orderName) ||
                (guest && !emailValid(guestEmail.trim())) ||
                (!guest && !savedCard) ||
                !allowCard ||
                !onlinePayments
              }
              onPress={() => {
                setCardModal(false);
                void submit(true);
              }}
            >
              {guest ? "Enter card details" : "Continue to secure payment"} ·{" "}
              {money(total, store?.currency)}
            </Btn>
          </ScrollView>
        )}
      </Dialog>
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
        <Box style={{ alignItems: "center" }}>
          <Copy style={{ textAlign: "center" }}>Name: {order.customer}</Copy>
          {order.lines.map((l, i) => (
            <Copy key={i} style={{ textAlign: "center", maxWidth: "100%" }}>
              {l.quantity} x {l.name} · {l.description}
            </Copy>
          ))}
          <Copy style={{ fontWeight: "600", textAlign: "center" }}>
            Total:{" "}
            {money(
              order.total,
              data.stores.find((s) => s.id === order.storeId)?.currency,
            )}
          </Copy>
          {!!order.coffeeRewardAmount && (
            <Small style={{ textAlign: "center" }}>
              Free coffee reward:{" "}
              {money(
                order.coffeeRewardAmount,
                data.stores.find((store) => store.id === order.storeId)
                  ?.currency,
              )}
            </Small>
          )}
          {order.voucherAmount > 0 && (
            <Small style={{ textAlign: "center" }}>
              Paid with vouchers:{" "}
              {money(
                order.voucherAmount,
                data.stores.find((store) => store.id === order.storeId)
                  ?.currency,
              )}
            </Small>
          )}
          <Small style={{ textAlign: "center" }}>
            Order #{order.orderNumber ?? "—"}
          </Small>
        </Box>
      )}
      <Btn onPress={() => nav("My Local Cafe")}>Back to My Local Cafe</Btn>
      {data.user ? (
        <Btn outline onPress={() => nav("Order history")}>
          Order history
        </Btn>
      ) : (
        <AccountInvitation heading="For best experience, create an account with us." />
      )}
    </Section>
  );
}

export function AccountCreated() {
  const { data, nav } = useApp();
  return (
    <Section style={{ alignItems: "center", paddingVertical: 40, gap: 24 }}>
      <Box
        style={{
          width: 80,
          height: 80,
          borderRadius: 40,
          backgroundColor: "#e8f1e9",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Copy style={{ fontSize: 38, color: "#27623b" }}>✓</Copy>
      </Box>
      <Copy style={{ fontSize: 28, fontWeight: "700", textAlign: "center" }}>
        You're part of the cafe crowd
      </Copy>
      <Copy style={{ textAlign: "center" }}>
        Your account is ready. Your purchases are safely saved, and your next
        coffee is only a few taps away.
      </Copy>
      <Small style={{ textAlign: "center" }}>
        Sign in with {data.user?.email} and your new password next time.
      </Small>
      <Box style={{ width: "100%", gap: 12 }}>
        <Btn onPress={() => nav("My Local Cafe")}>Explore cafes</Btn>
        <Btn outline onPress={() => nav("Buy Vouchers")}>
          Buy Vouchers
        </Btn>
        <Link onPress={() => nav("Profile")}>View my profile</Link>
      </Box>
    </Section>
  );
}
