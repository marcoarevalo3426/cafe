import React, { useState } from "react";
import {
  View,
  Pressable,
  Image,
  Platform,
  Switch,
  ScrollView,
} from "react-native";
import {
  Box,
  Row,
  Copy,
  Small,
  Section,
  Btn,
  Field,
  Select,
  Dialog,
  Asset,
  Link,
  Choice,
  Check,
} from "./ui";
import { useApp } from "./context";
import { api } from "./api";
import {
  cardPaymentsAllowed,
  cardPaymentsDisabledMessage,
} from "./payment-policy";
import {
  chooseFile,
  chooseBannerFile,
  enablePush,
  checkUpdate,
  openLink,
} from "./platform";
import CafeBanner, { CafeCardContent } from "./CafeBanner";
import { coffeeRewardTarget, MAX_COFFEE_REWARD_TARGET } from "./coffee-rewards";
import { BANNER_HELP } from "./cafe-banner";
import FeedbackInbox from "./FeedbackInbox";
import { OrderReportSettings } from "./OrderReport";
import OwnerCafeSettings, { OwnerCurrencySettings } from "./OwnerCafeSettings";
import PasswordSettings from "./PasswordSettings";
import Promote from "./Promote";
import { cafePlan, normalizeTier, TIER_LABELS } from "./tiers";
export function Profile() {
  const { data, run, refresh, notice } = useApp();
  const u = data.user!;
  const s = data.stores.find((s) => s.id === u.storeId);
  const plan = cafePlan(s, data.tierPlans);
  const initialCompanyName =
    u.companyName ?? (u.role === "customer" ? s?.name : "") ?? "";
  const [editing, setEditing] = useState(false),
    [name, setName] = useState(u.name),
    [companyName, setCompanyName] = useState(initialCompanyName),
    [phone, setPhone] = useState(u.phone),
    [storeName, setStoreName] = useState(s?.name ?? ""),
    [address, setAddress] = useState(s?.address ?? ""),
    [currency, setCurrency] = useState(s?.currency ?? "AUD"),
    [logo, setLogo] = useState(s?.logo ?? ""),
    [banner, setBanner] = useState(s?.banner ?? ""),
    [bannerDetails, setBannerDetails] = useState(""),
    [newEmail, setNewEmail] = useState(""),
    [emailCode, setEmailCode] = useState(""),
    [emailStage, setEmailStage] = useState(false);
  return (
    <Section>
      {editing ? (
        <>
          <Field label="Name" value={name} onChange={setName} />
          {u.role === "customer" && (
            <Field
              label="Company name"
              value={companyName}
              onChange={setCompanyName}
              maxLength={120}
            />
          )}
          {u.role === "owner" && (
            <>
              <Field
                label="Shop name"
                value={storeName}
                onChange={setStoreName}
              />
              <Field
                label="Shop Address"
                value={address}
                onChange={setAddress}
              />
              <Select
                label="Currency"
                value={currency}
                onChange={setCurrency}
                options={["AUD", "USD", "NZD", "GBP", "EUR"].map((c) => ({
                  value: c,
                  label: c,
                }))}
              />
              {plan.brandedLogo ? (
                <>
                  {logo && (
                    <Image
                      source={{ uri: logo }}
                      style={{ width: 80, height: 80 }}
                    />
                  )}
                  <Btn
                    outline
                    onPress={() =>
                      void run(async () => {
                        const file = await chooseFile(
                          "image/png,image/jpeg,image/webp",
                        );
                        if (file) {
                          if (file.data.length > 180000 || !file.data)
                            throw new Error(
                              "Choose a PNG, JPEG or WebP image smaller than 130 KB.",
                            );
                          setLogo(file.data);
                        }
                      })
                    }
                  >
                    Upload logo
                  </Btn>
                  {logo && <Link onPress={() => setLogo("")}>Remove logo</Link>}
                </>
              ) : (
                <Small>
                  {TIER_LABELS[normalizeTier(s?.tier)]} tier uses the default
                  app logo. Ask Admin to enable branded cafe logos for this
                  tier.
                </Small>
              )}
              <Box>
                <Copy style={{ fontWeight: "600" }}>Cafe banner</Copy>
                <Small>{BANNER_HELP}</Small>
                {!!banner && (
                  <>
                    <CafeBanner uri={banner} label="Banner preview" />
                    <Small>Cafe button preview</Small>
                    <View
                      style={{
                        minHeight: 85,
                        borderRadius: 10,
                        overflow: "hidden",
                        backgroundColor: "#d9d9d9",
                        alignItems: "stretch",
                        justifyContent: "center",
                      }}
                    >
                      <CafeCardContent
                        uri={banner}
                        name={storeName || "Your cafe"}
                      />
                    </View>
                  </>
                )}
                {!!bannerDetails && <Small>{bannerDetails}</Small>}
                <Btn
                  outline
                  onPress={() =>
                    void run(async () => {
                      const file = await chooseBannerFile();
                      if (!file) return;
                      const prepared = await api<{
                        image: string;
                        width: number;
                        height: number;
                        bytes: number;
                        originalBytes: number;
                      }>("/profile/banner/prepare", { image: file.data });
                      setBanner(prepared.image);
                      setBannerDetails(
                        `${prepared.width} × ${prepared.height}px · ${(prepared.bytes / 1024).toFixed(1)} KB (original ${(prepared.originalBytes / 1024).toFixed(1)} KB). Preview only until you select Update.`,
                      );
                    })
                  }
                >
                  Upload banner
                </Btn>
                {!!banner && (
                  <Link
                    onPress={() => {
                      setBanner("");
                      setBannerDetails(
                        "Banner will be removed when you select Update.",
                      );
                    }}
                  >
                    Remove banner
                  </Link>
                )}
              </Box>
            </>
          )}
          <Field
            label="Contact number"
            value={phone}
            onChange={setPhone}
            keyboardType="phone-pad"
          />
          <Btn
            onPress={() =>
              void run(async () => {
                await api("/profile", {
                  name,
                  phone,
                  ...(u.role === "owner"
                    ? {
                        storeName,
                        address,
                        currency,
                        ...(plan.brandedLogo ? { logo } : {}),
                        banner,
                      }
                    : {}),
                  ...(u.role === "customer" ? { companyName } : {}),
                });
                await refresh();
                setEditing(false);
              }, "Profile updated.")
            }
          >
            Update
          </Btn>
          <Btn
            outline
            onPress={() => {
              setBanner(s?.banner ?? "");
              setBannerDetails("");
              setEditing(false);
            }}
          >
            Cancel
          </Btn>
        </>
      ) : (
        <>
          {u.role === "customer" && (
            <Box>
              <Copy style={{ fontWeight: "700" }}>Company name:</Copy>
              <Copy>{initialCompanyName || "Add your company name"}</Copy>
            </Box>
          )}
          {s && u.role !== "customer" && (
            <>
              <Box>
                <Copy style={{ fontWeight: "700" }}>Shop name:</Copy>
                <Copy>{s.name}</Copy>
              </Box>
              <Box>
                <Copy style={{ fontWeight: "700" }}>Shop Address:</Copy>
                <Copy>{s.address || "Add your shop address"}</Copy>
              </Box>
              {plan.brandedLogo && s.logo && (
                <Image
                  source={{ uri: s.logo }}
                  style={{ width: 80, height: 80 }}
                />
              )}
              {!!s.banner && (
                <Box>
                  <Copy style={{ fontWeight: "700" }}>Cafe banner:</Copy>
                  <CafeBanner uri={s.banner} />
                </Box>
              )}
            </>
          )}

          <Box>
            <Copy style={{ fontWeight: "700" }}>
              {u.role === "owner" ? "Shop owner name:" : "Contact name:"}
            </Copy>
            <Copy>{u.name || "Add your name"}</Copy>
          </Box>
          <Box>
            <Copy style={{ fontWeight: "700" }}>Email address:</Copy>
            <Copy>{u.email}</Copy>
          </Box>
          <Box>
            <Copy style={{ fontWeight: "700" }}>Contact number:</Copy>
            <Copy>{u.phone || "Add your contact number"}</Copy>
          </Box>
          <Btn
            style={{ width: 172, alignSelf: "flex-end" }}
            onPress={() => setEditing(true)}
          >
            Modify
          </Btn>
        </>
      )}
      <Box
        style={{
          marginTop: 24,
          paddingTop: 24,
          borderTopWidth: 1,
          borderColor: "#d9d9d9",
        }}
      >
        <Copy style={{ fontWeight: "600" }}>Change email address</Copy>
        <Field
          label="New email address"
          value={newEmail}
          onChange={setNewEmail}
          keyboardType="email-address"
          autoCapitalize="none"
        />
        {emailStage ? (
          <>
            <Field
              label="Verification code"
              value={emailCode}
              onChange={setEmailCode}
              keyboardType="number-pad"
              maxLength={6}
            />
            <Btn
              outline
              onPress={() =>
                void run(async () => {
                  await api("/profile/email/verify", { code: emailCode });
                  await refresh();
                  setEmailStage(false);
                  setEmailCode("");
                  setNewEmail("");
                }, "Email address updated.")
              }
            >
              Verify new email
            </Btn>
          </>
        ) : (
          <Btn
            outline
            onPress={() =>
              void run(async () => {
                const r = await api("/profile/email/request", {
                  email: newEmail,
                });
                setEmailStage(true);
                if (r.developmentCode)
                  notice(`Development inbox code: ${r.developmentCode}`);
              }, "Verification email requested.")
            }
          >
            Send verification code
          </Btn>
        )}
      </Box>
      <PasswordSettings />
    </Section>
  );
}
export function Settings() {
  const { data, run, refresh, notice } = useApp();
  const u = data.user!;
  const store = data.stores.find((cafe) => cafe.id === u.storeId);
  const [coffeeTarget, setCoffeeTarget] = useState(
    String(coffeeRewardTarget(store?.coffeeRewardTarget)),
  );
  const [showCoffeeRewards, setShowCoffeeRewards] = useState(
    store?.showCoffeeRewards !== false,
  );
  const [orders, setOrders] = useState(u.orderNotifications),
    [announcements, setAnnouncements] = useState(u.announcements);
  const tabs = [
    "Payments",
    "Rewards",
    "Reports",
    "Promote",
    "Notifications",
    "Currency",
  ] as const;
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]>("Payments");
  const isOwner = u.role === "owner";
  return (
    <Section>
      {isOwner && (
        <ScrollView
          horizontal
          accessibilityRole="tablist"
          accessibilityLabel="Owner settings"
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ gap: 12, paddingBottom: 4 }}
        >
          {tabs.map((tab) => (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityLabel={tab}
              accessibilityState={{ selected: activeTab === tab }}
              onPress={() => setActiveTab(tab)}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 16,
                paddingVertical: 12,
                borderWidth: 1,
                borderColor: "#2c2c2c",
                borderRadius: 8,
                justifyContent: "center",
                backgroundColor: activeTab === tab ? "#000" : "#fff",
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Copy style={{ color: activeTab === tab ? "#fff" : "#000" }}>
                {tab}
              </Copy>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {isOwner && store && (
        <>
          <Box style={{ display: activeTab === "Payments" ? "flex" : "none" }}>
            <OwnerCafeSettings store={store} />
          </Box>
          <Box style={{ display: activeTab === "Rewards" ? "flex" : "none" }}>
            <Box
              style={{
                gap: 16,
                borderWidth: 1,
                borderColor: "#ddd",
                borderRadius: 12,
                padding: 20,
              }}
            >
              <Copy style={{ fontWeight: "700", fontSize: 20 }}>
                Coffee rewards
              </Copy>
              <Row>
                <Copy style={{ flex: 1 }}>
                  Show coffee rewards on cafe menu
                </Copy>
                <Switch
                  accessibilityLabel="Show coffee rewards on cafe menu"
                  value={showCoffeeRewards}
                  onValueChange={setShowCoffeeRewards}
                  trackColor={{ true: "#2c2c2c", false: "#b3b3b3" }}
                />
              </Row>
              <Field
                label="Coffees to buy before 1 free"
                value={coffeeTarget}
                onChange={(value) =>
                  setCoffeeTarget(value.replace(/[^0-9]/g, ""))
                }
                keyboardType="number-pad"
                maxLength={2}
              />
              <Small>
                Default: buy 5 coffees, get 1 free. Choose 1–10. Customers see
                their previous purchases and can choose Use FREE coffee reward
                in their cart once they reach the target.
              </Small>
              <Btn
                disabled={
                  !Number.isInteger(Number(coffeeTarget)) ||
                  Number(coffeeTarget) < 1 ||
                  Number(coffeeTarget) > MAX_COFFEE_REWARD_TARGET
                }
                onPress={() =>
                  void run(async () => {
                    await api(
                      `/cafes/${encodeURIComponent(store.id)}/coffee-rewards`,
                      { target: Number(coffeeTarget), showCoffeeRewards },
                    );
                    await refresh();
                  }, "Coffee rewards updated.")
                }
              >
                Save coffee rewards
              </Btn>
            </Box>
          </Box>
          <Box style={{ display: activeTab === "Reports" ? "flex" : "none" }}>
            <OrderReportSettings
              key={store.id + ":" + store.address}
              active={activeTab === "Reports"}
            />
          </Box>
          <Box style={{ display: activeTab === "Promote" ? "flex" : "none" }}>
            <Promote
              key={store.id}
              store={store}
              active={activeTab === "Promote"}
            />
          </Box>
          <Box style={{ display: activeTab === "Currency" ? "flex" : "none" }}>
            <OwnerCurrencySettings store={store} />
          </Box>
        </>
      )}
      <Box
        style={{
          display: !isOwner || activeTab === "Notifications" ? "flex" : "none",
          gap: 24,
        }}
      >
        {isOwner && (
          <Copy style={{ fontWeight: "700", fontSize: 20 }}>Notifications</Copy>
        )}
        <Row>
          <Box style={{ flex: 1 }}>
            <Copy>Order notifications</Copy>
            <Small>New orders and ready-to-collect alerts</Small>
          </Box>
          <Switch
            accessibilityLabel="Order notifications"
            value={orders}
            onValueChange={setOrders}
            trackColor={{ true: "#2c2c2c", false: "#b3b3b3" }}
          />
        </Row>
        <Row>
          <Box style={{ flex: 1 }}>
            <Copy>Announcements</Copy>
            <Small>News and updates from Café</Small>
          </Box>
          <Switch
            accessibilityLabel="Announcements"
            value={announcements}
            onValueChange={setAnnouncements}
            trackColor={{ true: "#2c2c2c", false: "#b3b3b3" }}
          />
        </Row>
        <Btn
          onPress={() =>
            void run(async () => {
              await api("/settings", {
                orderNotifications: orders,
                announcements,
              });
              await refresh();
            }, "Notification preferences saved.")
          }
        >
          Save settings
        </Btn>
        {Platform.OS !== "web" && (
          <Btn
            outline
            onPress={() =>
              void run(async () => {
                const token = await enablePush();
                await api("/devices", { token });
              }, "This device can now receive notifications.")
            }
          >
            Enable device notifications
          </Btn>
        )}
        <Small>
          {Platform.OS === "web"
            ? "Install the iOS or Android app for push notifications while the app is closed."
            : "Allow device notifications to receive alerts while the app is closed."}
        </Small>
        <Btn
          outline
          onPress={() =>
            void run(async () => {
              const available = await checkUpdate();
              notice(
                available
                  ? "An update has downloaded. Restart the app to apply it."
                  : "You are up to date.",
              );
            })
          }
        >
          Check for app updates
        </Btn>
      </Box>
    </Section>
  );
}
export function PaymentMethods() {
  const { data, run, refresh, storeId } = useApp();
  const [remove, setRemove] = useState("");
  const [cafeId, setCafeId] = useState(storeId || data.stores[0]?.id || "");
  const cafe = data.stores.find((store) => store.id === cafeId);
  const [testForm, setTestForm] = useState(false);
  const [name, setName] = useState(data.user?.name ?? "");
  const [brand, setBrand] = useState("visa");
  const [month, setMonth] = useState("12");
  const [year, setYear] = useState(String(new Date().getFullYear() + 3));
  const [consent, setConsent] = useState(false);
  const testing = data.testingModeAvailable === true;
  const addSecurely = () =>
    void run(async () => {
      const result = await api("/cards/setup", { storeId: cafeId });
      await openLink(result.url);
    });
  return (
    <Section>
      <Copy>Saved payment methods</Copy>
      {data.paymentWarning && <Small>{data.paymentWarning}</Small>}
      {!!data.stores.length && (
        <Select
          label="Cafe for saved cards"
          value={cafeId}
          onChange={setCafeId}
          options={data.stores.map((store) => ({
            value: store.id,
            label: store.name,
          }))}
        />
      )}
      {data.cards.map((card) => (
        <Box
          key={card.id}
          style={{
            borderWidth: 1,
            borderColor: "#b3b3b3",
            borderRadius: 10,
            padding: 16,
          }}
        >
          <Copy style={{ fontWeight: "600" }}>
            {card.brand.toUpperCase()} •••• {card.last4}
          </Copy>
          {!!card.name && <Copy>{card.name}</Copy>}
          <Small>
            Valid {String(card.exp_month).padStart(2, "0")}/{card.exp_year}
          </Small>
          {card.provider === "testing" && (
            <Small>Local test card · cannot charge real money</Small>
          )}
          {!!card.storeId && (
            <Small>
              {data.stores.find((store) => store.id === card.storeId)?.name ??
                "Cafe"}
            </Small>
          )}
          {card.usable === false && (
            <Small>
              This card is unavailable for the cafe's current integration.
            </Small>
          )}
          <Link onPress={() => setRemove(card.id)}>Delete card</Link>
        </Box>
      ))}
      {!data.cards.length && <Small>No cards saved.</Small>}
      {testing && (
        <Btn
          disabled={!cardPaymentsAllowed(data.user)}
          onPress={() => setTestForm(true)}
        >
          Add Card
        </Btn>
      )}
      {cafe?.paymentProvider === "square" && (
        <Btn disabled={!cardPaymentsAllowed(data.user)} onPress={addSecurely}>
          Add card securely with Square
        </Btn>
      )}
      <Small>
        {!cardPaymentsAllowed(data.user)
          ? cardPaymentsDisabledMessage
          : testing
            ? "Local testing lets you save example cards without entering real card numbers or security codes. Real cards are saved securely with the payment provider."
            : "Card numbers and security codes are entered in the payment provider's secure form. The app keeps only masked card details and a provider reference. Saving a card does not activate online payments for a cafe."}
      </Small>
      <Btn
        outline
        onPress={() => void run(refresh, "Payment methods refreshed.")}
      >
        Refresh saved cards
      </Btn>
      <Dialog
        visible={testForm}
        title="Save a test card"
        onClose={() => setTestForm(false)}
      >
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          <Small>
            Local testing only. These example cards cannot be used for real
            payments.
          </Small>
          <Field
            label="Name on card"
            value={name}
            onChange={setName}
            maxLength={120}
          />
          <Select
            label="Test card"
            value={brand}
            onChange={setBrand}
            options={[
              { value: "visa", label: "Visa •••• 4242" },
              { value: "mastercard", label: "Mastercard •••• 4444" },
            ]}
          />
          <Field
            label="Expiry month"
            value={month}
            onChange={(value) => setMonth(value.replace(/[^0-9]/g, ""))}
            maxLength={2}
            keyboardType="number-pad"
          />
          <Field
            label="Expiry year"
            value={year}
            onChange={(value) => setYear(value.replace(/[^0-9]/g, ""))}
            maxLength={4}
            keyboardType="number-pad"
          />
          <Check
            checked={consent}
            onPress={() => setConsent(!consent)}
            label="Save this test card to my account"
          />
          <Btn
            disabled={!consent || !name.trim()}
            onPress={() =>
              void run(async () => {
                await api("/cards/testing", {
                  name,
                  brand,
                  exp_month: Number(month),
                  exp_year: Number(year),
                  consent,
                });
                await refresh();
                setTestForm(false);
                setConsent(false);
              }, "Test card saved.")
            }
          >
            Save card
          </Btn>
        </ScrollView>
      </Dialog>
      <Dialog
        visible={!!remove}
        title="Delete card?"
        onClose={() => setRemove("")}
      >
        <Copy>This card will be removed from your saved payment methods.</Copy>
        <Row>
          <Btn outline style={{ flex: 1 }} onPress={() => setRemove("")}>
            Cancel
          </Btn>
          <Btn
            style={{ flex: 1 }}
            onPress={() =>
              void run(async () => {
                await api("/cards/delete", { id: remove });
                setRemove("");
                await refresh();
              }, "Card deleted.")
            }
          >
            Delete card
          </Btn>
        </Row>
      </Dialog>
    </Section>
  );
}
export function Feedback() {
  const { data, run, nav, refresh } = useApp();
  const [rating, setRating] = useState(4),
    [subject, setSubject] = useState("Technical problem"),
    [message, setMessage] = useState(""),
    [cafeChoice, setCafeChoice] = useState(""),
    [sent, setSent] = useState(false);
  const owner = data.user?.role === "owner";
  const cafeId = data.stores.some((store) => store.id === cafeChoice)
    ? cafeChoice
    : !cafeChoice && data.stores.length === 1
      ? data.stores[0].id
      : "";
  return (
    <Section>
      {sent ? (
        <Box style={{ paddingTop: 80, alignItems: "center" }}>
          <Copy style={{ fontSize: 40 }}>✓</Copy>
          <Copy style={{ fontSize: 24, fontWeight: "600" }}>
            Thanks for sharing!
          </Copy>
          <Copy style={{ textAlign: "center" }}>
            Your feedback has been sent successfully.
          </Copy>
          <Btn onPress={() => nav("Profile")}>Done</Btn>
        </Box>
      ) : (
        <>
          {!owner && (
            <Select
              label="Cafe"
              value={cafeId}
              onChange={setCafeChoice}
              options={[
                { value: "", label: "Select a cafe" },
                ...data.stores.map((store) => ({
                  value: store.id,
                  label: store.name,
                })),
              ]}
            />
          )}
          <Copy>How do you rate this App?</Copy>
          <Row style={{ justifyContent: "space-between" }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable
                key={n}
                accessibilityRole="button"
                accessibilityLabel={`${n} star rating`}
                onPress={() => setRating(n)}
                style={{
                  minHeight: 55,
                  minWidth: 44,
                  justifyContent: "center",
                  alignItems: "center",
                }}
              >
                {n <= rating ? (
                  <Asset
                    name="104-231-imgStarFilled.svg"
                    width={55}
                    height={55}
                  />
                ) : (
                  <Copy style={{ fontSize: 48, lineHeight: 55 }}>☆</Copy>
                )}
              </Pressable>
            ))}
          </Row>
          <Row style={{ justifyContent: "space-between" }}>
            <Small style={{ color: "black" }}>Poor</Small>
            <Small style={{ color: "black" }}>Excellent</Small>
          </Row>
          <Copy>Pick a subject and provide your feedback</Copy>
          <Box style={{ gap: 0 }}>
            {[
              "Technical problem",
              "Suggestion for improvement",
              "Compliment",
              "Other",
            ].map((s) => (
              <Choice
                key={s}
                selected={s === subject}
                onPress={() => setSubject(s)}
              >
                {s}
              </Choice>
            ))}
          </Box>
          <Field
            label="Tell us more about your experience"
            value={message}
            onChange={setMessage}
            placeholder="Enter your feedback here"
            multiline
            numberOfLines={7}
            maxLength={4000}
          />
          {owner && <Small>Your feedback will be sent to Admin.</Small>}
          <Btn
            style={{ width: 173, alignSelf: "flex-end" }}
            disabled={!message.trim() || (!owner && !cafeId)}
            onPress={() =>
              void run(async () => {
                await api("/feedback", {
                  rating,
                  subject,
                  message,
                  ...(!owner ? { storeId: cafeId } : {}),
                });
                await refresh();
                setSent(true);
              })
            }
          >
            Send Feedback
          </Btn>
        </>
      )}
      {owner && <FeedbackInbox heading="Feedback from your customers" />}
    </Section>
  );
}
