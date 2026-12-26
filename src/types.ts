export type Role = "owner" | "customer" | "admin";
export interface User {
  tier?: import("./tiers").TierId;
  emailVerificationRequired?: boolean;
  emailVerifiedAt?: number;
  guest?: boolean;
  id: string;
  email: string;
  role?: Role;
  name: string;
  companyName?: string;
  lastOrderName?: string;
  phone: string;
  storeId?: string;
  orderNotifications: boolean;
  announcements: boolean;
  stripeCustomer?: string;
  disabled?: boolean;
  cardPaymentsDisabled?: boolean;
  adminAccount?: boolean;
}
export interface Store {
  reportTimeZone?: string;
  registrationPending?: boolean;
  coffeeRewardTarget?: number;
  showCoffeeRewards?: boolean;
  id: string;
  ownerId: string;
  name: string;
  address: string;
  phone: string;
  currency: string;
  logo: string;
  banner?: string;
  tier: import("./tiers").TierId | "free" | "paid";
  subscription: string;
  onlinePaymentsEnabled?: boolean;
  onlinePaymentsAvailable?: boolean;
  paymentProvider?: "square";
  paymentEnvironment?: "sandbox" | "production";
}
export interface SquareIntegrationStatus {
  environment: "sandbox" | "production";
  locationId: string;
  applicationId: string;
  configured: boolean;
  locationName?: string;
}
export interface SquareConfigurations {
  activeEnvironment: "sandbox" | "production" | null;
  sandbox: SquareIntegrationStatus;
  production: SquareIntegrationStatus;
}
export interface Variation {
  id: string;
  name: string;
  amount: number;
}
export interface MenuGroup {
  id: string;
  name: string;
  allowMultiple?: boolean;
  variations: Variation[];
}
export interface MenuItem {
  image?: string;
  id: string;
  storeId: string;
  category: string;
  subcategory: string;
  groups: MenuGroup[];
  template?: boolean;
}
export interface CartLine {
  itemId: string;
  selections: Record<string, string | string[]>;
  quantity: number;
  note: string;
}
export interface OrderLine extends CartLine {
  category?: string;
  coffeeEligible?: boolean;
  name: string;
  description: string;
  unitAmount: number;
}
export interface Order {
  orderNumber?: string;
  customerEmail?: string;
  customerPhone?: string;
  coffeePurchased?: number;
  coffeeRewardsRedeemed?: number;
  coffeeRewardAmount?: number;
  coffeeRewardCost?: number;
  id: string;
  storeId: string;
  userId: string;
  customer: string;
  lines: OrderLine[];
  total: number;
  voucherAmount: number;
  status: "incoming" | "done" | "cancelled";
  createdAt: number;
  completedAt?: number;
  readyAt?: number;
  readyNotificationAt?: number;
  readyNotificationReadAt?: number;
  cancelledAt?: number;
  cancelledNotificationAt?: number;
  cancelledNotificationReadAt?: number;
  payment: string;
}
export interface Voucher {
  id: string;
  code: string;
  storeId: string;
  balance: number;
  initialAmount: number;
  expiresAt: number;
  email?: string;
  reservedBy?: string;
}
export type VerifiedVoucher = Pick<
  Voucher,
  "id" | "code" | "storeId" | "balance" | "expiresAt"
> & { currency: string };
export interface Feedback {
  senderRole?: Role;
  storeId?: string;
  storeName?: string;
  ownerDeletedAt?: number;
  adminDeletedAt?: number;
  id: string;
  userId: string;
  email: string;
  rating: number;
  subject: string;
  message: string;
  createdAt: number;
}
export interface PendingVoucherPurchase {
  orderNumber?: string;
  id: string;
  storeId: string;
  email: string;
  quantity: number;
  amount: number;
  total: number;
  currency: string;
  expiresAt: number;
  createdAt: number;
}
export interface VoucherPurchaseConfirmation {
  orderNumber?: string;
  checkoutId: string;
  storeId: string;
  quantity: number;
  amount: number;
  total: number;
  currency: string;
  email: string;
  expiresAt: number;
  pendingCash: boolean;
  vouchers?: { code: string; balance: number; expiresAt: number }[];
}
export interface Bootstrap {
  tierPlans?: import("./tiers").TierPlans;
  coffeeRewards?: CoffeeRewardProgress[];
  user: User | null;
  guest?: boolean;
  guestEmail?: string;
  appLogo?: string;
  stores: Store[];
  menu: MenuItem[];
  orders: Order[];
  vouchers: Voucher[];
  pendingVoucherPurchases?: PendingVoucherPurchase[];
  templates: MenuItem[];
  demo: boolean;
  testingModeAvailable?: boolean;
  testEmailSignInAvailable?: boolean;
  paymentsEnabled: boolean;
  paymentWarning?: string;
  cards: SavedCard[];
  feedback?: Feedback[];
  users?: User[];
  logs?: import("./error-logs").ErrorLog[];
  settings?: {
    subscriptionPrice: number;
    defaultLogo?: string;
    tierPlans?: import("./tiers").TierPlans;
  };
  builds?: { id: string; storeId: string; name: string; createdAt: number }[];
}
export interface CoffeeRewardProgress {
  storeId: string;
  target: number;
  purchased: number;
  redeemed: number;
  available: number;
  stamps: number;
  reserved: number;
}
export interface SavedCard {
  id: string;
  brand: string;
  last4: string;
  exp_month: number;
  exp_year: number;
  name?: string;
  storeId?: string;
  provider?: "stripe" | "square" | "testing";
  usable?: boolean;
}
export const emailValid = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
export const money = (n: number, currency = "AUD") =>
  new Intl.NumberFormat("en-AU", { style: "currency", currency }).format(
    n / 100,
  );
export const validity = (n: number) =>
  new Date(n - 1).toLocaleDateString("en-AU", {
    timeZone: "UTC",
    month: "2-digit",
    year: "2-digit",
  });
