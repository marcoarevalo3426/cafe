import React, { useState, useRef } from "react";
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
  Check,
  Choice,
  Dialog,
  Empty,
  Link,
  Asset,
  Line,
} from "./ui";
import { useApp } from "./context";
import { api, requestKey, setSession } from "./api";
import {
  money,
  emailValid,
  validity,
  type Voucher,
  type PendingVoucherPurchase,
} from "./types";
import { openLink } from "./platform";
import AccountInvitation from "./AccountInvitation";
import PaymentFrame from "./PaymentFrame";
import { cardPaymentsAllowed } from "./payment-policy";
import { onlinePaymentsAvailable, cardsForCafe } from "./online-payments";
import { searchCafes } from "./cafe-search";
type VoucherPaymentMethod = "card" | "apple-pay" | "google-pay" | "cash";
export function Vouchers() {
  const { data, nav, run, refresh, reviewVoucherPurchase } = useApp();
  const role = data.user?.role;
  const [selected, setSelected] = useState<string[]>([]),
    [direction, setDirection] = useState(1),
    [share, setShare] = useState<Voucher | null>(null),
    [assign, setAssign] = useState<Voucher | null>(null),
    [assignmentEmail, setAssignmentEmail] = useState(""),
    [address, setAddress] = useState(""),
    [confirm, setConfirm] = useState(false);
  const owner = role === "owner" || role === "admin";
  const showVoucherCode = role !== "owner";
  const showAssign = role === "admin";
  const vouchers = [...data.vouchers].sort(
    (a, b) => (a.balance - b.balance) * direction,
  );
  const columnStyle = { flex: 1, minWidth: 0 };
  const columnCount = owner ? (showAssign ? 7 : 5) : 4;
  const compactOwnerColumns = role === "owner";
  const numberColumnWidth = Math.max(
    22,
    String(vouchers.length).length * 10 + 8,
  );
  const valueColumnWidth = vouchers.reduce(
    (width, voucher) =>
      Math.max(
        width,
        money(
          voucher.balance,
          data.stores.find((store) => store.id === voucher.storeId)?.currency,
        ).length *
          8 +
          12,
      ),
    64,
  );
  const voucherColumnWidth = vouchers.reduce(
    (width, voucher) => Math.max(width, voucher.code.length * 8 + 12),
    64,
  );
  const validColumnWidth = vouchers.reduce(
    (width, voucher) =>
      Math.max(width, validity(voucher.expiresAt).length * 8 + 12),
    52,
  );
  const numberColumnStyle = owner ? { width: numberColumnWidth } : columnStyle;
  const voucherColumnStyle =
    role === "admin" ? { width: voucherColumnWidth } : columnStyle;
  const valueColumnStyle = owner ? { width: valueColumnWidth } : columnStyle;
  const validColumnStyle = owner
    ? { width: role === "admin" ? validColumnWidth : 60 }
    : columnStyle;
  const emailColumnStyle = compactOwnerColumns
    ? { flex: 1, minWidth: 180 }
    : columnStyle;
  const actionColumnStyle = compactOwnerColumns ? { width: 60 } : columnStyle;
  function toggle(id: string) {
    setSelected(
      selected.includes(id)
        ? selected.filter((x) => x !== id)
        : [...selected, id],
    );
  }
  return (
    <Box style={{ gap: 0 }}>
      {(owner || role === "customer") && (
        <Section>
          <Btn
            outline
            style={{ alignSelf: "center", borderRadius: 28 }}
            onPress={() => nav(owner ? "Generate vouchers" : "Buy Vouchers")}
          >
            {owner ? "Generate Vouchers" : "Buy Vouchers"}
          </Btn>
        </Section>
      )}
      <Line />
      {!!data.pendingVoucherPurchases?.length && role !== "owner" && (
        <Section>
          <Copy style={{ fontWeight: "700" }}>Awaiting cash payment</Copy>
          {data.pendingVoucherPurchases.map((purchase) => (
            <Box
              key={purchase.id}
              style={{
                padding: 20,
                borderWidth: 1,
                borderColor: "#b3b3b3",
                borderRadius: 10,
              }}
            >
              <Copy>
                {purchase.quantity} x vouchers worth{" "}
                {money(purchase.amount, purchase.currency)} each
              </Copy>
              <Copy>Total: {money(purchase.total, purchase.currency)}</Copy>
              <Small>
                {
                  data.stores.find((store) => store.id === purchase.storeId)
                    ?.name
                }{" "}
                · {purchase.email}
              </Small>
              {role === "admin" ? (
                <Btn outline onPress={() => reviewVoucherPurchase(purchase)}>
                  Review voucher order
                </Btn>
              ) : (
                <>
                  <Small>
                    Pay cash in store. Your vouchers will be available after the
                    cafe confirms payment.
                  </Small>
                  <Btn
                    outline
                    onPress={() =>
                      void run(async () => {
                        await api("/checkout/cancel", { id: purchase.id });
                        await refresh();
                      }, "Voucher purchase cancelled.")
                    }
                  >
                    Cancel purchase
                  </Btn>
                </>
              )}
            </Box>
          ))}
        </Section>
      )}
      <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
        <Box
          style={{
            flex: 1,
            gap: 0,
            minWidth: compactOwnerColumns
              ? numberColumnWidth + valueColumnWidth + 60 + 180 + 60 + 32 + 24
              : role === "admin"
                ? numberColumnWidth +
                  voucherColumnWidth +
                  valueColumnWidth +
                  validColumnWidth +
                  3 * 120 +
                  32 +
                  36
                : columnCount * (owner ? 120 : 90) + 32 + (columnCount - 1) * 6,
          }}
        >
          <Row style={{ paddingHorizontal: 16, minHeight: 56, gap: 6 }}>
            {owner && (
              <Copy style={{ ...numberColumnStyle, fontSize: 14 }}>#</Copy>
            )}
            {showVoucherCode && (
              <Copy style={{ ...voucherColumnStyle, fontSize: 14 }}>
                Voucher
              </Copy>
            )}
            {owner && (
              <Copy style={{ ...emailColumnStyle, fontSize: 14 }}>
                Email address
              </Copy>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sort vouchers by value"
              onPress={() => setDirection((current) => -current)}
              style={{
                ...valueColumnStyle,
                minHeight: 44,
                justifyContent: "center",
              }}
            >
              <Row style={{ gap: 2 }}>
                <Copy style={{ fontSize: 14 }}>Value</Copy>
                {owner && (
                  <Asset
                    name="16-396-imgArrowDropDown.svg"
                    width={18}
                    height={18}
                  />
                )}
              </Row>
            </Pressable>
            <View
              style={{
                ...validColumnStyle,
                minHeight: 44,
                justifyContent: "center",
              }}
            >
              <Copy style={{ fontSize: 14 }}>Valid</Copy>
            </View>
            {showAssign && (
              <Copy
                style={{ ...columnStyle, fontSize: 14, textAlign: "center" }}
              >
                Assign
              </Copy>
            )}
            <Copy
              style={{
                ...actionColumnStyle,
                fontSize: 14,
                textAlign: "center",
              }}
            >
              {owner ? "Delete" : ""}
            </Copy>
          </Row>
          <Line />
          {!vouchers.length && <Empty>No valid vouchers yet.</Empty>}
          {vouchers.map((v, i) => (
            <Row
              key={v.id}
              style={{
                paddingHorizontal: 16,
                paddingVertical: 12,
                minHeight: 58,
                gap: 6,
              }}
            >
              {owner && (
                <Copy style={{ ...numberColumnStyle, fontSize: 16 }}>
                  {i + 1}
                </Copy>
              )}
              {showVoucherCode && (
                <Copy
                  selectable
                  style={{ ...voucherColumnStyle, fontSize: 13 }}
                >
                  {v.code}
                </Copy>
              )}
              {owner && (
                <Copy selectable style={{ ...emailColumnStyle, fontSize: 13 }}>
                  {v.email || "Unassigned"}
                </Copy>
              )}
              <Copy style={{ ...valueColumnStyle, fontSize: 14 }}>
                {money(
                  v.balance,
                  data.stores.find((s) => s.id === v.storeId)?.currency,
                )}
              </Copy>
              <Copy style={{ ...validColumnStyle, fontSize: 14 }}>
                {validity(v.expiresAt)}
              </Copy>
              {showAssign && (
                <View style={{ ...columnStyle, alignItems: "center" }}>
                  <Btn
                    small
                    outline
                    style={{ width: 76 }}
                    label={`Assign voucher ${v.code}`}
                    disabled={!!v.reservedBy}
                    onPress={() => {
                      setAssign(v);
                      setAssignmentEmail(v.email ?? "");
                    }}
                  >
                    Assign
                  </Btn>
                </View>
              )}
              <View style={{ ...actionColumnStyle, alignItems: "center" }}>
                {owner ? (
                  <Check
                    hideLabel
                    label={`Select voucher ${showVoucherCode ? v.code : i + 1}`}
                    checked={selected.includes(v.id)}
                    disabled={!!v.reservedBy}
                    onPress={() => toggle(v.id)}
                  />
                ) : (
                  <Btn
                    small
                    outline
                    style={{ width: 76 }}
                    label={`Share voucher ${v.code}`}
                    disabled={!!v.reservedBy}
                    onPress={() => {
                      setShare(v);
                      setAddress("");
                    }}
                  >
                    Share
                  </Btn>
                )}
              </View>
            </Row>
          ))}
        </Box>
      </ScrollView>
      <Section
        style={{
          alignItems: "center",
          marginTop: 30,
          borderTopWidth: 1,
          borderBottomWidth: 1,
          borderColor: "#888",
          padding: 12,
        }}
      >
        <Copy>Total vouchers: {vouchers.length}</Copy>
      </Section>
      {owner && (
        <Section>
          <Row>
            <Btn
              style={{ flex: 1 }}
              onPress={() =>
                setSelected(
                  selected.length === vouchers.length
                    ? []
                    : vouchers.filter((v) => !v.reservedBy).map((v) => v.id),
                )
              }
            >
              {selected.length === vouchers.length && selected.length
                ? "Clear selection"
                : "Select All"}
            </Btn>
            {selected.length > 0 && (
              <Btn style={{ flex: 1 }} onPress={() => setConfirm(true)}>
                Delete ({selected.length})
              </Btn>
            )}
          </Row>
        </Section>
      )}
      <Dialog
        visible={confirm}
        title="Delete selected vouchers?"
        onClose={() => setConfirm(false)}
      >
        <Copy>{selected.length} voucher(s) will be deleted.</Copy>
        <Row>
          <Btn outline style={{ flex: 1 }} onPress={() => setConfirm(false)}>
            Cancel
          </Btn>
          <Btn
            style={{ flex: 1 }}
            onPress={() =>
              void run(async () => {
                await api("/vouchers/delete", { ids: selected });
                setSelected([]);
                setConfirm(false);
                await refresh();
              }, "The selected vouchers have been deleted.")
            }
          >
            Delete
          </Btn>
        </Row>
      </Dialog>
      <Dialog
        visible={!!assign}
        title="Assign voucher"
        onClose={() => setAssign(null)}
      >
        <Copy>Voucher: {assign?.code}</Copy>
        <Field
          label="Email address"
          value={assignmentEmail}
          onChange={setAssignmentEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          placeholder="you@example.com"
          maxLength={254}
        />
        <Small>
          Assign this voucher to any email address. This replaces its current
          assignment and keeps its remaining value and expiry date. A customer
          account will be created if this email address is new.
        </Small>
        <Btn
          onPress={() =>
            void run(async () => {
              await api("/vouchers/assign", {
                id: assign?.id,
                email: assignmentEmail,
              });
              setAssign(null);
              await refresh();
            }, "Voucher assigned successfully.")
          }
        >
          Submit
        </Btn>
      </Dialog>
      <Dialog
        visible={!!share}
        title="Share voucher"
        onClose={() => setShare(null)}
      >
        <Copy>
          Treat someone to their next cafe visit. Enter their email address to
          transfer this voucher and its remaining balance to them. It will then
          leave your account.
        </Copy>
        <Field
          label="Email address"
          value={address}
          onChange={setAddress}
          keyboardType="email-address"
          autoCapitalize="none"
          placeholder="you@example.com"
        />
        <Btn
          onPress={() =>
            void run(async () => {
              await api("/vouchers/share", { id: share?.id, email: address });
              setShare(null);
              await refresh();
            }, "Voucher shared successfully.")
          }
        >
          Send
        </Btn>
      </Dialog>
    </Box>
  );
}
export function GenerateVouchers({
  purchase,
}: { purchase?: PendingVoucherPurchase } = {}) {
  const { data, nav, run, refresh, notice, setVoucherConfirmation } = useApp();
  const guest = !data.user;
  const [guestEmail, setGuestEmail] = useState(data.guestEmail ?? "");
  const [pending, setPending] = useState("");
  const [paymentUrl, setPaymentUrl] = useState("");
  const [paymentModal, setPaymentModal] = useState(false);
  const owner = data.user?.role === "owner" || data.user?.role === "admin";
  const customer = data.user?.role === "customer";
  const [recipientEmail, setRecipientEmail] = useState(
    purchase?.email ?? data.user?.email ?? "",
  );
  const cafeChoices = data.stores;
  const purchaseValidity = purchase ? new Date(purchase.expiresAt - 1) : null;
  const currentYear = new Date().getFullYear();
  const [step, setStep] = useState(purchase ? 1 : 0),
    [quantity, setQuantity] = useState(String(purchase?.quantity ?? 20)),
    [amount, setAmount] = useState(
      String(purchase ? purchase.amount / 100 : 10),
    ),
    [month, setMonth] = useState(
      String(
        purchaseValidity
          ? purchaseValidity.getUTCMonth() + 1
          : new Date().getMonth() + 1,
      ),
    ),
    [year, setYear] = useState(
      String(
        purchaseValidity ? purchaseValidity.getUTCFullYear() : currentYear + 1,
      ),
    ),
    [payment, setPayment] = useState<VoucherPaymentMethod>(
      purchase ? "cash" : "card",
    ),
    [cashReceived, setCashReceived] = useState(false);
  const key = useRef(requestKey());
  const total = Number(quantity) * Math.round(Number(amount) * 100);
  const [selectedCafeId, setSelectedCafeId] = useState("");
  const [cafeQuery, setCafeQuery] = useState("");
  const cafeMatches = searchCafes(cafeChoices, cafeQuery);
  const store = data.stores.find(
    (s) =>
      s.id ===
      (purchase?.storeId ??
        (data.user?.role === "admin" || customer || guest
          ? selectedCafeId
          : data.user?.storeId)),
  );
  function changeCafe(id: string, query: string) {
    if (pending) return;
    setSelectedCafeId(id);
    setCafeQuery(query);
    setCashReceived(false);
    setPayment("card");
    key.current = requestKey();
  }
  const allowCard = cardPaymentsAllowed(data.user);
  const onlinePayments = onlinePaymentsAvailable(data, store);
  const savedCard = cardsForCafe(
    data.cards,
    store,
    data.testingModeAvailable,
  )[0];
  function paymentAvailable(method: VoucherPaymentMethod) {
    if (method === "cash") return true;
    if (!allowCard || !onlinePayments) return false;
    return method === "card"
      ? guest || !!savedCard
      : store?.paymentProvider === "square";
  }
  const selectedPayment = paymentAvailable(payment) ? payment : "cash";
  function choosePayment(next: VoucherPaymentMethod) {
    if (pending || !paymentAvailable(next)) return;
    if (next !== payment) setCashReceived(false);
    setPayment(next);
    key.current = requestKey();
  }
  function validate() {
    if (!store) throw new Error("Choose a cafe.");
    if (owner && !purchase && !emailValid(recipientEmail.trim()))
      throw new Error(
        "Enter a valid recipient email address for the vouchers and receipt.",
      );
    if (
      !Number.isInteger(Number(quantity)) ||
      Number(quantity) < 1 ||
      Number(quantity) > 100
    )
      throw new Error("Generate between 1 and 100 vouchers.");
    if (
      !Number.isFinite(Number(amount)) ||
      Number(amount) < 10 ||
      Number(amount) > 10000
    )
      throw new Error(
        `Each voucher must be worth between ${money(1000, store.currency)} and ${money(1000000, store.currency)}.`,
      );
    if (
      !Number.isInteger(Number(month)) ||
      Number(month) < 1 ||
      Number(month) > 12 ||
      !Number.isInteger(Number(year)) ||
      Date.UTC(Number(year), Number(month), 1) <= Date.now()
    )
      throw new Error("Enter a future month and year.");
  }
  async function submit() {
    await run(async () => {
      if (purchase) {
        await api("/vouchers/confirm-cash", { id: purchase.id, cashReceived });
        await refresh();
        notice("Cash payment confirmed. Vouchers processed successfully.");
        nav(data.user?.role === "owner" ? "Orders" : "Vouchers");
        return;
      }
      validate();
      if (guest) {
        if (!emailValid(guestEmail.trim()))
          throw new Error(
            "Enter a valid email address for your vouchers and receipt.",
          );
        const session = await api("/guest/start", { email: guestEmail });
        if (session.token) await setSession(session.token);
      }
      const r = await api(
        "/checkout",
        {
          type: "vouchers",
          storeId: store?.id,
          quantity: Number(quantity),
          amount: Math.round(Number(amount) * 100),
          month: Number(month),
          year: Number(year),
          ...(owner ? { recipientEmail: recipientEmail.trim() } : {}),
          payment: selectedPayment,
          ...(selectedPayment === "card" && savedCard
            ? { savedCardId: savedCard.id }
            : {}),
          ...(customer || guest
            ? { cashAcknowledged: cashReceived }
            : { cashReceived }),
        },
        { "Idempotency-Key": key.current },
      );
      if (r.url) {
        setPending(r.checkoutId);
        await refresh();
        if (r.embedded) {
          setPaymentUrl(r.url);
          setPaymentModal(true);
        } else await openLink(r.url);
      } else {
        await showConfirmation(r.checkoutId);
      }
    });
  }
  async function showConfirmation(checkoutId: string) {
    const checkout = await api(`/checkout/${checkoutId}`);
    if (checkout.status === "fulfilled" || checkout.purchase?.pendingCash) {
      setPaymentModal(false);
      setVoucherConfirmation(checkout.purchase);
      await refresh();
      nav("Voucher confirmation");
    } else if (checkout.status === "cancelled") {
      setPending("");
      setPaymentUrl("");
      setPaymentModal(false);
      key.current = requestKey();
      notice("Payment cancelled. No vouchers were issued.");
    } else
      notice("Your payment is still processing. Check its status shortly.");
  }
  return (
    <Section style={{ gap: 32 }}>
      {step === 0 ? (
        <>
          {(data.user?.role === "admin" || customer || guest) && (
            <Box style={{ gap: 12 }}>
              <Field
                label="Search cafes"
                placeholder="Search by cafe name or address"
                value={cafeQuery}
                editable={!pending}
                onChange={(query) => changeCafe("", query)}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={200}
              />
              {!selectedCafeId && (
                <ScrollView
                  style={{ maxHeight: 260 }}
                  keyboardShouldPersistTaps="handled"
                >
                  <Box style={{ gap: 8 }}>
                    {cafeMatches.map(({ store: cafe }) => (
                      <Pressable
                        key={cafe.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Select ${cafe.name}`}
                        disabled={!!pending}
                        onPress={() => changeCafe(cafe.id, cafe.name)}
                        style={({ pressed }) => ({
                          padding: 16,
                          borderWidth: 1,
                          borderColor: "#888",
                          borderRadius: 8,
                          gap: 4,
                          backgroundColor: pressed ? "#e8e8e8" : "#fff",
                        })}
                      >
                        <Copy style={{ fontWeight: "600" }}>{cafe.name}</Copy>
                        {!!cafe.address && (
                          <Small style={{ color: "#000" }}>
                            {cafe.address}
                          </Small>
                        )}
                      </Pressable>
                    ))}
                    {!cafeMatches.length && (
                      <Empty>No cafes match your search.</Empty>
                    )}
                  </Box>
                </ScrollView>
              )}
            </Box>
          )}
          {store && (
            <Box style={{ gap: 8 }} accessibilityLiveRegion="polite">
              <Copy style={{ fontWeight: "600" }}>
                Selected cafe: {store.name}
              </Copy>
              <Small>These vouchers can only be used at {store.name}.</Small>
            </Box>
          )}
          <Box style={{ marginTop: 32, alignItems: "center", gap: 24 }}>
            <Row>
              <Copy>Generate</Copy>
              <Field
                value={quantity}
                onChange={setQuantity}
                keyboardType="number-pad"
                accessibilityLabel="Number of vouchers"
                style={{ width: 68 }}
              />
              <Copy>voucher/s</Copy>
            </Row>
            <Row>
              <Copy>
                worth{" "}
                {
                  new Intl.NumberFormat("en-AU", {
                    style: "currency",
                    currency: store?.currency ?? "AUD",
                  })
                    .formatToParts(0)
                    .find((part) => part.type === "currency")?.value
                }
              </Copy>
              <Field
                value={amount}
                onChange={setAmount}
                keyboardType="decimal-pad"
                accessibilityLabel="Voucher amount"
                style={{ width: 70 }}
              />
              <Copy>each</Copy>
            </Row>
            <Row
              style={{ width: 320, maxWidth: "100%", alignItems: "flex-start" }}
            >
              <View style={{ flex: 1 }}>
                <Select
                  label="Validity month"
                  value={month}
                  onChange={setMonth}
                  options={Array.from({ length: 12 }, (_, index) => ({
                    value: String(index + 1),
                    label: String(index + 1),
                  }))}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Select
                  label="Validity year"
                  value={year}
                  onChange={setYear}
                  options={Array.from({ length: 6 }, (_, index) => ({
                    value: String(currentYear + index),
                    label: String(currentYear + index),
                  }))}
                />
              </View>
            </Row>
            <Btn
              style={{ width: 173, marginTop: 12 }}
              disabled={!store}
              onPress={() =>
                void run(async () => {
                  validate();
                  setStep(1);
                })
              }
            >
              Review order
            </Btn>
          </Box>
        </>
      ) : (
        <>
          <Box style={{ gap: 8 }}>
            <Small>{purchase ? "CUSTOMER ORDER" : "MY ORDER"}</Small>
            <Box
              style={{
                borderWidth: 1,
                borderColor: "#b3b3b3",
                borderRadius: 10,
                padding: 20,
              }}
            >
              <Row style={{ alignItems: "flex-start" }}>
                <Copy style={{ flex: 1 }}>
                  {quantity} x vouchers{`\n`}worth{" "}
                  {money(Math.round(Number(amount) * 100), store?.currency)}{" "}
                  each
                </Copy>
                <Copy>{money(total, store?.currency)}</Copy>
              </Row>
              <Small>
                {store?.name} · Valid until{" "}
                {validity(
                  purchase?.expiresAt ??
                    Date.UTC(Number(year), Number(month), 1),
                )}
              </Small>
              <Small>These vouchers can only be used at {store?.name}.</Small>
              {!purchase && (
                <Row style={{ justifyContent: "flex-end" }}>
                  <Link disabled={!!pending} onPress={() => setStep(0)}>
                    modify
                  </Link>
                  <Asset name="16-566-imgImage5.png" width={12} height={12} />
                </Row>
              )}
            </Box>
          </Box>
          <Box style={{ gap: 8 }}>
            <Small>
              {guest || (owner && !purchase) ? "DELIVERY EMAIL" : "ACCOUNT"}
            </Small>
            {owner && !purchase ? (
              <Field
                label="Recipient email address"
                value={recipientEmail}
                onChange={(value) => {
                  setRecipientEmail(value);
                  key.current = requestKey();
                }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                editable={!pending}
                maxLength={254}
              />
            ) : guest ? (
              <Field
                label="Email for your vouchers and receipt"
                value={guestEmail}
                onChange={(value) => {
                  setGuestEmail(value);
                  key.current = requestKey();
                }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                editable={!pending}
              />
            ) : (
              <Copy>{purchase?.email ?? data.user?.email}</Copy>
            )}
            <Small>
              {purchase
                ? "Vouchers will be added to this customer's account after you confirm cash received."
                : owner
                  ? "After payment, vouchers and a receipt will be sent to this email. The cafe owner will receive a purchase confirmation."
                  : guest
                    ? "No account is needed. Your voucher codes will be sent to this email after payment is confirmed."
                    : "New vouchers will be added to your account. You can share them with another email address."}
            </Small>
          </Box>
          <Box style={{ gap: 10 }}>
            <Small>PAYMENT METHOD</Small>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel="Payment method"
              style={{
                borderRadius: 10,
                overflow: "hidden",
                backgroundColor: "#e8e8e8",
              }}
            >
              {!purchase &&
                (
                  [
                    ["card", "Card payment"],
                    ["apple-pay", "Apple Pay"],
                    ["google-pay", "Google Pay"],
                  ] as const
                ).map(([method, label]) => (
                  <Choice
                    key={method}
                    selected={selectedPayment === method}
                    disabled={!!pending || !paymentAvailable(method)}
                    onPress={() => choosePayment(method)}
                  >
                    {label}
                  </Choice>
                ))}
              {(owner || customer || guest) && (
                <Choice
                  selected={selectedPayment === "cash"}
                  disabled={!!pending}
                  onPress={() => choosePayment("cash")}
                >
                  Cash in store
                </Choice>
              )}
            </View>
            {selectedPayment === "cash" ? (
              <Check
                checked={cashReceived}
                onPress={() => setCashReceived(!cashReceived)}
                label={
                  customer || guest
                    ? "I confirm I'll pay cash in store"
                    : "I confirm cash payment has been received"
                }
              />
            ) : (
              <Small>
                {onlinePayments
                  ? selectedPayment === "apple-pay"
                    ? "Complete payment securely with Apple Pay."
                    : selectedPayment === "google-pay"
                      ? "Complete payment securely with Google Pay."
                      : "Complete your card payment at secure checkout."
                  : "Card payments require the payment provider configuration."}
              </Small>
            )}
          </Box>
          {!purchase && !onlinePayments && (
            <Small>
              Online payments are inactive for this cafe. Card payment, Apple
              Pay and Google Pay are unavailable.
            </Small>
          )}
          {!purchase && !allowCard && (
            <Small>
              Card, Apple Pay and Google Pay are disabled for your account.
              Choose cash in store.
            </Small>
          )}
          {!purchase && !guest && (
            <Box style={{ gap: 8 }}>
              <Small>ADD PAYMENT METHOD</Small>
              <Btn
                outline
                disabled={!allowCard}
                onPress={() => nav("Payment method")}
              >
                Add or manage cards
              </Btn>
            </Box>
          )}
          <Btn
            style={{ width: 173, alignSelf: "flex-end" }}
            disabled={
              !store ||
              !!pending ||
              (guest && !emailValid(guestEmail.trim())) ||
              (selectedPayment === "cash" && !cashReceived) ||
              !paymentAvailable(selectedPayment)
            }
            onPress={() => void submit()}
          >
            Submit
          </Btn>
          {!!pending && (
            <>
              {!!paymentUrl && (
                <Btn onPress={() => setPaymentModal(true)}>
                  Enter payment details
                </Btn>
              )}
              <Btn onPress={() => void run(() => showConfirmation(pending))}>
                Check payment status
              </Btn>
              <Btn
                outline
                onPress={() =>
                  void run(async () => {
                    await api("/checkout/cancel", { id: pending });
                    setPending("");
                    setPaymentUrl("");
                    setPaymentModal(false);
                    key.current = requestKey();
                    await refresh();
                  })
                }
              >
                Cancel payment
              </Btn>
            </>
          )}
        </>
      )}
      <Dialog
        visible={paymentModal}
        title="Secure voucher payment"
        onClose={() => setPaymentModal(false)}
      >
        {!!paymentUrl && (
          <PaymentFrame
            url={paymentUrl}
            checkoutId={pending}
            onComplete={() => void run(() => showConfirmation(pending))}
          />
        )}
      </Dialog>
    </Section>
  );
}

export function VoucherConfirmation() {
  const {
    data,
    nav,
    run,
    voucherConfirmation: purchase,
    setVoucherConfirmation,
    refresh,
  } = useApp();
  if (!purchase)
    return (
      <Section>
        <Empty>No voucher order to display.</Empty>
        <Btn onPress={() => nav("Buy Vouchers")}>Buy Vouchers</Btn>
      </Section>
    );
  const cafe = data.stores.find((s) => s.id === purchase.storeId);
  return (
    <Section style={{ gap: 24 }}>
      <Box style={{ alignItems: "center", gap: 12 }}>
        <Copy style={{ fontSize: 36 }}>✓</Copy>
        <Copy style={{ fontSize: 24, fontWeight: "700", textAlign: "center" }}>
          {purchase.pendingCash
            ? "Your voucher order has been received"
            : "Your vouchers are ready"}
        </Copy>
        <Copy style={{ textAlign: "center" }}>
          {purchase.pendingCash
            ? "Pay cash at the cafe. Your vouchers will be issued after the cafe confirms payment."
            : data.user && purchase.email !== data.user.email
              ? `The vouchers have been assigned to ${purchase.email}. A receipt will be emailed to them and a confirmation sent to the cafe owner.`
              : purchase.vouchers?.length
                ? "Thank you! Your voucher codes are below and will also be emailed to you."
                : "Your vouchers have been added to your account. A receipt will be emailed to you."}
        </Copy>
      </Box>
      <Box
        style={{
          padding: 24,
          borderWidth: 1,
          borderColor: "#ddd",
          borderRadius: 12,
          gap: 12,
        }}
      >
        <Copy style={{ fontWeight: "700", fontSize: 20 }}>
          {cafe?.name ?? "Cafe vouchers"}
        </Copy>
        <Copy>
          {purchase.quantity} × {money(purchase.amount, purchase.currency)}{" "}
          vouchers
        </Copy>
        <Copy style={{ fontWeight: "700" }}>
          {purchase.pendingCash ? "Cash to pay" : "Total paid"}:{" "}
          {money(purchase.total, purchase.currency)}
        </Copy>
        <Small>Valid until {validity(purchase.expiresAt)}</Small>
        <Copy>Email: {purchase.email}</Copy>
        <Small>Order #{purchase.orderNumber ?? "—"}</Small>
      </Box>
      {!!purchase.vouchers?.length && (
        <Box style={{ gap: 12 }}>
          <Copy style={{ fontWeight: "700" }}>Your voucher codes</Copy>
          {purchase.vouchers.map((v) => (
            <Row
              key={v.code}
              style={{
                borderWidth: 1,
                borderColor: "#ddd",
                borderRadius: 8,
                padding: 16,
              }}
            >
              <Copy
                selectable
                style={{ flex: 1, fontSize: 20, fontWeight: "700" }}
              >
                {v.code}
              </Copy>
              <Copy>{money(v.balance, purchase.currency)}</Copy>
            </Row>
          ))}
          <Small>
            Keep these codes private. Anyone with a code can spend its balance.
          </Small>
        </Box>
      )}
      {purchase.pendingCash && (
        <Btn
          onPress={() =>
            void run(async () => {
              const checkout = await api(`/checkout/${purchase.checkoutId}`);
              if (checkout.purchase) setVoucherConfirmation(checkout.purchase);
              await refresh();
            })
          }
        >
          Check payment status
        </Btn>
      )}
      <Btn onPress={() => nav("My Local Cafe")}>Back to cafes</Btn>
      {data.user && (
        <Btn outline onPress={() => nav("Vouchers")}>
          View my vouchers
        </Btn>
      )}
      <AccountInvitation />
    </Section>
  );
}
