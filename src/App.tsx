import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  ScrollView,
  Pressable,
  Animated,
  Modal,
  ActivityIndicator,
  useWindowDimensions,
  Platform,
  BackHandler,
  AppState,
  SafeAreaView,
  AccessibilityInfo,
} from "react-native";
import {
  Box,
  Row,
  Copy,
  Small,
  Heading,
  Section,
  Btn,
  Empty,
  Transition,
  Dialog,
  Asset,
} from "./ui";
import { AppContext } from "./context";
import { api, initializeSession, setSession, requestKey } from "./api";
import { apiErrorMessage } from "./api-response";
import {
  checkoutParams,
  clearCheckoutParams,
  prepareFonts,
  preferredStoreId,
  appIsVisible,
} from "./platform";
import {
  money,
  type Bootstrap,
  type CartLine,
  type MenuItem,
  type Order,
  type PendingVoucherPurchase,
  type VoucherPurchaseConfirmation,
} from "./types";
import Auth from "./Auth";
import BusinessRegistration, {
  BusinessVerification,
} from "./BusinessRegistration";
import FAQ from "./FAQ";
import HowToUse from "./HowToUse";
import OrderReport from "./OrderReport";
import type { OwnerOrderReport } from "./order-reports";
import MenuBuilder from "./MenuBuilder";
import { Vouchers, GenerateVouchers, VoucherConfirmation } from "./Vouchers";
import {
  MyCafe,
  CafeMenu,
  MenuItemScreen,
  Cart,
  Success,
  AccountCreated,
} from "./Customer";
import { homePage as home, publicPages, navigationItems } from "./navigation";
import { scopeCafeBootstrap } from "./cafe-scope";
import { Profile, Settings, PaymentMethods, Feedback } from "./Account";
import { SquareIntegrationPage } from "./CafeSettings";
import { APP_NAME, APP_LOADING_TEXT } from "./brand";
import { reorderCart } from "./reorder";
import { orderAge } from "./order-age";
import AppLogo from "./AppLogo";
import { APP_LOGO } from "./brand-logo";
import { cafePlan } from "./tiers";
import CartIcon from "./CartIcon";
import { notifyMenuScroll } from "./MenuImages";
import OrderReadyNotification from "./OrderReadyNotification";
const initial: Bootstrap = {
  user: null,
  stores: [],
  menu: [],
  orders: [],
  vouchers: [],
  templates: [],
  demo: false,
  paymentsEnabled: false,
  cards: [],
};
export default function App() {
  const [data, setData] = useState(initial),
    [businessToken, setBusinessToken] = useState(""),
    [page, setPage] = useState("My Local Cafe"),
    [loading, setLoading] = useState(true),
    [fatal, setFatal] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [drawer, setDrawer] = useState(false),
    [cart, setCart] = useState<CartLine[]>([]),
    [storeId, setStore] = useState(""),
    [selectedItem, setSelectedItem] = useState<MenuItem | null>(null),
    [lastOrder, setLastOrder] = useState<Order | null>(null),
    [ownerReport, setOwnerReport] = useState<OwnerOrderReport | null>(null),
    [voucherConfirmation, setVoucherConfirmation] =
      useState<VoucherPurchaseConfirmation | null>(null),
    [selectedVoucherPurchase, setSelectedVoucherPurchase] =
      useState<PendingVoucherPurchase | null>(null);
  const { width } = useWindowDimensions();
  const desktop = width >= 1000;
  const slide = useRef(new Animated.Value(240)).current;
  const stack = useRef<string[]>([]);
  const generation = useRef(0),
    lock = useRef(false);
  const current = useRef(data);
  current.current = data;
  const pageNow = useRef(page);
  pageNow.current = page;
  const menuLoads = useRef(new Map<string, Promise<MenuItem[]>>());
  const menuTimes = useRef(new Map<string, number>());
  const accountEpoch = useRef(0);
  const identity = (d: Bootstrap) =>
    `${d.user?.id ?? "guest"}:${d.user?.role ?? ""}:${d.user?.storeId ?? ""}`;
  const loadMenu = useCallback(
    async (id: string, force = false): Promise<MenuItem[]> => {
      const epoch = accountEpoch.current;
      const account = identity(current.current),
        key = `${account}:${epoch}:${id}`;
      const pending = menuLoads.current.get(key);
      if (pending) return pending;
      if (!force && Date.now() - (menuTimes.current.get(key) ?? 0) < 60000)
        return current.current.menu.filter((m) => m.storeId === id);
      const request = api<{
        menu: MenuItem[];
        coffeeReward?: import("./types").CoffeeRewardProgress;
      }>(`/cafes/${encodeURIComponent(id)}/menu`)
        .then(({ menu: rows, coffeeReward }) => {
          if (
            identity(current.current) !== account ||
            accountEpoch.current !== epoch
          )
            return [];
          const next = {
            ...current.current,
            menu: [
              ...current.current.menu.filter((m) => m.storeId !== id),
              ...rows,
            ],
            ...(coffeeReward
              ? {
                  coffeeRewards: [
                    ...(current.current.coffeeRewards ?? []).filter(
                      (r) => r.storeId !== id,
                    ),
                    coffeeReward,
                  ],
                }
              : {}),
          };
          current.current = next;
          setData(next);
          menuTimes.current.set(key, Date.now());
          return rows;
        })
        .finally(() => menuLoads.current.delete(key));
      menuLoads.current.set(key, request);
      return request;
    },
    [],
  );
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollToTop = useCallback(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, []);
  const refresh = useCallback(async () => {
    const n = ++generation.current;
    const next = scopeCafeBootstrap(
      await api<Bootstrap>("/bootstrap?menus=deferred"),
      preferredStoreId,
    );
    if (n === generation.current) {
      const previous = current.current;
      if (identity(previous) !== identity(next)) {
        accountEpoch.current++;
        menuTimes.current.clear();
      }
      next.menu = identity(previous) === identity(next) ? previous.menu : [];
      if (identity(previous) === identity(next))
        next.coffeeRewards = previous.coffeeRewards;
      if (
        (next.user?.role === "owner" && !previous.user) ||
        (previous.user &&
          (!next.user ||
            (previous.user.role === "owner" &&
              (previous.user.storeId !== next.user.storeId ||
                next.user.role !== "owner"))))
      ) {
        setCart([]);
        setOwnerReport(null);
        setSelectedItem(null);
        setLastOrder(null);
        setVoucherConfirmation(null);
        setSelectedVoucherPurchase(null);
        stack.current = [];
        setDrawer(false);
        setPage(home(next));
      }
      current.current = next;
      setData(next);
      setStore((s) =>
        next.user?.role === "owner"
          ? (next.user.storeId ?? "")
          : s || next.stores[0]?.id || "",
      );
      if (["Menu", "Cafe menu", "View cart"].includes(pageNow.current)) {
        const id = next.user?.role === "owner" ? next.user.storeId : undefined;
        const ids = id ? [id] : [...new Set(next.menu.map((m) => m.storeId))];
        await Promise.all(ids.map((id) => loadMenu(id, true)));
      }
    }
  }, [loadMenu]);
  const nav = useCallback((next: string) => {
    const user = current.current.user;
    if (!user && !publicPages.includes(next)) next = "Sign up";
    setPage((previous) => {
      if (previous === "Sign up") stack.current = [];
      else if (previous !== next) stack.current.push(previous);
      return next;
    });
    setDrawer(false);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, []);
  const run = useCallback(
    async <T,>(
      fn: () => Promise<T>,
      success?: string,
    ): Promise<T | undefined> => {
      if (lock.current) return;
      lock.current = true;
      setBusy(true);
      try {
        const result = await fn();
        if (success) setMessage(success);
        return result;
      } catch (e) {
        setMessage(apiErrorMessage(e));
        return undefined;
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [],
  );
  const logout = useCallback(async () => {
    await api("/auth/logout", {});
    await setSession(null);
    accountEpoch.current++;
    menuTimes.current.clear();
    setCart([]);
    setOwnerReport(null);
    setLastOrder(null);
    setVoucherConfirmation(null);
    setSelectedVoucherPurchase(null);
    setSelectedItem(null);
    stack.current = [];
    await refresh();
    setPage("My Local Cafe");
    setDrawer(false);
  }, [refresh]);
  const start = useCallback(async () => {
    setLoading(true);
    setFatal("");
    try {
      await Promise.all([initializeSession(), prepareFonts()]);
      const next = scopeCafeBootstrap(
        await api<Bootstrap>("/bootstrap?menus=deferred"),
        preferredStoreId,
      );
      current.current = next;
      setData(next);
      setStore(
        next.user?.role === "owner"
          ? (next.user.storeId ?? "")
          : (next.stores[0]?.id ?? ""),
      );
      setPage(home(next));
      const params = checkoutParams();
      if (params.businessVerification) {
        setBusinessToken(params.businessVerification);
        setPage("Verify business email");
        clearCheckoutParams();
      }
      if (params.signIn && !params.checkout && !params.cancelled) {
        if (!next.user) setPage("Sign up");
        clearCheckoutParams();
      }
      if ((next.user || next.guest) && params.checkout) {
        const r = await api(`/checkout/${params.checkout}`);
        if (
          r.purchase &&
          (r.status === "fulfilled" || r.purchase.pendingCash)
        ) {
          setVoucherConfirmation(r.purchase);
          setPage("Voucher confirmation");
          await refresh();
        } else if (r.status === "fulfilled") {
          if (r.result?.lines) {
            setLastOrder(r.result);
            setPage("Payment successful");
          } else {
            setMessage(
              `${r.result?.voucherCount ?? 0} vouchers generated successfully.`,
            );
            setPage("Vouchers");
          }
          await refresh();
        } else if (r.status === "cancelled")
          setMessage("Payment cancelled. Your vouchers have been released.");
        else
          setMessage(
            "Payment is still pending. Please check your account shortly.",
          );
        clearCheckoutParams();
      }
      if ((next.user || next.guest) && params.cancelled) {
        await api("/checkout/cancel", { id: params.cancelled });
        setMessage("Checkout cancelled. Your vouchers have been released.");
        clearCheckoutParams();
      }
    } catch (e) {
      setFatal(apiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [refresh]);
  useEffect(() => {
    void start();
  }, [start]);
  useEffect(() => {
    let refreshing = false;
    const update = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        await refresh();
      } catch {
        /* Keep the last usable screen during a temporary failure. */
      } finally {
        refreshing = false;
      }
    };
    const delay = page === "View cart" ? 0 : page === "Orders" ? 15000 : 60000;
    const interval = delay
      ? setInterval(() => {
          if (current.current.user && appIsVisible()) void update();
        }, delay)
      : undefined;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && page !== "View cart" && appIsVisible())
        void update();
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [refresh, page]);
  useEffect(() => {
    if (!drawer) return;
    slide.setValue(240);
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) =>
      Animated.timing(slide, {
        toValue: 0,
        duration: reduce ? 0 : 230,
        useNativeDriver: true,
      }).start(),
    );
  }, [drawer]);
  function back() {
    if (drawer) {
      setDrawer(false);
      return true;
    }
    const previous = stack.current.pop();
    if (previous) {
      setPage(previous);
      return true;
    }
    return false;
  }
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      back,
    );
    return () => subscription.remove();
  }, [drawer]);
  function changeStore(id: string) {
    if (id !== storeId && cart.length) {
      setMessage("Your cart was cleared because you selected another cafe.");
      setCart([]);
    }
    setStore(id);
  }
  async function reorder(order: Order) {
    if (!data.stores.some((store) => store.id === order.storeId)) {
      setMessage("This cafe is no longer available for orders.");
      return;
    }
    let menu: MenuItem[];
    try {
      menu = await loadMenu(order.storeId, true);
    } catch (e) {
      setMessage(apiErrorMessage(e));
      return;
    }
    const { lines, unavailable } = reorderCart(order, menu);
    if (!lines.length) {
      setMessage(
        "These items or their selected options are no longer available.",
      );
      return;
    }
    void api("/orders/order-again", {
      orderId: order.id,
      key: requestKey(),
    }).catch(() => {});
    setStore(order.storeId);
    setCart(lines);
    nav("View cart");
    if (unavailable.length)
      setMessage(
        `Some items or their selected options are no longer available and weren't added: ${unavailable.join(", ")}. Please review your cart.`,
      );
  }
  const owner = data.user?.role === "owner";
  const brandingStoreId = owner
    ? data.user?.storeId
    : page === "Payment successful"
      ? (lastOrder?.storeId ?? storeId)
      : page === "Menu item"
        ? (selectedItem?.storeId ?? storeId)
        : page === "Cafe menu" || page === "View cart"
          ? storeId
          : undefined;
  const brandingStore = data.stores.find(
    (store) => store.id === brandingStoreId,
  );
  const cafeLogo = cafePlan(brandingStore, data.tierPlans).brandedLogo
    ? brandingStore?.logo
    : undefined;
  const headerLogo = cafeLogo || data.appLogo || APP_LOGO;
  const headerLogoHeight = cafeLogo ? 30 : 56;
  const menu = navigationItems(data);
  function reviewVoucherPurchase(purchase: PendingVoucherPurchase) {
    setSelectedVoucherPurchase(purchase);
    nav("Review voucher order");
  }
  const title =
    page === "My Local Cafe"
      ? "My Local Cafe"
      : page === "Buy Vouchers" ||
          (page === "Generate vouchers" && data.user?.role === "customer")
        ? "Buy Vouchers"
        : page === "Review voucher order"
          ? "Generate vouchers"
          : page === "Menu item"
            ? (selectedItem?.subcategory ?? "Menu")
            : page === "Cafe menu"
              ? "Menu"
              : page === "Send feedback" || page === "Submit feedback"
                ? "Send your feedback"
                : page;
  const isAuth = page === "Sign up" || (!!data.user && !data.user.role);
  function navigation() {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: "#191919",
          paddingTop: 19,
          paddingHorizontal: 24,
          gap: 8,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close navigation"
          onPress={() => setDrawer(false)}
          style={{
            width: 44,
            height: 44,
            justifyContent: "center",
            alignSelf: "flex-end",
            marginRight: -10,
          }}
        >
          <Hamburger light />
        </Pressable>
        <View style={{ height: 12 }} />
        {menu.map((item) => (
          <Pressable
            key={item}
            accessibilityRole="button"
            accessibilityState={{
              selected: item === page,
            }}
            onPress={() => nav(item)}
            style={{
              minHeight: 44,
              justifyContent: "center",
              paddingHorizontal: 12,
              backgroundColor: item === page ? "#2c2c2c" : "transparent",
              borderRadius: 8,
            }}
          >
            <Copy style={{ color: "#f5f5f5", textAlign: "right" }}>{item}</Copy>
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: page === "FAQ" }}
          onPress={() => nav("FAQ")}
          style={{
            padding: 12,
            minHeight: 44,
            borderRadius: 8,
            backgroundColor: page === "FAQ" ? "#2c2c2c" : "transparent",
          }}
        >
          <Copy style={{ color: "#f5f5f5", textAlign: "right" }}>FAQ</Copy>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => (data.user ? void run(logout) : nav("Sign up"))}
          style={{
            padding: 12,
            minHeight: 44,
          }}
        >
          <Copy style={{ color: "#f5f5f5", textAlign: "right" }}>
            {data.user ? "Log out" : "Sign in"}
          </Copy>
        </Pressable>
        {!data.user && (
          <Pressable
            accessibilityRole="button"
            onPress={() => nav("Register my business")}
            style={{
              padding: 12,
              minHeight: 44,
              borderRadius: 8,
              backgroundColor:
                page === "Register my business" ? "#2c2c2c" : "transparent",
            }}
          >
            <Copy style={{ color: "#f5f5f5", textAlign: "right" }}>
              Register my business
            </Copy>
          </Pressable>
        )}
      </View>
    );
  }
  let content: React.ReactNode;
  switch (page) {
    case "Register my business":
      content = <BusinessRegistration />;
      break;
    case "Verify business email":
      content = (
        <BusinessVerification key={businessToken} token={businessToken} />
      );
      break;
    case "FAQ":
      content = <FAQ />;
      break;
    case "How to use":
      content = <HowToUse />;
      break;
    case "Orders":
    case "Order history":
      content = (
        <Orders
          history={page === "Order history"}
          data={data}
          owner={owner}
          reorder={reorder}
          reviewVoucherPurchase={reviewVoucherPurchase}
          complete={(id) =>
            void run(async () => {
              await api("/orders/complete", { id });
              await refresh();
            })
          }
          cancel={(id) =>
            void run(async () => {
              await api("/orders/cancel", { id });
              await refresh();
            })
          }
        />
      );
      break;
    case "Menu":
      content = <MenuBuilder />;
      break;
    case "Vouchers":
      content = <Vouchers />;
      break;
    case "Buy Vouchers":
    case "Generate vouchers":
      content = <GenerateVouchers />;
      break;
    case "Voucher confirmation":
      content = <VoucherConfirmation />;
      break;
    case "Review voucher order":
      content =
        selectedVoucherPurchase &&
        owner &&
        selectedVoucherPurchase.storeId === data.user?.storeId ? (
          <GenerateVouchers
            key={selectedVoucherPurchase.id}
            purchase={selectedVoucherPurchase}
          />
        ) : (
          <Empty>Select a voucher order to review.</Empty>
        );
      break;
    case "Profile":
      content = <Profile />;
      break;
    case "Settings":
      content = <Settings />;
      break;
    case "Order report":
      content =
        owner && ownerReport && ownerReport.storeId === data.user?.storeId ? (
          <OrderReport report={ownerReport} />
        ) : (
          <Empty>Generate an order report from Settings.</Empty>
        );
      break;
    case "Payment method":
      content = <PaymentMethods />;
      break;
    case "Feedback":
    case "Send feedback":
    case "Submit feedback":
      content = <Feedback />;
      break;
    case "Payment integration": {
      const cafe = data.stores.find((store) => store.id === data.user?.storeId);
      content =
        owner && cafe ? (
          <SquareIntegrationPage store={cafe} />
        ) : (
          <Empty>Select your cafe in the owner account.</Empty>
        );
      break;
    }
    case "My Local Cafe":
      content = <MyCafe />;
      break;
    case "Cafe menu":
      content = <CafeMenu />;
      break;
    case "Menu item":
      content = <MenuItemScreen key={selectedItem?.id} />;
      break;
    case "View cart":
      content = <Cart />;
      break;
    case "Account created":
      content = <AccountCreated />;
      break;
    case "Payment successful":
      content = <Success />;
      break;
    default:
      content = <Empty>Choose a page from the menu.</Empty>;
  }
  return (
    <AppContext.Provider
      value={{
        ownerReport,
        setOwnerReport,
        data,
        refresh,
        loadMenu,
        nav,
        goBack: back,
        reviewVoucherPurchase,
        scrollToTop,
        page,
        run,
        notice: setMessage,
        selectedItem,
        setSelectedItem,
        cart,
        setCart,
        storeId,
        setStoreId: changeStore,
        lastOrder,
        setLastOrder,
        voucherConfirmation,
        setVoucherConfirmation,
        logout,
      }}
    >
      <SafeAreaView
        style={{ flex: 1, backgroundColor: isAuth ? "#e8e8e8" : "#fff" }}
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
            <ActivityIndicator color="#2c2c2c" size="large" />
            <Copy>{APP_LOADING_TEXT}</Copy>
          </View>
        ) : fatal ? (
          <Section
            style={{
              flex: 1,
              justifyContent: "center",
              maxWidth: 480,
              alignSelf: "center",
            }}
          >
            <Heading>Unable to connect</Heading>
            <Copy>{fatal}</Copy>
            <Btn onPress={() => void start()}>Try again</Btn>
          </Section>
        ) : isAuth ? (
          <Transition route="auth">
            <Auth />
          </Transition>
        ) : (
          <View style={{ flex: 1, flexDirection: "row" }}>
            <View
              style={{
                flex: 1,
                minWidth: 0,
                backgroundColor: page === "Orders" ? "#e8e8e8" : "#fff",
              }}
            >
              <View
                style={{
                  height: 120,
                  backgroundColor: "#fff",
                  borderBottomWidth: 0,
                }}
              >
                {cart.length > 0 && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`View cart, ${cart.reduce((total, line) => total + line.quantity, 0)} items`}
                    onPress={() => nav("View cart")}
                    style={{
                      position: "absolute",
                      top: 19,
                      right: 66,
                      width: 44,
                      height: 44,
                      justifyContent: "center",
                      alignItems: "center",
                    }}
                  >
                    <CartIcon />
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open navigation"
                  onPress={() => setDrawer(true)}
                  style={{
                    position: "absolute",
                    top: 19,
                    right: 14,
                    width: 44,
                    height: 44,
                    justifyContent: "center",
                    alignItems: "center",
                  }}
                >
                  <Hamburger />
                </Pressable>
                {stack.current.length > 0 && page !== home(data) && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Back"
                    onPress={() => back()}
                    style={{
                      position: "absolute",
                      top: 20,
                      left: 16,
                      minHeight: 44,
                      justifyContent: "center",
                    }}
                  >
                    <Row style={{ gap: 4 }}>
                      <Asset
                        name="16-371-imgImage2.png"
                        width={15}
                        height={15}
                        style={{ transform: [{ rotate: "180deg" }] }}
                      />
                      <Copy>Back</Copy>
                    </Row>
                  </Pressable>
                )}
                {page !== "Orders" && (
                  <Asset
                    name={
                      page === "Menu"
                        ? "29-678-imgLine5.svg"
                        : page === "Profile"
                          ? "78-514-imgLine5.svg"
                          : page === "Feedback" ||
                              page === "Send feedback" ||
                              page === "Submit feedback"
                            ? "104-231-imgLine5.svg"
                            : page === "Generate vouchers"
                              ? "16-487-imgLine5.svg"
                              : "168-490-imgLine5.svg"
                    }
                    width={width}
                    height={1}
                    style={{ position: "absolute", bottom: 0, left: 0 }}
                  />
                )}
                {!!headerLogo && (
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      bottom: 54,
                      left: cart.length > 0 ? 110 : 90,
                      right: cart.length > 0 ? 110 : 90,
                      height: headerLogoHeight,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <AppLogo
                      uri={headerLogo}
                      label={cafeLogo ? "Cafe logo" : `${APP_NAME} logo`}
                      maxWidth={width - (cart.length > 0 ? 220 : 180)}
                      maxHeight={headerLogoHeight}
                    />
                  </View>
                )}
                <Heading
                  accessibilityRole="header"
                  style={{
                    textAlign: "center",
                    position: "absolute",
                    bottom: 17,
                    left: 0,
                    right: 0,
                    pointerEvents: "none",
                  }}
                >
                  {title}
                </Heading>
              </View>
              <Transition route={page}>
                <ScrollView
                  onScroll={notifyMenuScroll}
                  scrollEventThrottle={100}
                  ref={scroll}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ flexGrow: 1 }}
                >
                  <View
                    style={{
                      width: "100%",
                      maxWidth: desktop ? (page === "Orders" ? 700 : 760) : 760,
                      alignSelf: "center",
                      flex: 1,
                    }}
                  >
                    {content}
                  </View>
                </ScrollView>
              </Transition>
              {page === "Orders" && (
                <View
                  style={{
                    paddingVertical: 28,
                    paddingHorizontal: 20,
                    alignItems: "center",
                  }}
                >
                  <Btn
                    style={{ width: 272, maxWidth: "100%" }}
                    onPress={() => nav("Order history")}
                  >
                    Order history
                  </Btn>
                </View>
              )}
            </View>
          </View>
        )}
        <OrderReadyNotification key={data.user?.id ?? "guest"} />
        <Modal
          visible={drawer}
          transparent
          animationType="none"
          onRequestClose={() => setDrawer(false)}
        >
          <View style={{ flex: 1, flexDirection: "row" }}>
            <Pressable
              accessibilityLabel="Close navigation backdrop"
              accessibilityRole="button"
              onPress={() => setDrawer(false)}
              style={{ flex: 1, backgroundColor: "rgba(0,0,0,.08)" }}
            />
            <Animated.View
              accessibilityViewIsModal
              style={{ width: 240, transform: [{ translateX: slide }] }}
            >
              {navigation()}
            </Animated.View>
          </View>
        </Modal>
        <Dialog
          visible={!!message}
          title={message === "Menu updated." ? message : APP_NAME}
          onClose={() => setMessage("")}
        >
          {message !== "Menu updated." && <Copy>{message}</Copy>}
          <Btn onPress={() => setMessage("")}>OK</Btn>
        </Dialog>
        {busy && (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel="Processing"
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: "rgba(255,255,255,.45)",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <ActivityIndicator size="large" color="#2c2c2c" />
          </View>
        )}
      </SafeAreaView>
    </AppContext.Provider>
  );
}
function Hamburger({ light = false }: { light?: boolean }) {
  return (
    <View style={{ width: 28, gap: 5 }}>
      {[1, 2, 3].map((n) => (
        <View
          key={n}
          style={{
            height: 3,
            borderRadius: 2,
            backgroundColor: light ? "#fff" : "#2c2c2c",
          }}
        />
      ))}
    </View>
  );
}
function Orders({
  history,
  data,
  owner,
  complete,
  cancel,
  reorder,
  reviewVoucherPurchase,
}: {
  history: boolean;
  data: Bootstrap;
  owner: boolean;
  complete: (id: string) => void;
  cancel: (id: string) => void;
  reorder: (order: Order) => void;
  reviewVoucherPurchase: (purchase: PendingVoucherPurchase) => void;
}) {
  const [now, setNow] = useState(Date.now);
  const [cancelChoice, setCancelChoice] = useState<Order | null>(null);
  useEffect(() => {
    if (!owner || history) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [owner, history]);
  const orders = data.orders.filter((o) =>
    owner
      ? history
        ? o.status !== "incoming" &&
          new Date(o.completedAt ?? o.createdAt).toDateString() ===
            new Date().toDateString()
        : o.status === "incoming"
      : true,
  );
  const rows = [
    ...orders.map((order) => ({
      kind: "order" as const,
      order,
      createdAt: order.createdAt,
    })),
    ...(owner && !history
      ? (data.pendingVoucherPurchases ?? [])
          .filter((purchase) => purchase.storeId === data.user?.storeId)
          .map((purchase) => ({
            kind: "voucher" as const,
            purchase,
            createdAt: purchase.createdAt,
          }))
      : []),
  ].sort((a, b) =>
    a.kind === b.kind
      ? b.createdAt - a.createdAt
      : a.kind === "voucher"
        ? 1
        : -1,
  );
  return (
    <Section style={{ gap: 30 }}>
      <Dialog
        visible={!!cancelChoice}
        title="Cancel order?"
        onClose={() => setCancelChoice(null)}
      >
        <Copy>
          Cancel the order for {cancelChoice?.customer}? Customers with order
          notifications enabled will be notified.
        </Copy>
        <Small>
          Cancelling changes the order status. It does not refund a payment or
          return voucher credit. Arrange any refund with the customer.
        </Small>
        <Btn
          onPress={() => {
            if (cancelChoice) cancel(cancelChoice.id);
            setCancelChoice(null);
          }}
        >
          Cancel order
        </Btn>
        <Btn outline onPress={() => setCancelChoice(null)}>
          Keep order
        </Btn>
      </Dialog>
      {!rows.length && (
        <Empty>
          {history ? "No orders in your history yet." : "No orders yet"}
        </Empty>
      )}
      {rows.map((row, i) => {
        if (row.kind === "voucher")
          return (
            <Pressable
              key={row.purchase.id}
              accessibilityRole="button"
              accessibilityLabel={`Review voucher order for ${row.purchase.email}`}
              onPress={() => reviewVoucherPurchase(row.purchase)}
              style={{
                padding: 24,
                minHeight: 100,
                borderWidth: 2,
                borderColor: "#000",
                borderRadius: 10,
                backgroundColor: "#fff",
                flexDirection: "row",
                alignItems: "center",
                gap: 16,
              }}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 10 }}>
                <Copy style={{ textAlign: "center", fontWeight: "700" }}>
                  Voucher order
                </Copy>
                <Copy style={{ textAlign: "center" }}>
                  {row.purchase.quantity} x vouchers worth{" "}
                  {money(row.purchase.amount, row.purchase.currency)} each
                </Copy>
                <Copy style={{ textAlign: "center" }}>
                  {row.purchase.email}
                </Copy>
                <Small style={{ textAlign: "center" }}>
                  Awaiting cash payment ·{" "}
                  {money(row.purchase.total, row.purchase.currency)}
                </Small>
              </View>
              <Copy
                style={{
                  fontSize: 30,
                  lineHeight: 36,
                  fontWeight: "700",
                  opacity: 0.3,
                  textAlign: "right",
                  flexShrink: 0,
                }}
              >
                {orderAge(row.createdAt, now)}
              </Copy>
            </Pressable>
          );
        const o = row.order;
        return (
          <View
            key={o.id}
            style={{
              padding: 24,
              gap: 10,
              minHeight: 100,
              justifyContent: "center",
              backgroundColor: "#fff",
              borderRadius: 10,
              borderWidth: owner || history || i === 0 ? 2 : 0,
              borderColor: history ? "#b3b3b3" : "#000",
            }}
          >
            <Pressable
              accessibilityRole={owner && !history ? "button" : undefined}
              accessibilityLabel={
                owner && !history
                  ? `Complete order for ${o.customer}`
                  : undefined
              }
              disabled={!owner || history}
              onPress={() => complete(o.id)}
              style={{
                flexDirection: owner && !history ? "row" : "column",
                alignItems: owner && !history ? "center" : "stretch",
                gap: 16,
              }}
            >
              <View
                style={{
                  flex: owner && !history ? 1 : undefined,
                  minWidth: 0,
                  gap: 10,
                }}
              >
                {o.lines.map((l, j) => (
                  <Copy key={j} style={{ textAlign: "center" }}>
                    {l.quantity} x {l.name}
                    {l.description ? ", " + l.description : ""}
                    {l.note ? `\nNote: ${l.note}` : ""}
                  </Copy>
                ))}
                <Copy style={{ fontWeight: "700", textAlign: "center" }}>
                  {o.customer.includes("@")
                    ? o.customer
                    : o.customer
                        .split(" ")
                        .map((n, j) => (j === 0 ? n : n[0] + "."))
                        .join(" ")}
                </Copy>
                {!owner && (
                  <Small style={{ textAlign: "center" }}>
                    Order #{o.orderNumber ?? "—"}
                  </Small>
                )}
                {!owner && (
                  <Small style={{ textAlign: "center" }}>
                    {new Date(o.createdAt).toLocaleString("en-AU", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </Small>
                )}
              </View>
              {owner && !history && (
                <Copy
                  style={{
                    fontSize: 30,
                    lineHeight: 36,
                    fontWeight: "700",
                    opacity: 0.3,
                    textAlign: "right",
                    flexShrink: 0,
                  }}
                >
                  {orderAge(o.createdAt, now)}
                </Copy>
              )}
            </Pressable>
            {owner && !history && (
              <Row>
                <Btn style={{ flex: 1 }} onPress={() => complete(o.id)}>
                  Complete order
                </Btn>
                <Btn
                  outline
                  style={{ flex: 1 }}
                  onPress={() => setCancelChoice(o)}
                >
                  Cancel order
                </Btn>
              </Row>
            )}
            {(!owner || history) && (
              <Small style={{ textAlign: "center" }}>
                {o.status === "cancelled"
                  ? "Cancelled"
                  : o.status === "done"
                    ? "Completed"
                    : o.readyNotificationAt
                      ? "Ready to collect"
                      : "Preparing your order"}
              </Small>
            )}
            {!owner && history && (
              <Btn onPress={() => reorder(o)}>Order again</Btn>
            )}
          </View>
        );
      })}
    </Section>
  );
}
