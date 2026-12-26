import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  SafeAreaView,
  ScrollView,
  View,
} from "react-native";
import { AppContext, type AppContextValue } from "./context";
import { api, initializeSession, setSession } from "./api";
import { apiErrorMessage } from "./api-response";
import { prepareFonts, checkoutParams, clearCheckoutParams } from "./platform";
import type {
  Bootstrap,
  PendingVoucherPurchase,
  VoucherPurchaseConfirmation,
} from "./types";
import Auth from "./Auth";
import Admin, { ADMIN_MANAGEMENT_PAGES } from "./Admin";
import { Profile, Settings, PaymentMethods } from "./Account";
import { Vouchers, GenerateVouchers, VoucherConfirmation } from "./Vouchers";
import AppLogo from "./AppLogo";
import { APP_LOGO } from "./brand-logo";
import { APP_NAME, ADMIN_APP_NAME } from "./brand";
import AdminSquareSettings from "./AdminSquareSettings";
import { Btn, Copy, Dialog, Heading, Row } from "./ui";

const empty: Bootstrap = {
  user: null,
  stores: [],
  menu: [],
  orders: [],
  vouchers: [],
  templates: [],
  cards: [],
  demo: false,
  paymentsEnabled: false,
};
const pages = [
  ...ADMIN_MANAGEMENT_PAGES,
  "Vouchers",
  "Generate vouchers",
  "Payment method",
  "Profile",
  "Settings",
];

export default function AdminApp() {
  const [data, setData] = useState(empty);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState("Cafes");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [purchase, setPurchase] = useState<PendingVoucherPurchase | null>(null);
  const [confirmation, setConfirmation] =
    useState<VoucherPurchaseConfirmation | null>(null);
  const [storeId, setStoreId] = useState("");
  const lock = useRef(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollToTop = useCallback(
    () => scroll.current?.scrollTo({ y: 0, animated: false }),
    [],
  );
  const nav = useCallback(
    (next: string) => {
      setPage(
        pages.includes(next) ||
          ["Review voucher order", "Voucher confirmation"].includes(next)
          ? next
          : "Cafes",
      );
      scrollToTop();
    },
    [scrollToTop],
  );
  const refresh = useCallback(async () => {
    const next = await api<Bootstrap>("/bootstrap");
    if (next.user && next.user.role !== "admin")
      throw new Error("Administrator access is required.");
    setData(next);
  }, []);
  const run: AppContextValue["run"] = useCallback(async (fn, success) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await fn();
      if (success) setMessage(success);
      return result;
    } catch (error) {
      setMessage(apiErrorMessage(error));
      return undefined;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  const logout = useCallback(async () => {
    await api("/auth/logout", {});
    await setSession(null);
    setData((current) => ({ ...empty, demo: current.demo }));
    setPage("Cafes");
    setPurchase(null);
    setConfirmation(null);
  }, []);
  useEffect(() => {
    let active = true;
    void Promise.all([initializeSession(), prepareFonts()])
      .then(() => {
        if (active) return refresh();
      })
      .catch((error) => {
        if (active) setMessage(apiErrorMessage(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refresh]);
  useEffect(() => {
    if (!data.user) return;
    const params = checkoutParams();
    if (!params.checkout && !params.cancelled) return;
    clearCheckoutParams();
    void run(async () => {
      if (params.cancelled) {
        await api("/checkout/cancel", { id: params.cancelled });
        setMessage("Payment cancelled.");
      } else if (params.checkout) {
        const checkout = await api(`/checkout/${params.checkout}`);
        if (
          checkout.purchase &&
          (checkout.status === "fulfilled" || checkout.purchase.pendingCash)
        ) {
          setConfirmation(checkout.purchase);
          nav("Voucher confirmation");
        } else {
          nav("Vouchers");
          if (checkout.status !== "fulfilled")
            setMessage(
              "Payment is still pending. Check your vouchers shortly.",
            );
        }
      }
      await refresh();
    });
  }, [data.user?.id, nav, refresh, run]);
  const reviewVoucherPurchase = (next: PendingVoucherPurchase) => {
    setPurchase(next);
    nav("Review voucher order");
  };
  const value: AppContextValue = {
    loadMenu: async (storeId) =>
      (await api(`/cafes/${encodeURIComponent(storeId)}/menu`)).menu,
    data,
    refresh,
    nav,
    run,
    logout,
    notice: setMessage,
    page,
    scrollToTop,
    goBack: () => {
      nav("Cafes");
      return true;
    },
    reviewVoucherPurchase,
    voucherConfirmation: confirmation,
    setVoucherConfirmation: setConfirmation,
    storeId,
    setStoreId,
    ownerReport: null,
    setOwnerReport: () => {},
    selectedItem: null,
    setSelectedItem: () => {},
    cart: [],
    setCart: () => {},
    lastOrder: null,
    setLastOrder: () => {},
  };
  let content: React.ReactNode = (
    <Admin
      key={page}
      section={
        ADMIN_MANAGEMENT_PAGES.find((section) => section === page) ?? "Cafes"
      }
    />
  );
  if (page === "Profile") content = <Profile />;
  else if (page === "Settings")
    content = (
      <>
        <AdminSquareSettings />
        <Settings />
      </>
    );
  else if (page === "Payment method") content = <PaymentMethods />;
  else if (page === "Vouchers") content = <Vouchers />;
  else if (page === "Generate vouchers") content = <GenerateVouchers />;
  else if (page === "Review voucher order" && purchase)
    content = <GenerateVouchers key={purchase.id} purchase={purchase} />;
  else if (page === "Voucher confirmation") content = <VoucherConfirmation />;
  return (
    <AppContext.Provider value={value}>
      <SafeAreaView
        style={{ flex: 1, backgroundColor: data.user ? "#fff" : "#e8e8e8" }}
      >
        {loading ? (
          <View
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              gap: 16,
            }}
          >
            <AppLogo
              uri={APP_LOGO}
              label={`${APP_NAME} logo`}
              maxWidth={112}
              maxHeight={112}
            />
            <ActivityIndicator color="#000" />
            <Copy>Loading {ADMIN_APP_NAME}</Copy>
          </View>
        ) : !data.user ? (
          <Auth adminOnly />
        ) : (
          <>
            <View
              style={{
                padding: 24,
                gap: 16,
                borderBottomWidth: 1,
                borderColor: "#ddd",
              }}
            >
              <AppLogo
                uri={data.appLogo || APP_LOGO}
                label={`${APP_NAME} logo`}
                maxWidth={80}
                maxHeight={80}
              />
              <Heading>{ADMIN_APP_NAME}</Heading>
              <Row style={{ flexWrap: "wrap" }}>
                {pages.map((item) => (
                  <Btn
                    key={item}
                    small
                    outline={page !== item}
                    selected={page === item}
                    onPress={() => nav(item)}
                  >
                    {item}
                  </Btn>
                ))}
                <Btn small outline onPress={() => void run(logout)}>
                  Log out
                </Btn>
              </Row>
            </View>
            <ScrollView
              ref={scroll}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ flexGrow: 1 }}
            >
              <View
                style={{ width: "100%", maxWidth: 1200, alignSelf: "center" }}
              >
                {content}
              </View>
            </ScrollView>
          </>
        )}
        <Dialog
          visible={!!message}
          title={ADMIN_APP_NAME}
          onClose={() => setMessage("")}
        >
          <Copy>{message}</Copy>
          <Btn onPress={() => setMessage("")}>OK</Btn>
        </Dialog>
        {busy && (
          <View style={{ position: "absolute", bottom: 24, right: 24 }}>
            <ActivityIndicator color="#000" />
          </View>
        )}
      </SafeAreaView>
    </AppContext.Provider>
  );
}
