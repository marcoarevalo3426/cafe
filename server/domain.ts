import { passwordRecoveryEmail } from "./password-recovery-email";
import { menuAssetHash, readMenuImage, storeMenuImage } from "./menu-assets";
import {
  queueSquareOrder,
  requestSquareOrderState,
} from "./square-order-outbox";
import { defaultAppLogo } from "../src/brand-logo";
import {
  TIER_IDS,
  TIER_LABELS,
  normalizeTier,
  tierPlans,
  menuUsage,
  type TierId,
  type TierPlan,
  type TierPlans,
} from "../src/tiers";
import { Monitoring, AuditedStorage } from "./monitoring";
import {
  PASSWORD_RECOVERY_MESSAGE,
  type PasswordRecoveryResult,
} from "../src/password-recovery";
import {
  cafeTimeZone,
  cachedCafeTimeZone,
  cafeTimeZoneKey,
} from "./cafe-timezone";
import {
  randomBytes,
  randomInt,
  randomUUID,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import type { Storage, Otp, Session } from "./storage";
import { verificationEmail } from "./verification-email";
import { welcomeEmail } from "./welcome-email";
import { accountAccessEmail, accountLinks } from "./account-access-email";
import { buildOrderReport } from "./order-reports";
import { buildOrderTrends } from "./order-trends";
import {
  buildCustomerActivity,
  type CustomerActivityEvent,
} from "./customer-activity";
import { activityDates, type ActivityPeriod } from "../src/customer-activity";
import { calendarDateRange, reportDateRange } from "../src/order-reports";
import {
  ADMIN_LOG_LIMIT,
  type AdminFeedbackReport,
  type AdminLogReport,
  type ErrorLog,
} from "../src/admin-reports";
import {
  categorizeErrorLog,
  errorLogCategory,
  isErrorLogCategory,
  type ErrorLogCategory,
  type AdminErrorLogList,
} from "../src/error-logs";
import { nextOrderNumber } from "./order-numbers";
import {
  purchaseReceipt,
  receiptLogo,
  type EmailAttachment,
  type ReceiptDetails,
} from "./purchase-receipt";
import {
  coffeeRewardTarget,
  MAX_COFFEE_REWARD_TARGET,
  isCoffeeItem,
  purchasedCoffees,
  coffeeRewardDiscount,
} from "../src/coffee-rewards";
import {
  passwordRecord,
  recoveryPasswordRecord,
  type PasswordResetRecord,
  passwordMatches,
  passwordNeedsUpgrade,
  upgradedPasswordRecord,
  temporaryPassword,
  type PasswordRecord,
} from "./passwords";
import {
  testEmailSignInEnabled,
  emailVerificationExempt,
} from "./test-email-sign-in";
import {
  adminEmails,
  isAdminAccount,
  isAdminEmail,
} from "../src/allowed-accounts";
import { isOrderName } from "../src/order-name";
import { variationIds } from "../src/menu-selections";
import { customerCompanyProfile } from "./customer-profile";
import prebuiltMenuData from "./prebuilt-menu-data.json";
import {
  prebuiltMenuCategories,
  type PrebuiltMenuCategory,
} from "../src/prebuilt-menu-categories";
import {
  cardPaymentsAllowed,
  cardPaymentsDisabledMessage,
} from "../src/payment-policy";
import {
  emailValid,
  type User,
  type Store,
  type MenuItem,
  type Order,
  type CartLine,
  type Voucher,
  type Role,
  type Feedback,
  type Bootstrap,
  type VerifiedVoucher,
} from "../src/types";
export class AppError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function assert(
  condition: unknown,
  message: string,
  status = 400,
): asserts condition {
  if (!condition) throw new AppError(message, status);
}
export const id = () => randomUUID();
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export const text = (s: unknown, max = 160) => {
  assert(
    typeof s === "string" && s.trim().length > 0 && s.trim().length <= max,
    "Please check the required fields.",
  );
  return s.trim();
};
export const email = (s: unknown) => {
  const value = text(s, 254).toLowerCase();
  assert(emailValid(value), "Invalid email address. Please try again.");
  return value;
};
export const integer = (n: unknown, min: number, max: number) => {
  assert(
    typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max,
    `Enter a whole number between ${min} and ${max}.`,
  );
  return n;
};
export const admins = new Set<string>(adminEmails);
export interface Job {
  id: string;
  type: "email" | "push";
  to: string;
  subject: string;
  message: string;
  html?: string;
  attachments?: EmailAttachment[];
  data?: Record<string, string>;
  createdAt: number;
  attempts: number;
  nextAttempt?: number;
  sentAt?: number;
  error?: string;
}
export interface Checkout {
  orderNumber?: string;
  payment?: string;
  id: string;
  userId: string;
  storeId: string;
  type: "order" | "vouchers";
  amount: number;
  currency: string;
  status: "pending" | "fulfilled" | "cancelled";
  createdAt: number;
  payload: any;
  stripeId?: string;
  stripePaymentIntent?: string;
  square?: import("./square").SquareCheckout;
  result?: any;
  key: string;
}
interface CoffeeBalance {
  id: string;
  userId: string;
  storeId: string;
  purchased: number;
  redeemed: number;
  spent: number;
}
const templateNames: Record<string, string[]> = Object.fromEntries(
  prebuiltMenuCategories.map((category) => [
    category,
    prebuiltMenuData[category].map((item) => item.subcategory),
  ]),
);
export class Domain {
  public readonly monitoring: Monitoring;
  constructor(
    public db: Storage,
    public demo = false,
  ) {
    this.monitoring = new Monitoring(this);
    this.db = new AuditedStorage(db, this.monitoring);
  }
  private async coffeeBalance(
    userId: string,
    store: Store,
  ): Promise<CoffeeBalance> {
    const key = `${store.id}:${userId}`;
    const existing = await this.db.get<CoffeeBalance>("coffeeLoyalty", key);
    if (existing) return existing;
    const menu = await this.db.list<MenuItem>("menu");
    const orders = (await this.db.list<Order>("orders")).filter(
      (o) => o.userId === userId && o.storeId === store.id,
    );
    const balance = {
      id: key,
      userId,
      storeId: store.id,
      purchased: orders.reduce((n, o) => n + purchasedCoffees(o, menu), 0),
      redeemed: orders.reduce((n, o) => n + (o.coffeeRewardsRedeemed ?? 0), 0),
      spent: orders.reduce((n, o) => n + (o.coffeeRewardCost ?? 0), 0),
    };
    if (balance.purchased || balance.redeemed)
      await this.db.put("coffeeLoyalty", balance);
    return balance;
  }
  async coffeeProgress(userId: string, store: Store) {
    return this.db.atomic(async () => {
      const balance = await this.coffeeBalance(userId, store);
      const reservations = (await this.db.list<Checkout>("checkouts")).filter(
        (c) =>
          c.userId === userId &&
          c.storeId === store.id &&
          c.status === "pending" &&
          c.payload.coffeeRewardUsed,
      );
      const reservedCost = reservations.reduce(
        (n, c) => n + (c.payload.coffeeRewardCost ?? 0),
        0,
      );
      const credit = Math.max(
        0,
        balance.purchased - balance.spent - reservedCost,
      );
      const target = coffeeRewardTarget(store.coffeeRewardTarget);
      return {
        storeId: store.id,
        target,
        purchased: balance.purchased,
        redeemed: balance.redeemed,
        available: Math.floor(credit / target),
        stamps: Math.min(target, credit),
        reserved: reservations.length,
      };
    });
  }
  async saveCafeCurrency(user: User, storeId: string, currency: unknown) {
    this.require(user, ["owner"]);
    return this.db.atomic(async () => {
      const store = await this.ownedStore(user, storeId);
      assert(
        ["AUD", "USD", "NZD", "GBP", "EUR"].includes(String(currency)),
        "Select a supported currency.",
      );
      if (currency !== store.currency) {
        assert(
          !store.onlinePaymentsEnabled,
          "Deactivate online payments before changing currency.",
          409,
        );
        for (const kind of ["orders", "vouchers", "checkouts"])
          assert(
            !(await this.db.list<{ storeId: string }>(kind)).some(
              (row) => row.storeId === store.id,
            ),
            "Currency cannot change while orders, vouchers or checkouts exist.",
            409,
          );
      }
      return this.db.put("stores", { ...store, currency: currency as string });
    });
  }
  async saveCoffeeRewards(
    user: User,
    storeId: string,
    target: unknown,
    showCoffeeRewards?: unknown,
  ) {
    return this.db.atomic(async () => {
      const store = await this.ownedStore(user, storeId);
      assert(
        showCoffeeRewards === undefined ||
          typeof showCoffeeRewards === "boolean",
        "Choose whether to show coffee rewards on the cafe menu.",
      );
      return this.db.put("stores", {
        ...store,
        coffeeRewardTarget: integer(target, 1, MAX_COFFEE_REWARD_TARGET),
        ...(showCoffeeRewards !== undefined ? { showCoffeeRewards } : {}),
      });
    });
  }
  async queue(
    type: Job["type"],
    to: string,
    subject: string,
    message: string,
    data?: Record<string, string>,
    html?: string,
    attachments?: EmailAttachment[],
  ) {
    return await this.db.put("jobs", {
      id: id(),
      type,
      to,
      subject,
      message,
      ...(html ? { html } : {}),
      ...(attachments?.length ? { attachments } : {}),
      data,
      createdAt: Date.now(),
      attempts: 0,
    } as Job);
  }
  async log(
    message: string,
    category: ErrorLogCategory = errorLogCategory({ message }),
  ) {
    await this.db.put("logs", {
      id: id(),
      message,
      category,
      createdAt: Date.now(),
    });
  }
  private async queueReceipt(
    to: string,
    details: ReceiptDetails,
    attachments: EmailAttachment[],
  ) {
    const receipt = purchaseReceipt(details, attachments);
    await this.queue(
      "email",
      to,
      receipt.subject,
      receipt.message,
      undefined,
      receipt.html,
      receipt.attachments,
    );
  }
  async requestCode(raw: unknown) {
    const address = email(raw);
    const code = String(randomInt(0, 1000000)).padStart(6, "0"),
      salt = randomBytes(16).toString("hex");
    await this.db.atomic(async () => {
      const existing = await this.db.get<Otp>("otp", address);
      assert(
        !existing || Date.now() - existing.created >= 30000,
        "Please wait 30 seconds before requesting another code.",
        429,
      );
      await this.db.put("otp", {
        id: address,
        hash: digest(salt + code),
        salt,
        expires: Date.now() + 180000,
        attempts: 0,
        created: Date.now(),
      });
      const verification = verificationEmail(code);
      await this.queue(
        "email",
        address,
        verification.subject,
        verification.message,
        undefined,
        verification.html,
      );
    });
    return {
      expiresAt: Date.now() + 180000,
      ...(this.demo ? { developmentCode: code } : {}),
    };
  }
  async verify(raw: unknown, code: unknown) {
    const address = email(raw);
    await this.consumeCode(address, code);
    return this.signIn(address);
  }
  async signInWithEmail(
    raw: unknown,
    password?: unknown,
    audience?: "admin" | "main",
  ) {
    let address: string;
    try {
      address = email(raw);
    } catch (error) {
      await this.monitoring.activity(
        "failed_sign_in",
        "Sign-in rejected: invalid email format.",
        {
          actor: { id: "unverified", email: "", role: "unverified" },
          target: audience ?? "account",
        },
      );
      throw error;
    }
    const result = await this.db.atomic(async () => {
      const stored = (await this.db.list<User>("users")).find(
        (u) => u.email === address,
      );
      if (!stored || stored.disabled) return null;
      const isAdmin = this.accountUser(stored).role === "admin";
      if (
        (audience === "admin" && !isAdmin) ||
        (audience === "main" && isAdmin)
      )
        return null;
      const credentials = await this.db.get<PasswordRecord>(
        "passwords",
        stored.id,
      );
      const now = Date.now();
      const activeCredential =
        credentials &&
        (!credentials.recoveryExpiresAt ||
          (credentials.recoveryExpiresAt > now &&
            (credentials.failedAttempts ?? 0) < 5));
      if (activeCredential && (await passwordMatches(credentials, password))) {
        if (passwordNeedsUpgrade(credentials))
          await this.db.put(
            "passwords",
            await upgradedPasswordRecord(credentials, password as string),
          );
        return this.createSession(stored);
      }
      if (
        credentials?.recoveryExpiresAt &&
        credentials.recoveryExpiresAt > now &&
        (credentials.failedAttempts ?? 0) < 5
      )
        await this.db.put("passwords", {
          ...credentials,
          failedAttempts: (credentials.failedAttempts ?? 0) + 1,
        });
      const reset = await this.db.get<PasswordResetRecord>(
        "passwordResets",
        stored.id,
      );
      if (
        reset &&
        reset.email === stored.email &&
        reset.expires > now &&
        reset.attempts < 5 &&
        typeof password === "string" &&
        /^\d{7}$/.test(password)
      ) {
        if (await passwordMatches(reset, password)) {
          const accepted = passwordNeedsUpgrade(reset)
            ? await upgradedPasswordRecord(reset, password)
            : reset;
          await this.revokeSessions(stored.id);
          await this.db.put<PasswordRecord>("passwords", {
            id: stored.id,
            salt: accepted.salt,
            hash: accepted.hash,
            algorithm: accepted.algorithm,
            version: accepted.version,
            temporary: true,
            recoveryExpiresAt: reset.expires,
            failedAttempts: 0,
          });
          await this.db.delete("passwordResets", stored.id);
          await this.invalidateAccessEmails(stored.email);
          return this.createSession(stored);
        }
        await this.db.put("passwordResets", {
          ...reset,
          attempts: reset.attempts + 1,
        });
      }
      return null;
    });
    // Reject after the transaction commits so failed recovery attempts are retained.
    if (!result)
      await this.monitoring.activity(
        "failed_sign_in",
        "Sign-in rejected: incorrect credentials or account type.",
        {
          actor: { id: "unverified", email: address, role: "unverified" },
          target: audience ?? "account",
        },
      );
    assert(result, "Incorrect email or password.", 403);
    return result;
  }
  async requestPasswordRecovery(
    raw: unknown,
    appUrl: string,
    audience?: "admin" | "main",
  ): Promise<PasswordRecoveryResult> {
    const address = email(raw);
    accountLinks(appUrl);
    const { password, record } =
      await recoveryPasswordRecord("pending-recovery");
    return this.db.atomic(async () => {
      const user = (await this.db.list<User>("users")).find(
        (u) => u.email === address,
      );
      const response = {
        ok: true as const,
        message: PASSWORD_RECOVERY_MESSAGE,
      };
      if (!user || user.disabled) return response;
      const isAdmin = this.accountUser(user).role === "admin";
      if (
        (audience === "admin" && !isAdmin) ||
        (audience === "main" && isAdmin)
      )
        return response;
      const now = Date.now();
      const previous = await this.db.get<PasswordResetRecord>(
        "passwordResets",
        user.id,
      );
      const limit = await this.db.get<{
        id: string;
        userId: string;
        expires: number;
        count: number;
      }>("passwordRecoveryLimits", user.id);
      if (
        (previous && now - previous.createdAt < 60000) ||
        (limit && limit.expires > now && limit.count >= 3)
      )
        return response;
      await this.db.put("passwordRecoveryLimits", {
        id: user.id,
        userId: user.id,
        expires: limit && limit.expires > now ? limit.expires : now + 3600000,
        count: limit && limit.expires > now ? limit.count + 1 : 1,
      });
      const expires = record.recoveryExpiresAt;
      await this.db.put<PasswordResetRecord>("passwordResets", {
        ...record,
        id: user.id,
        userId: user.id,
        email: address,
        expires,
        createdAt: now,
        attempts: 0,
      });
      for (const job of await this.db.list<Job>("jobs"))
        if (
          job.type === "email" &&
          job.to === address &&
          !job.sentAt &&
          job.data?.kind === "password-recovery"
        )
          await this.db.put("jobs", {
            ...job,
            sentAt: now,
            message: "Superseded account-access email. Content removed.",
            html: undefined,
            attachments: undefined,
          });
      const verificationUrl = user.emailVerificationRequired
        ? await this.createBusinessVerificationLink(user, appUrl, false)
        : undefined;
      const mail = passwordRecoveryEmail({
        name: user.name,
        email: address,
        password,
        appUrl,
        verificationUrl,
      });
      await this.queue(
        "email",
        address,
        mail.subject,
        mail.message,
        {
          kind: "password-recovery",
          sensitive: "true",
          expiresAt: String(expires),
        },
        mail.html,
      );
      return {
        ...response,
        ...(this.demo
          ? {
              developmentEmail: {
                temporaryPassword: password,
                signInUrl: mail.signInUrl,
              },
            }
          : {}),
      };
    });
  }

  private async revokeSessions(userId: string) {
    for (const session of await this.db.list<Session>("sessions"))
      if (!session.guest && session.userId === userId)
        await this.db.delete("sessions", session.id);
  }
  private async invalidateAccessEmails(address: string) {
    for (const job of await this.db.list<Job>("jobs"))
      if (
        job.type === "email" &&
        job.to === address &&
        !job.sentAt &&
        job.data?.sensitive === "true"
      )
        await this.db.put("jobs", {
          ...job,
          sentAt: Date.now(),
          message: "Superseded account-access email. Content removed.",
          html: undefined,
          attachments: undefined,
        });
  }
  private async createBusinessVerificationLink(
    user: User,
    appUrl: string,
    replace = true,
  ) {
    const token = randomBytes(32).toString("hex");
    for (const record of await this.db.list<any>("businessVerifications"))
      if (replace && record.userId === user.id)
        await this.db.delete("businessVerifications", record.id);
    await this.db.put("businessVerifications", {
      id: digest(token),
      userId: user.id,
      email: user.email,
      createdAt: Date.now(),
      expires: Date.now() + 86400000,
    });
    return accountLinks(appUrl, token);
  }
  private async verificationEmailForBusiness(
    user: User,
    password: string,
    appUrl: string,
  ) {
    const verificationUrl = await this.createBusinessVerificationLink(
      user,
      appUrl,
    );
    const store = user.storeId
      ? await this.db.get<Store>("stores", user.storeId)
      : undefined;
    const mail = accountAccessEmail({
      name: user.name,
      email: user.email,
      password,
      appUrl,
      verificationUrl,
      shopName: store?.name,
      shopAddress: store?.address,
    });
    await this.queue(
      "email",
      user.email,
      mail.subject,
      mail.message,
      { kind: "business-registration", sensitive: "true" },
      mail.html,
      mail.attachments,
    );
    return { verificationUrl, temporaryPassword: password };
  }
  async registerBusiness(body: any, appUrl: string) {
    const address = email(body?.email);
    const shopName = text(body?.shopName, 120),
      addressText = text(body?.address, 500),
      ownerName = text(body?.ownerName, 120);
    const password = temporaryPassword();
    const credentials = {
      ...(await passwordRecord(id(), password)),
      temporary: true,
    };
    return this.db.atomic(async () => {
      assert(
        !(await this.db.list<User>("users")).some(
          (user) => user.email === address,
        ),
        "An account already uses this email. Sign in or contact Admin to register your business.",
        409,
      );
      assert(
        !isAdminEmail(address),
        "Sign in to the existing staff account instead.",
        409,
      );
      const storeId = id();
      const user: User = {
        id: credentials.id,
        email: address,
        name: ownerName,
        phone: "",
        role: "owner",
        storeId,
        emailVerificationRequired: true,
        orderNotifications: true,
        announcements: true,
      };
      const store: Store = {
        id: storeId,
        ownerId: user.id,
        name: shopName,
        address: addressText,
        phone: "",
        currency: "AUD",
        logo: "",
        tier: "free",
        subscription: "Free",
        onlinePaymentsEnabled: false,
        registrationPending: true,
      };
      await this.db.put("users", user);
      await this.db.put("stores", store);
      await this.db.put("passwords", credentials);
      return {
        email: address,
        ...(await this.verificationEmailForBusiness(user, password, appUrl)),
      };
    });
  }
  async verifyBusinessEmail(raw: unknown) {
    assert(
      typeof raw === "string" && /^[a-f0-9]{64}$/.test(raw),
      "This verification link is invalid or has expired.",
      400,
    );
    return this.db.atomic(async () => {
      const token = await this.db.get<any>(
        "businessVerifications",
        digest(raw),
      );
      const user = token && (await this.db.get<User>("users", token.userId));
      assert(
        token &&
          token.expires > Date.now() &&
          user &&
          !user.disabled &&
          user.email === token.email &&
          user.emailVerificationRequired,
        "This verification link is invalid, expired or has already been used.",
        400,
      );
      await this.db.put("users", {
        ...user,
        emailVerificationRequired: false,
        emailVerifiedAt: Date.now(),
      });
      const store =
        user.storeId && (await this.db.get<Store>("stores", user.storeId));
      if (store && store.ownerId === user.id)
        await this.db.put("stores", { ...store, registrationPending: false });
      await this.db.delete("businessVerifications", token.id);
      return { email: user.email };
    });
  }
  async changePassword(user: User, body: any) {
    this.require(user, ["owner", "customer", "admin"]);
    assert(
      body?.password === body?.confirmPassword,
      "The new passwords do not match.",
    );
    const next = await passwordRecord(user.id, body.password);
    return this.db.atomic(async () => {
      const current = await this.db.get<PasswordRecord>("passwords", user.id);
      assert(
        current && (await passwordMatches(current, body.currentPassword)),
        "Your current password is incorrect.",
        403,
      );
      const account = await this.db.get<User>("users", user.id);
      assert(account && !account.disabled, "Account unavailable.", 403);
      await this.db.put("passwords", next);
      await this.db.delete("passwordResets", user.id);
      await this.revokeSessions(user.id);
      await this.invalidateAccessEmails(account.email);
      return this.createSession(account);
    });
  }
  async adminResetPassword(admin: User, userId: string, appUrl: string) {
    this.require(admin, ["admin"]);
    const password = temporaryPassword();
    const next = {
      ...(await passwordRecord(userId, password)),
      temporary: true,
    };
    return this.db.atomic(async () => {
      const user = await this.db.get<User>("users", userId);
      assert(user, "Account not found.", 404);
      await this.db.put("passwords", next);
      await this.db.delete("passwordResets", userId);
      await this.revokeSessions(userId);
      await this.invalidateAccessEmails(user.email);
      if (user.emailVerificationRequired)
        await this.verificationEmailForBusiness(user, password, appUrl);
      else {
        const mail = accountAccessEmail({
          name: user.name,
          email: user.email,
          password,
          appUrl,
          reset: true,
        });
        await this.queue(
          "email",
          user.email,
          mail.subject,
          mail.message,
          { kind: "password-reset", sensitive: "true" },
          mail.html,
        );
      }
      await this.log(
        `Account password reset by ${admin.id} for account ${userId}.`,
        "accounts",
      );
      return { ok: true };
    });
  }
  async passwordRequired(raw: unknown) {
    const address = email(raw);
    const user = (await this.db.list<User>("users")).find(
      (u) => u.email === address,
    );
    assert(!user?.disabled, "This account has been disabled.", 403);
    return !!(user && (await this.db.get("passwords", user.id)));
  }
  async account(id: string) {
    return (
      (await this.db.get<User>("users", id)) ??
      (await this.db.get<User>("guests", id))
    );
  }
  async startGuest(raw: unknown) {
    const address = email(raw);
    return this.db.atomic(async () => {
      const user: User = {
        id: id(),
        email: address,
        guest: true,
        role: "customer",
        name: "",
        phone: "",
        orderNotifications: false,
        announcements: false,
      };
      await this.db.put("guests", user);
      const token = randomBytes(32).toString("hex");
      await this.db.put<Session>("sessions", {
        id: digest(token),
        userId: user.id,
        guest: true,
        expires: Date.now() + 86400000,
      });
      return { token, user };
    });
  }
  async registerGuest(
    guest: User,
    password: unknown,
    appUrl = process.env.APP_ORIGIN ?? "http://localhost:8080",
  ) {
    const credentials = await passwordRecord(id(), password);
    return this.db.atomic(async () => {
      const stored = await this.db.get<User>("guests", guest.id);
      assert(stored?.guest, "Please complete a guest order first.", 403);
      assert(
        !isAdminEmail(stored.email),
        "Sign in to the existing staff account instead.",
        409,
      );
      assert(
        (await this.db.list<Checkout>("checkouts")).some(
          (c) =>
            c.userId === guest.id &&
            (c.status === "fulfilled" ||
              (c.type === "vouchers" &&
                c.status === "pending" &&
                c.payload.cashPending === true)),
        ),
        "Complete your order before creating an account.",
        403,
      );
      assert(
        !(await this.db.list<User>("users")).some(
          (u) => u.email === stored.email,
        ),
        "An account already uses this email. Sign in to your existing account instead.",
        409,
      );
      const { guest: _, ...profile } = stored;
      const user = await this.db.put<User>("users", {
        ...profile,
        id: credentials.id,
        role: "customer",
      });
      await this.db.put("passwords", credentials);
      const purchasedCafes = new Set(
        (await this.db.list<Checkout>("checkouts"))
          .filter(
            (checkout) =>
              checkout.userId === guest.id &&
              (checkout.status === "fulfilled" ||
                (checkout.type === "vouchers" &&
                  checkout.status === "pending" &&
                  checkout.payload.cashPending === true)),
          )
          .map((checkout) => checkout.storeId),
      );
      for (const storeId of purchasedCafes)
        await this.db.put<CustomerActivityEvent>("customerActivity", {
          id: id(),
          storeId,
          userId: user.id,
          type: "guest-conversion",
          createdAt: Date.now(),
        });
      for (const kind of ["orders", "checkouts"]) {
        for (const row of await this.db.list<any>(kind))
          if (row.userId === guest.id)
            await this.db.put(kind, { ...row, userId: user.id });
      }
      for (const session of await this.db.list<Session>("sessions"))
        if (session.guest && session.userId === guest.id)
          await this.db.delete("sessions", session.id);
      await this.db.delete("guests", guest.id);
      const welcome = welcomeEmail(user, appUrl);
      await this.queue(
        "email",
        user.email,
        welcome.subject,
        welcome.message,
        { kind: "account-welcome" },
        welcome.html,
      );
      return this.createSession(user);
    });
  }
  async signInForTesting(raw: unknown) {
    assert(testEmailSignInEnabled(), "Test email sign-in is unavailable.", 404);
    const address = email(raw);
    assert(
      emailVerificationExempt(address),
      "Email verification is required for this account.",
      403,
    );
    return this.signIn(address, true);
  }
  async localTestingSignIn(raw: unknown) {
    assert(this.demo, "Testing mode is unavailable.", 404);
    const address = email(raw);
    assert(
      admins.has(address),
      "Choose a demo account or sign in with a designated test email.",
      403,
    );
    return this.signIn(address, false, true);
  }
  async localExistingSignIn(raw: unknown) {
    assert(this.demo, "Local sign-in is unavailable.", 404);
    const address = email(raw);
    return this.db.atomic(async () => {
      const user = (await this.db.list<User>("users")).find(
        (account) => account.email === address,
      );
      if (!user) return null;
      return this.createSession(user, true);
    });
  }
  private async signIn(
    address: string,
    testEmailSignIn = false,
    localTesting = false,
  ) {
    return await this.db.atomic(async () => {
      let user = (await this.db.list<User>("users")).find(
        (x) => x.email === address,
      );
      if (!user)
        user = await this.db.put("users", {
          id: id(),
          email: address,
          name: "",
          phone: "",
          orderNotifications: true,
          announcements: true,
          ...(admins.has(address) ? { role: "admin" as Role } : {}),
        });
      return await this.createSession(user, localTesting, testEmailSignIn);
    });
  }
  private async consumeCode(address: string, code: unknown) {
    const valid = await this.db.atomic(async () => {
      const row = await this.db.get<Otp>("otp", address);
      if (
        !row ||
        row.expires <= Date.now() ||
        row.attempts >= 5 ||
        typeof code !== "string" ||
        !/^\d{6}$/.test(code)
      )
        return false;
      await this.db.put("otp", { ...row, attempts: row.attempts + 1 });
      if (
        !timingSafeEqual(
          Buffer.from(row.hash),
          Buffer.from(digest(row.salt + code)),
        )
      )
        return false;
      await this.db.delete("otp", address);
      return true;
    });
    assert(valid, "Invalid code. Please try again.");
  }
  private accountUser(user: User): User {
    if (user.role === "admin" && !isAdminAccount(user))
      return { ...user, role: undefined };
    if (!user.role && isAdminAccount(user)) return { ...user, role: "admin" };
    return user;
  }
  private async createSession(
    user: User,
    testing = false,
    testEmailSignIn = false,
  ) {
    assert(!user.disabled, "This account has been disabled.", 403);
    assert(
      !user.emailVerificationRequired,
      "Verify your email address using the link sent to your email before signing in.",
      403,
    );
    const token = (testing ? "testing_" : "") + randomBytes(32).toString("hex");
    await this.db.put("sessions", {
      id: digest(token),
      userId: user.id,
      expires: Date.now() + 30 * 86400000,
      ...(testEmailSignIn ? { testEmailSignIn: true } : {}),
    });
    return { token, user: this.accountUser(user) };
  }
  async testingLogin(role: unknown) {
    assert(this.demo, "Testing mode is unavailable.", 404);
    assert(
      typeof role === "string" && ["customer", "owner"].includes(role),
      "Choose a test account.",
    );
    return await this.db.atomic(async () => {
      const fixtureStore = await this.db.get<Store>("stores", "demo-cafe");
      assert(
        fixtureStore?.ownerId === "demo-owner",
        "Demo accounts are not available in this database.",
        404,
      );
      const accounts: Record<string, string> = {
        owner: "demo-owner",
        customer: "demo-customer-user",
      };
      let user = await this.db.get<User>("users", accounts[role]);
      assert(user?.role === role, "Demo account unavailable.", 404);
      return await this.createSession(user, true);
    });
  }
  async changeEmailRequest(user: User, raw: unknown) {
    const address = email(raw);
    assert(
      !(await this.db.list<User>("users")).some((u) => u.email === address),
      "This email already has an account.",
      409,
    );
    const result = await this.requestCode(address);
    await this.db.put("emailChanges", {
      id: user.id,
      email: address,
      createdAt: Date.now(),
    });
    return result;
  }
  async changeEmailVerify(user: User, code: unknown) {
    const pending = await this.db.get<{ id: string; email: string }>(
      "emailChanges",
      user.id,
    );
    assert(pending, "Request a new email verification code.");
    await this.consumeCode(pending.email, code);
    return await this.db.atomic(async () => {
      assert(
        !(await this.db.list<User>("users")).some(
          (u) => u.email === pending.email,
        ),
        "This email already has an account.",
        409,
      );
      assert(
        (!isAdminAccount(user) && user.role !== "admin") ||
          admins.has(pending.email),
        "Administrators must use an allowed email address.",
      );
      for (const kind of ["vouchers"])
        for (const r of (await this.db.list<any>(kind)).filter(
          (r) => r.email === user.email,
        )) {
          assert(
            !r.reservedBy,
            "Finish pending checkout before changing your email.",
            409,
          );
          await this.db.put(kind, { ...r, email: pending.email });
        }
      await this.db.delete("emailChanges", user.id);
      return await this.db.put("users", {
        ...(await this.db.get<User>("users", user.id))!,
        email: pending.email,
      });
    });
  }
  async authenticate(token?: string) {
    if (!token || (token.startsWith("testing_") && !this.demo)) return null;
    const session = await this.db.get<Session>("sessions", digest(token));
    const user =
      session && session.expires > Date.now()
        ? await this.db.get<User>(
            session.guest ? "guests" : "users",
            session.userId,
          )
        : null;
    if (!user || user.disabled || user.emailVerificationRequired) return null;
    if (user.guest) return user;
    if (session?.testEmailSignIn && !emailVerificationExempt(user.email))
      return null;
    return this.accountUser(user);
  }

  async logout(user: User) {
    await this.db.atomic(async () => {
      for (const session of await this.db.list<Session>("sessions"))
        if (session.userId === user.id)
          await this.db.delete("sessions", session.id);
    });
    for (const p of (await this.db.list<any>("devices")).filter(
      (x) => x.userId === user.id,
    ))
      await this.db.delete("devices", p.id);
  }
  async setRole(user: User, raw: unknown, admin?: User) {
    return this.db.atomic(async () => {
      if (admin) this.require(admin, ["admin"]);
      user = (await this.db.get<User>("users", user.id)) ?? user;
      assert(
        !user.role && (!isAdminAccount(user) || admin),
        "Your account role is already set.",
        409,
      );
      assert(
        ["owner", "customer"].includes(String(raw)),
        "Select a valid role.",
      );
      user.role = raw as Role;
      if (raw === "owner") {
        const store: Store = {
          id: id(),
          ownerId: user.id,
          name: "My Local Cafe",
          address: "",
          phone: "",
          currency: "AUD",
          logo: "",
          tier: user.tier ?? "free",
          subscription: TIER_LABELS[normalizeTier(user.tier)],
        };
        await this.db.put("stores", store);
        user.storeId = store.id;
      }
      return await this.db.put("users", user);
    });
  }
  require(user: User, roles: Role[]) {
    assert(
      !user.guest &&
        user.role &&
        roles.includes(user.role) &&
        (user.role !== "admin" || isAdminAccount(user)),
      "You do not have access to this action.",
      403,
    );
  }
  async ownedStore(user: User, storeId?: string) {
    this.require(user, ["owner", "admin"]);
    const store = await this.db.get<Store>(
      "stores",
      storeId ?? user.storeId ?? "",
    );
    assert(
      store && (user.role === "admin" || store.ownerId === user.id),
      "Cafe not found.",
      404,
    );
    return store;
  }
  async adminAssignCafe(admin: User, userId: string, storeId: string) {
    return this.db.atomic(async () => {
      this.require(admin, ["admin"]);
      const account = await this.db.get<User>("users", userId);
      assert(
        account?.role === "owner",
        "Only owner accounts can be assigned a cafe.",
      );
      const cafe = await this.db.get<Store>("stores", storeId);
      assert(cafe, "Cafe not found.", 404);
      const previousCafe = account.storeId
        ? await this.db.get<Store>("stores", account.storeId)
        : undefined;
      const tier = normalizeTier(account.tier ?? previousCafe?.tier);
      if (cafe.ownerId !== account.id) {
        const previousOwner = await this.db.get<User>("users", cafe.ownerId);
        await this.db.put("stores", {
          ...cafe,
          ownerId: account.id,
          tier: normalizeTier(cafe.tier) === tier ? cafe.tier : tier,
          subscription:
            normalizeTier(cafe.tier) === tier
              ? cafe.subscription
              : TIER_LABELS[tier],
        });
        if (previousOwner?.storeId === cafe.id) {
          const remaining = (await this.db.list<Store>("stores")).find(
            (store) => store.ownerId === previousOwner.id,
          );
          const updated = { ...previousOwner };
          if (remaining) updated.storeId = remaining.id;
          else {
            delete updated.storeId;
            if (updated.role === "owner") delete updated.role;
          }
          await this.db.put("users", updated);
        }
      }
      return this.db.put<User>("users", { ...account, storeId: cafe.id, tier });
    });
  }
  async cleanup(now = Date.now()) {
    await this.db.atomic(async () => {
      for (const c of await this.db.list<Checkout>("checkouts"))
        if (
          c.status === "pending" &&
          !c.stripeId &&
          !c.square &&
          (c.payload?.cashPending === true
            ? c.payload.expiresAt <= now
            : c.createdAt < now - 25 * 3600000)
        )
          await this.cancelCheckout(c.id);
      for (const v of await this.db.list<Voucher>("vouchers"))
        if ((v.expiresAt <= now || v.balance <= 0) && !v.reservedBy)
          await this.db.delete("vouchers", v.id);
      for (const o of await this.db.list<Order>("orders")) {
        const store = await this.db.get<Store>("stores", o.storeId);
        const cutoff = new Date(now);
        cutoff.setUTCMonth(
          cutoff.getUTCMonth() -
            (store && (await this.storeTier(store)) !== "basic" ? 24 : 12),
        );
        if (o.createdAt < cutoff.getTime())
          await this.db.delete("orders", o.id);
      }
      const activityCutoff = new Date(now);
      activityCutoff.setUTCFullYear(activityCutoff.getUTCFullYear() - 1);
      for (const event of await this.db.list<CustomerActivityEvent>(
        "customerActivity",
      ))
        if (event.createdAt < activityCutoff.getTime())
          await this.db.delete("customerActivity", event.id);
      for (const kind of [
        "sessions",
        "otp",
        "businessVerifications",
        "passwordResets",
        "passwordRecoveryLimits",
      ])
        for (const row of await this.db.list<Session>(kind))
          if (row.expires < now) await this.db.delete(kind, row.id);
      for (const form of await this.db.list<{ id: string; expires: number }>(
        "paymentForms",
      ))
        if (form.expires < now) await this.db.delete("paymentForms", form.id);
      for (const kind of ["logs", "jobs", "squareWebhookEvents"])
        for (const r of await this.db.list<any>(kind))
          if (r.createdAt < now - 30 * 86400000)
            await this.db.delete(kind, r.id);
    });
  }
  async tierPlans(): Promise<TierPlans> {
    const settings = await this.db.get<{ tierPlans?: TierPlans }>(
      "settings",
      "global",
    );
    return tierPlans(settings?.tierPlans);
  }
  async storeTier(store: Store): Promise<TierId> {
    const owner = await this.db.get<User>("users", store.ownerId);
    return normalizeTier(owner?.tier ?? store.tier);
  }
  async storePlan(store: Store): Promise<TierPlan> {
    return (await this.tierPlans())[await this.storeTier(store)];
  }
  async saveTierPlan(admin: User, rawTier: unknown, raw: any) {
    this.require(admin, ["admin"]);
    assert(
      TIER_IDS.includes(rawTier as TierId),
      "Choose Basic, Premium or VIP.",
    );
    assert(raw && typeof raw === "object", "Enter the tier details.");
    assert(
      typeof raw.menuImages === "boolean" &&
        typeof raw.brandedLogo === "boolean",
      "Choose the image and logo features.",
    );
    const plan: TierPlan = {
      monthlyPrice: integer(raw.monthlyPrice, 0, 1000000),
      menuItems: integer(raw.menuItems, 1, 1000),
      categories: integer(raw.categories, 1, 1000),
      variations: integer(raw.variations, 1, 100),
      menuImages: raw.menuImages,
      brandedLogo: raw.brandedLogo,
    };
    const settings = await this.db.get<{ id: string; tierPlans?: TierPlans }>(
      "settings",
      "global",
    );
    const plans = {
      ...tierPlans(settings?.tierPlans),
      [rawTier as TierId]: plan,
    };
    await this.db.put("settings", {
      subscriptionPrice: 2900,
      ...settings,
      id: "global",
      tierPlans: plans,
    });
    return plans;
  }
  async setAccountTier(admin: User, userId: string, rawTier: unknown) {
    this.require(admin, ["admin"]);
    assert(
      TIER_IDS.includes(rawTier as TierId),
      "Choose Basic, Premium or VIP.",
    );
    const account = await this.db.get<User>("users", userId);
    assert(account, "Account not found.", 404);
    const tier = rawTier as TierId;
    const updated = await this.db.put<User>("users", { ...account, tier });
    for (const store of await this.db.list<Store>("stores"))
      if (store.ownerId === account.id)
        await this.db.put<Store>("stores", {
          ...store,
          tier,
          subscription: TIER_LABELS[tier],
        });
    return updated;
  }
  private async validateMenuChange(
    store: Store,
    current: MenuItem[],
    next: MenuItem[],
  ) {
    const plan = await this.storePlan(store);
    const before = menuUsage(current),
      after = menuUsage(next);
    for (const key of ["menuItems", "categories"] as const)
      assert(
        after[key] <= Math.max(plan[key], before[key]),
        `This tier allows up to ${plan[key]} menu ${key === "menuItems" ? "items" : "categories"}. Remove entries or ask Admin to change your tier.`,
        409,
      );
    for (const item of next)
      for (const group of item.groups) {
        const previous = current
          .find((row) => row.id === item.id)
          ?.groups.find((row) => row.id === group.id);
        assert(
          group.variations.length <=
            Math.max(plan.variations, previous?.variations.length ?? 0),
          `This tier allows up to ${plan.variations} variations per item group.`,
          409,
        );
      }
  }
  async addTemplate(user: User, name: string) {
    const store = await this.ownedStore(user);
    assert(
      prebuiltMenuCategories.includes(name as PrebuiltMenuCategory),
      "Unknown template.",
    );
    assert(
      !(await this.db.list<MenuItem>("menu")).some(
        (x) => x.storeId === store.id && x.category === name,
      ),
      "Template already added.",
      409,
    );
    const additions: MenuItem[] = prebuiltMenuData[
      name as PrebuiltMenuCategory
    ].map((source) => ({
      id: id(),
      storeId: store.id,
      category: name,
      subcategory: source.subcategory,
      groups: source.groups.map((group) => ({
        ...group,
        id: id(),
        variations: group.variations.map((variation) => ({
          ...variation,
          id: id(),
        })),
      })),
    }));
    const current = (await this.db.list<MenuItem>("menu")).filter(
      (row) => row.storeId === store.id,
    );
    await this.validateMenuChange(store, current, [...current, ...additions]);
    for (const addition of additions) await this.db.put("menu", addition);
  }
  async saveMenu(user: User, body: any) {
    const store = await this.ownedStore(user);
    let item: MenuItem | undefined = body.id
      ? await this.db.get("menu", body.id)
      : undefined;
    if (body.id)
      assert(item?.storeId === store.id, "Menu item not found.", 404);
    assert(
      Array.isArray(body.groups) &&
        body.groups.length > 0 &&
        body.groups.length <= 10,
      "Add between 1 and 10 item groups.",
    );
    const groups = body.groups.map((g: any) => {
      assert(
        Array.isArray(g.variations) &&
          g.variations.length > 0 &&
          g.variations.length <= 100,
        "An item must have 1 to 100 variations, within your tier limit.",
      );
      assert(
        g.allowMultiple === undefined || typeof g.allowMultiple === "boolean",
        "The multiple selections setting must be on or off.",
      );
      return {
        id: typeof g.id === "string" ? g.id : id(),
        name: text(g.name, 80),
        allowMultiple: g.allowMultiple === true,
        variations: g.variations.map((v: any) => ({
          id: typeof v.id === "string" ? v.id : id(),
          name: text(v.name, 80),
          amount: integer(v.amount, 0, 100000),
        })),
      };
    });
    const templateGroupIds = body.templateGroupIds ?? [];
    assert(
      Array.isArray(templateGroupIds) &&
        templateGroupIds.length <= groups.length &&
        new Set(templateGroupIds).size === templateGroupIds.length &&
        templateGroupIds.every(
          (groupId) =>
            typeof groupId === "string" &&
            groups.some((group: { id: string }) => group.id === groupId),
        ),
      "Select valid item groups to save as templates.",
    );
    if (!body.id)
      assert(
        !(await this.db.list<MenuItem>("menu")).some(
          (m) =>
            m.storeId === store.id &&
            m.category === text(body.category, 80) &&
            m.subcategory === text(body.subcategory, 80),
        ),
        "This sub category already exists. Select it in Categories preview to edit it.",
        409,
      );
    let image = item?.image;
    if (body.image !== undefined) {
      assert(typeof body.image === "string", "Choose a menu image.");
      if (/^https?:\/\//.test(body.image)) {
        const path = new URL(body.image).pathname;
        if (menuAssetHash(path)) body = { ...body, image: path };
      }
      if (body.image !== image) {
        if (body.image) {
          assert(
            (await this.storePlan(store)).menuImages,
            "Menu images are not included in this cafe's tier.",
            403,
          );
          if (menuAssetHash(body.image)) {
            assert(
              await readMenuImage(this.db, menuAssetHash(body.image)!),
              "Menu image not found.",
              404,
            );
            image = body.image;
          } else
            image = await storeMenuImage(
              this.db,
              (
                await (
                  await import("./menu-image")
                ).prepareMenuImage(body.image)
              ).image,
            );
        } else image = "";
      }
    }
    const candidate: MenuItem = {
      id: item?.id ?? id(),
      storeId: store.id,
      category: text(body.category, 80),
      subcategory: text(body.subcategory, 80),
      groups,
      ...(image ? { image } : {}),
    };
    const current = (await this.db.list<MenuItem>("menu")).filter(
      (row) => row.storeId === store.id,
    );
    await this.validateMenuChange(store, current, [
      ...current.filter((row) => row.id !== candidate.id),
      candidate,
    ]);
    const saved = await this.db.put("menu", candidate);
    const templateGroups = body.template
      ? groups
      : groups.filter((group: { id: string }) =>
          templateGroupIds.includes(group.id),
        );
    if (templateGroups.length)
      await this.db.put("templates", {
        ...saved,
        id: id(),
        template: true,
        image: undefined,
        groups: templateGroups,
      });
    return saved;
  }
  async renameMenuGroupTemplate(user: User, body: any) {
    this.require(user, ["owner", "admin"]);
    return this.db.atomic(async () => {
      const template = await this.db.get<MenuItem>(
        "templates",
        text(body.templateId),
      );
      assert(template, "Item group template not found.", 404);
      await this.ownedStore(user, template.storeId);
      const groupId = text(body.groupId);
      assert(
        template.groups.some((group) => group.id === groupId),
        "Item group template not found.",
        404,
      );
      const name = text(body.name, 80);
      return this.db.put("templates", {
        ...template,
        groups: template.groups.map((group) =>
          group.id === groupId ? { ...group, name } : group,
        ),
      });
    });
  }
  async deleteMenuGroupTemplate(user: User, body: any) {
    this.require(user, ["owner", "admin"]);
    return this.db.atomic(async () => {
      const template = await this.db.get<MenuItem>(
        "templates",
        text(body.templateId),
      );
      assert(template, "Item group template not found.", 404);
      await this.ownedStore(user, template.storeId);
      const groupId = text(body.groupId);
      assert(
        template.groups.some((group) => group.id === groupId),
        "Item group template not found.",
        404,
      );
      const groups = template.groups.filter((group) => group.id !== groupId);
      if (groups.length)
        await this.db.put("templates", { ...template, groups });
      else await this.db.delete("templates", template.id);
    });
  }
  async deleteMenu(user: User, body: any) {
    const store = await this.ownedStore(user);
    const matches = (await this.db.list<MenuItem>("menu")).filter(
      (x) =>
        x.storeId === store.id &&
        (body.id ? x.id === body.id : x.category === body.category),
    );
    assert(matches.length, "Menu item not found.", 404);
    for (const x of matches) await this.db.delete("menu", x.id);
  }
  private async voucherByCode(raw: unknown, storeId: string) {
    const code = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    assert(/^[a-z0-9]{6}$/.test(code), "Invalid voucher.");
    const voucher = (await this.db.list<Voucher>("vouchers")).find(
      (v) => v.code === code,
    );
    assert(
      voucher &&
        voucher.storeId === storeId &&
        voucher.balance > 0 &&
        voucher.expiresAt > Date.now() &&
        !voucher.reservedBy,
      "Invalid voucher.",
    );
    return voucher;
  }
  async guestVoucher(raw: unknown, storeId: string): Promise<VerifiedVoucher> {
    const voucher = await this.voucherByCode(raw, storeId);
    const store = await this.db.get<Store>("stores", storeId);
    assert(store, "Invalid voucher.");
    return {
      id: voucher.id,
      code: voucher.code,
      storeId,
      balance: voucher.balance,
      expiresAt: voucher.expiresAt,
      currency: store.currency,
    };
  }
  async verifyVoucher(
    user: User,
    raw: unknown,
    storeId: string,
  ): Promise<VerifiedVoucher> {
    return this.db.atomic(async () => {
      const account = await this.db.get<User>("users", user.id);
      assert(
        account && !account.disabled,
        "Please sign in to verify a voucher.",
        401,
      );
      // Claiming a bearer code depends on the code and signed-in identity,
      // rather than the account's current Customer/Owner/Admin selection.
      const store = await this.db.get<Store>("stores", storeId);
      assert(store, "Invalid voucher.");
      const voucher = await this.voucherByCode(raw, store.id);
      if (voucher.email !== account.email)
        await this.db.put("vouchers", { ...voucher, email: account.email });
      return {
        id: voucher.id,
        code: voucher.code,
        storeId: store.id,
        balance: voucher.balance,
        expiresAt: voucher.expiresAt,
        currency: store.currency,
      };
    });
  }
  async generateDraft(user: User, body: any) {
    const account = await this.account(user.id);
    assert(account && !account.disabled, "Account unavailable.", 403);
    if (!account.guest) this.require(user, ["owner", "admin", "customer"]);
    else
      assert(
        body.useVouchers !== true,
        "Choose card or cash to buy vouchers.",
        403,
      );
    const store =
      account.guest || user.role === "customer"
        ? await this.db.get<Store>("stores", text(body.storeId))
        : await this.ownedStore(user, body.storeId);
    assert(store, "Cafe not found.", 404);
    const quantity = integer(body.quantity, 1, 100),
      amount = integer(body.amount, 1000, 1000000),
      month = integer(body.month, 1, 12),
      year = integer(
        body.year,
        new Date().getUTCFullYear(),
        new Date().getUTCFullYear() + 10,
      );
    const expiresAt = Date.UTC(year, month, 1);
    assert(expiresAt > Date.now(), "Voucher validity must be in the future.");
    const ownerPurchase =
      !account.guest && (user.role === "owner" || user.role === "admin");
    const assignedEmail =
      ownerPurchase &&
      body.recipientEmail !== undefined &&
      body.recipientEmail !== ""
        ? email(body.recipientEmail)
        : account.email;
    const payload = {
      quantity,
      amount,
      expiresAt,
      assignedEmail,
      ...(ownerPurchase ? { ownerPurchase: true } : {}),
      ...(account.guest ? { guestPurchase: true } : {}),
    };
    const total = quantity * amount;
    if (body.useVouchers === true) {
      const voucher = await this.voucherByCode(body.voucherCode, store.id);
      const voucherAmount = Math.min(total, voucher.balance);
      return {
        store,
        payload: {
          ...payload,
          total,
          voucherAmount,
          allocations: [{ id: voucher.id, amount: voucherAmount }],
          voucherExpiresAt: voucher.expiresAt,
        },
        total: total - voucherAmount,
      };
    }
    return { store, payload, total };
  }
  async newCheckout(
    user: User,
    type: Checkout["type"],
    store: Store,
    payload: any,
    amount: number,
    key: string,
  ): Promise<Checkout> {
    return this.db.atomic(() =>
      this.newCheckoutAtomic(user, type, store, payload, amount, key),
    );
  }
  async requireCardPayments(user: User) {
    const stored = await this.account(user.id);
    assert(
      cardPaymentsAllowed(stored ?? user),
      cardPaymentsDisabledMessage,
      403,
    );
  }
  private async newCheckoutAtomic(
    user: User,
    type: Checkout["type"],
    store: Store,
    payload: any,
    amount: number,
    key: string,
  ): Promise<Checkout> {
    const existing = (await this.db.list<Checkout>("checkouts")).find(
      (x) => x.userId === user.id && x.key === key,
    );
    if (existing) {
      assert(existing.type === type, "Request key already used.");
      return existing;
    }
    if (amount > 0 && !(type === "vouchers" && payload.cashPending === true))
      await this.requireCardPayments(user);
    const checkout = await this.db.put("checkouts", {
      orderNumber: await nextOrderNumber(this.db),
      id: id(),
      userId: user.id,
      storeId: store.id,
      type,
      payload,
      amount,
      currency: store.currency.toLowerCase(),
      status: "pending",
      createdAt: Date.now(),
      key,
    } as Checkout);
    for (const allocation of payload.allocations ?? []) {
      const voucher = await this.db.get<Voucher>("vouchers", allocation.id);
      assert(
        voucher &&
          voucher.storeId === store.id &&
          !voucher.reservedBy &&
          voucher.expiresAt > Date.now() &&
          allocation.amount > 0 &&
          voucher.balance >= allocation.amount,
        "Invalid voucher.",
      );
      await this.db.put("vouchers", { ...voucher, reservedBy: checkout.id });
    }
    return checkout;
  }
  async fulfill(checkoutId: string, payment = "card") {
    return this.db.atomic(() => this.fulfillAtomic(checkoutId, payment));
  }
  private async fulfillAtomic(checkoutId: string, payment: string) {
    const c = await this.db.get<Checkout>("checkouts", checkoutId);
    assert(c, "Checkout not found.", 404);
    if (c.status === "fulfilled") return c.result;
    assert(c.status === "pending", "Checkout has expired.");
    assert(
      c.payload.cashPending !== true ||
        (payment === "cash in store" && !!c.payload.cashConfirmedBy),
      "The cafe must confirm cash payment before vouchers are issued.",
      403,
    );
    const user = await this.account(c.userId);
    assert(user && !user.disabled, "Account unavailable.", 403);
    const store = await this.db.get<Store>("stores", c.storeId);
    assert(store, "Cafe not found.", 404);
    const orderNumber = c.orderNumber ?? (await nextOrderNumber(this.db));
    const branding = await this.db.get<{
      defaultLogo?: string;
      brandIdentity?: string;
    }>("settings", "global");
    const attachments = await receiptLogo(
      (await this.storePlan(store)).brandedLogo
        ? store.logo
        : defaultAppLogo(branding ?? {}),
    );
    let result: any;
    if (c.type === "vouchers") {
      const assignedEmail = c.payload.assignedEmail || user.email;
      if (
        c.payload.ownerPurchase &&
        !(await this.db.list<User>("users")).some(
          (account) => account.email === assignedEmail,
        )
      )
        await this.db.put<User>("users", {
          id: id(),
          email: assignedEmail,
          role: "customer",
          name: "",
          phone: "",
          orderNotifications: true,
          announcements: true,
        });
      const vouchers: Voucher[] = [];
      for (let i = 0; i < c.payload.quantity; i++) {
        let code: string;
        do {
          code = Array.from(
            { length: 6 },
            () => "abcdefghijklmnopqrstuvwxyz0123456789"[randomInt(36)],
          ).join("");
        } while (
          (await this.db.list<Voucher>("vouchers")).some((v) => v.code === code)
        );
        vouchers.push(
          await this.db.put("vouchers", {
            id: id(),
            code,
            storeId: c.storeId,
            email: assignedEmail,
            balance: c.payload.amount,
            initialAmount: c.payload.amount,
            expiresAt: c.payload.expiresAt,
          } as Voucher),
        );
      }
      const receipt: ReceiptDetails = {
        store,
        reference: orderNumber,
        placedAt: c.createdAt,
        purchaserEmail: user.email,
        recipientEmail: assignedEmail,
        lines: [
          {
            name: "Cafe voucher",
            quantity: c.payload.quantity,
            unitAmount: c.payload.amount,
            description: `Valid until ${new Date(c.payload.expiresAt - 1).toLocaleDateString("en-AU", { timeZone: "UTC", dateStyle: "medium" })}`,
          },
        ],
        total: c.payload.total ?? c.amount,
        voucherAmount: c.payload.voucherAmount ?? 0,
        rewardAmount: 0,
        paidAmount: c.amount,
        payment,
        vouchers,
      };
      await this.queueReceipt(assignedEmail, receipt, attachments);
      if (c.payload.ownerPurchase) {
        const owner = await this.db.get<User>("users", store.ownerId);
        if (owner && owner.email !== assignedEmail)
          await this.queueReceipt(
            owner.email,
            { ...receipt, ownerConfirmation: true },
            attachments,
          );
      }
      result = {
        orderNumber,
        voucherCount: vouchers.length,
        assignedEmail,
        ...(c.payload.guestPurchase
          ? {
              vouchers: vouchers.map((v) => ({
                code: v.code,
                balance: v.balance,
                expiresAt: v.expiresAt,
              })),
            }
          : {}),
      };
    } else {
      const p = c.payload;
      const coffeePurchased =
        p.coffeePurchased ??
        purchasedCoffees(
          { storeId: c.storeId, lines: p.lines },
          await this.db.list<MenuItem>("menu"),
        );
      if (!user.guest) {
        const balance = await this.coffeeBalance(user.id, store);
        await this.db.put("coffeeLoyalty", {
          ...balance,
          purchased: balance.purchased + coffeePurchased,
          redeemed: balance.redeemed + (p.coffeeRewardUsed ?? 0),
          spent: balance.spent + (p.coffeeRewardCost ?? 0),
        });
      }
      const order: Order = {
        orderNumber,
        customerEmail: user.email,
        customerPhone: p.customerPhone ?? user.phone,
        coffeePurchased,
        coffeeRewardsRedeemed: p.coffeeRewardUsed ?? 0,
        coffeeRewardAmount: p.coffeeRewardAmount ?? 0,
        coffeeRewardCost: p.coffeeRewardCost ?? 0,
        id: id(),
        storeId: c.storeId,
        userId: c.userId,
        customer: p.orderName ?? (user.name || user.email.split("@")[0]),
        lines: p.lines,
        total: p.total,
        voucherAmount: p.voucherAmount,
        status: "incoming",
        createdAt: Date.now(),
        payment,
      };
      await this.db.put("orders", order);
      await queueSquareOrder(this, c, order);
      if (isOrderName(p.orderName))
        await this.db.put(user.guest ? "guests" : "users", {
          ...user,
          lastOrderName: p.orderName,
        });
      const owner = await this.db.get<User>("users", store.ownerId);
      if (owner?.orderNotifications)
        await this.queue(
          "push",
          owner.id,
          "New cafe order",
          `${order.customer}: ${order.lines.map((l) => `${l.quantity} × ${l.name}`).join(", ")}`,
          { orderId: order.id },
        );
      await this.queueReceipt(
        user.email,
        {
          store,
          reference: orderNumber,
          placedAt: order.createdAt,
          customerName: order.customer,
          purchaserEmail: user.email,
          recipientEmail: user.email,
          lines: order.lines,
          total: p.total,
          voucherAmount: p.voucherAmount ?? 0,
          rewardAmount: p.coffeeRewardAmount ?? 0,
          paidAmount: c.amount,
          payment,
        },
        attachments,
      );
      result = order;
    }
    for (const allocation of c.payload.allocations ?? []) {
      const voucher = await this.db.get<Voucher>("vouchers", allocation.id);
      assert(
        voucher &&
          voucher.reservedBy === c.id &&
          voucher.balance >= allocation.amount,
        "A voucher is no longer available.",
      );
      const balance = voucher.balance - allocation.amount;
      if (balance === 0) await this.db.delete("vouchers", voucher.id);
      else {
        delete voucher.reservedBy;
        await this.db.put("vouchers", { ...voucher, balance });
      }
    }
    await this.db.put("checkouts", {
      ...c,
      status: "fulfilled",
      result,
      payment,
      orderNumber,
    });
    return result;
  }
  async confirmVoucherCashPayment(user: User, checkoutId: string) {
    return this.db.atomic(async () => {
      this.require(user, ["owner", "admin"]);
      const checkout = await this.db.get<Checkout>("checkouts", checkoutId);
      assert(
        checkout?.type === "vouchers" && checkout.payload?.cashPending === true,
        "Cash purchase not found.",
        404,
      );
      await this.ownedStore(user, checkout.storeId);
      if (checkout.status === "fulfilled") return checkout.result;
      assert(
        checkout.status === "pending" &&
          checkout.payload.expiresAt > Date.now(),
        "This cash purchase is cancelled or expired.",
        409,
      );
      await this.db.put("checkouts", {
        ...checkout,
        payload: {
          ...checkout.payload,
          cashConfirmedBy: user.id,
          cashConfirmedAt: Date.now(),
        },
      });
      return this.fulfill(checkout.id, "cash in store");
    });
  }
  async cancelCheckout(checkoutId: string) {
    const c = await this.db.get<Checkout>("checkouts", checkoutId);
    if (!c || c.status !== "pending") return;
    for (const v of (await this.db.list<Voucher>("vouchers")).filter(
      (x) => x.reservedBy === c.id,
    )) {
      delete v.reservedBy;
      await this.db.put("vouchers", v);
    }
    await this.db.put("checkouts", { ...c, status: "cancelled" });
  }
  async orderDraft(user: User, body: any, key: string) {
    return this.db.atomic(() => this.orderDraftAtomic(user, body, key));
  }
  private async orderDraftAtomic(user: User, body: any, key: string) {
    // Any signed-in account can buy from a cafe. Ordering does not grant
    // owner/admin permissions or depend on the current account selection.
    const account = await this.account(user.id);
    assert(
      account && !account.disabled,
      "Please sign in to place an order.",
      401,
    );
    const rewardsEligible = !account.guest && user.role === "customer";
    user = account;
    const existing = (await this.db.list<Checkout>("checkouts")).find(
      (c) => c.userId === user.id && c.key === key,
    );
    if (existing) return existing;
    assert(
      isOrderName(body.orderName),
      "Enter a name using letters and spaces (maximum 20 characters).",
    );
    assert(
      body.customerPhone === undefined ||
        (typeof body.customerPhone === "string" &&
          (!body.customerPhone.trim() ||
            /^[+()\d .-]{6,40}$/.test(body.customerPhone.trim()))),
      "Enter a valid mobile number or leave it empty.",
    );
    if (user.guest)
      await this.db.put("guests", { ...user, name: body.orderName });
    const store = await this.db.get<Store>("stores", body.storeId);
    assert(store, "Cafe not found.", 404);
    assert(
      Array.isArray(body.lines) &&
        body.lines.length > 0 &&
        body.lines.length <= 50,
      "Add 1 to 50 items to your cart.",
    );
    const lines = await Promise.all(
      body.lines.map(async (line: CartLine) => {
        const item = await this.db.get<MenuItem>("menu", line.itemId);
        assert(
          item && item.storeId === store.id,
          "An item is no longer available.",
        );
        let unitAmount = 0;
        const description: string[] = [];
        const selections: CartLine["selections"] = {};
        assert(
          item.groups.length > 0,
          "This item has no variations available.",
        );
        for (const [index, g] of item.groups.entries()) {
          const selection = line.selections?.[g.id];
          if (index > 0 && selection === undefined) continue;
          assert(
            typeof selection === "string" ||
              (Array.isArray(selection) &&
                selection.every((id) => typeof id === "string")),
            `Select a valid variation for ${g.name}.`,
          );
          const ids = variationIds(selection);
          assert(
            index > 0 || ids.length > 0,
            `Select a variation for ${g.name}.`,
          );
          if (!ids.length) continue;
          assert(
            g.allowMultiple === true || ids.length === 1,
            `Select only one variation for ${g.name}.`,
          );
          assert(
            ids.length <= g.variations.length &&
              new Set(ids).size === ids.length &&
              ids.every((id) =>
                g.variations.some((variation) => variation.id === id),
              ),
            "One or more selected variations are invalid. Please review your item.",
          );
          for (const v of g.variations.filter((variation) =>
            ids.includes(variation.id),
          )) {
            unitAmount += v.amount;
            description.push(v.name);
          }
          selections[g.id] = Array.isArray(selection) ? [...ids] : selection;
        }
        return {
          itemId: item.id,
          selections,
          quantity: integer(line.quantity, 1, 99),
          note: typeof line.note === "string" ? line.note.slice(0, 500) : "",
          name: item.subcategory,
          category: item.category,
          description: description.join(", "),
          unitAmount,
          coffeeEligible: isCoffeeItem(item),
        };
      }),
    );
    const subtotal = lines.reduce(
      (s: number, l: any) => s + l.quantity * l.unitAmount,
      0,
    );
    integer(subtotal, 1, 10000000);
    const progress =
      rewardsEligible && body.useCoffeeReward === true
        ? await this.coffeeProgress(user.id, store)
        : null;
    const rewardAmount = coffeeRewardDiscount(lines, progress?.available ?? 0);
    const rewardUsed = rewardAmount > 0 ? 1 : 0;
    const coffeePurchased =
      lines.reduce(
        (n, l) => n + (l.coffeeEligible && l.unitAmount > 0 ? l.quantity : 0),
        0,
      ) - rewardUsed;
    const total = subtotal - rewardAmount;
    let remaining = total;
    const allocations: { id: string; amount: number }[] = [];
    if (body.useVouchers) {
      const vouchers = (await this.db.list<Voucher>("vouchers"))
        .filter(
          (v) =>
            !user.guest &&
            v.storeId === store.id &&
            v.email === user.email &&
            v.balance > 0 &&
            !v.reservedBy &&
            v.expiresAt > Date.now(),
        )
        .sort((a, b) => a.expiresAt - b.expiresAt);
      if (body.voucherCode !== undefined && body.voucherCode !== "") {
        const supplied = await this.voucherByCode(body.voucherCode, store.id);
        if (!vouchers.some((v) => v.id === supplied.id))
          vouchers.push(supplied);
        vouchers.sort((a, b) => a.expiresAt - b.expiresAt);
      }
      for (const v of vouchers) {
        if (!remaining) break;
        const amount = Math.min(v.balance, remaining);
        allocations.push({ id: v.id, amount });
        remaining -= amount;
      }
    }
    const c = await this.newCheckout(
      user,
      "order",
      store,
      {
        orderName: body.orderName,
        customerPhone:
          typeof body.customerPhone === "string"
            ? body.customerPhone.trim().slice(0, 40)
            : user.phone,
        coffeePurchased,
        coffeeRewardUsed: rewardUsed,
        coffeeRewardAmount: rewardAmount,
        coffeeRewardCost: rewardUsed ? progress!.target : 0,
        lines,
        total,
        voucherAmount: total - remaining,
        allocations,
        ...(allocations.length
          ? {
              voucherExpiresAt: Math.min(
                ...(await Promise.all(
                  allocations.map(
                    async (a) =>
                      (await this.db.get<Voucher>("vouchers", a.id))!.expiresAt,
                  ),
                )),
              ),
            }
          : {}),
      },
      remaining,
      key,
    );
    return c;
  }
  async completeOrder(user: User, orderId: string) {
    return this.db.atomic(async () => {
      const o = await this.db.get<Order>("orders", orderId);
      assert(o, "Order not found.", 404);
      await this.ownedStore(user, o.storeId);
      assert(o.status !== "cancelled", "This order has been cancelled.", 409);
      if (o.status === "done") return;
      await this.squareOrderStatus(o.id, "done");
      await requestSquareOrderState(this, o, "COMPLETED");
    });
  }
  async cancelOrder(user: User, orderId: string) {
    return this.db.atomic(async () => {
      const order = await this.db.get<Order>("orders", orderId);
      assert(order, "Order not found.", 404);
      await this.ownedStore(user, order.storeId);
      if (order.status === "cancelled") return;
      assert(
        order.status === "incoming",
        "This order is already completed.",
        409,
      );
      await this.squareOrderStatus(order.id, "cancelled");
      await requestSquareOrderState(this, order, "CANCELED");
    });
  }
  // Shared by authenticated owner actions and verified Square reconciliation.
  // Provider updates never enqueue an outbound change back to Square.
  async squareOrderStatus(
    orderId: string,
    status: "ready" | "done" | "cancelled",
  ) {
    return this.db.atomic(async () => {
      const order = await this.db.get<Order>("orders", orderId);
      assert(order, "Order not found.", 404);
      if (status === "ready" && order.status !== "incoming") return;
      const customer = await this.db.get<User>("users", order.userId);
      const notify =
        customer?.orderNotifications === true && !customer.disabled;
      const cancelled = status === "cancelled";
      const now = Date.now();
      const notification = cancelled
        ? "cancelledNotificationAt"
        : "readyNotificationAt";
      const send = notify && !order[notification];
      await this.db.put("orders", {
        ...order,
        ...(status === "ready"
          ? {}
          : { status, completedAt: order.completedAt ?? now }),
        ...(status === "ready" ? { readyAt: order.readyAt ?? now } : {}),
        ...(cancelled ? { cancelledAt: order.cancelledAt ?? now } : {}),
        ...(send ? { [notification]: now } : {}),
      });
      if (send)
        await this.queue(
          "push",
          customer!.id,
          cancelled
            ? "Your order has been cancelled"
            : "Your order is ready to collect",
          cancelled
            ? "Your order has been cancelled. Please contact the cafe about any payment."
            : "Your order is ready to collect.",
          { kind: cancelled ? "order-cancelled" : "order-ready", orderId },
        );
    });
  }
  async readOrderReadyNotification(user: User, orderId: string) {
    return this.db.atomic(async () => {
      const order = await this.db.get<Order>("orders", orderId);
      assert(order && order.userId === user.id, "Order not found.", 404);
      const cancelled = order.status === "cancelled";
      const at = cancelled
        ? order.cancelledNotificationAt
        : order.readyNotificationAt;
      const read = cancelled
        ? order.cancelledNotificationReadAt
        : order.readyNotificationReadAt;
      if (!at || read) return;
      await this.db.put("orders", {
        ...order,
        ...(cancelled
          ? { cancelledNotificationReadAt: Date.now() }
          : { readyNotificationReadAt: Date.now() }),
      });
    });
  }
  async deleteVouchers(user: User, ids: unknown) {
    assert(
      Array.isArray(ids) && ids.length > 0 && ids.length <= 1000,
      "Select vouchers to delete.",
    );
    const store = await this.ownedStore(user);
    for (const value of ids) {
      const v = await this.db.get<Voucher>("vouchers", String(value));
      assert(
        v && v.storeId === store.id && !v.reservedBy,
        "Voucher unavailable.",
        409,
      );
    }
    for (const value of ids) await this.db.delete("vouchers", String(value));
  }
  async assignVoucher(user: User, body: any) {
    return this.db.atomic(async () => {
      this.require(user, ["owner", "admin"]);
      const voucher = await this.db.get<Voucher>("vouchers", text(body.id));
      assert(voucher, "Voucher not found.", 404);
      await this.ownedStore(user, voucher.storeId);
      assert(
        !voucher.reservedBy &&
          voucher.expiresAt > Date.now() &&
          voucher.balance > 0,
        "This voucher is expired, empty or being used in a checkout.",
        409,
      );
      const address = email(body.email);
      const account = (await this.db.list<User>("users")).find(
        (account) => account.email.trim().toLowerCase() === address,
      );
      if (!account)
        await this.db.put<User>("users", {
          id: id(),
          email: address,
          role: "customer",
          name: "",
          phone: "",
          orderNotifications: true,
          announcements: true,
        });
      await this.db.put("vouchers", { ...voucher, email: address });
      return { id: voucher.id, email: address };
    });
  }
  async share(user: User, body: any) {
    this.require(user, ["customer", "owner", "admin"]);
    const v = await this.db.get<Voucher>("vouchers", text(body.id));
    assert(
      v && v.email === user.email && !v.reservedBy && v.expiresAt > Date.now(),
      "Voucher unavailable.",
      409,
    );
    const address = email(body.email);
    assert(address !== user.email, "Choose another recipient.");
    await this.db.put("vouchers", { ...v, email: address });
    await this.queue(
      "email",
      address,
      "A voucher has been shared with you",
      `Sign in with this email to use your cafe voucher ${v.code}.`,
    );
  }
  async adminSaveCafe(admin: User, body: any) {
    this.require(admin, ["admin"]);
    const store = await this.db.get<Store>("stores", text(body.storeId));
    assert(store, "Cafe not found.", 404);
    assert(
      ["free", "paid", ...TIER_IDS].includes(body.tier),
      "Choose a cafe tier.",
    );
    assert(
      typeof body.onlinePaymentsEnabled === "boolean",
      "Choose whether online payments are active.",
    );
    assert(
      ["AUD", "USD", "NZD", "GBP", "EUR"].includes(body.currency),
      "Select a supported currency.",
    );
    if (store.currency !== body.currency) {
      for (const kind of ["orders", "vouchers", "checkouts"])
        assert(
          !(await this.db.list<{ storeId: string }>(kind)).some(
            (row) => row.storeId === store.id,
          ),
          "Currency cannot change while orders, vouchers or checkouts exist.",
        );
      assert(
        !body.onlinePaymentsEnabled,
        "Deactivate online payments before changing currency.",
      );
    }
    assert(
      typeof body.address === "string" && body.address.length <= 300,
      "Cafe address must be 300 characters or fewer.",
    );
    assert(
      typeof body.phone === "string" && body.phone.length <= 40,
      "Contact number must be 40 characters or fewer.",
    );
    assert(
      typeof body.logo === "string" &&
        (!body.logo ||
          (body.logo.length < 180000 &&
            /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(
              body.logo,
            ))),
      "Upload a PNG, JPEG or WebP logo smaller than 130 KB.",
    );
    await this.setAccountTier(admin, store.ownerId, normalizeTier(body.tier));
    return this.db.put<Store>("stores", {
      ...store,
      name: text(body.name, 120),
      address: body.address.trim(),
      phone: body.phone.trim(),
      logo: body.logo,
      currency: body.currency,
      tier: body.tier,
      subscription: TIER_LABELS[normalizeTier(body.tier)],
      onlinePaymentsEnabled: body.onlinePaymentsEnabled,
    });
  }
  async deleteCafe(admin: User, rawStoreId: unknown) {
    return this.db.atomic(async () => {
      this.require(admin, ["admin"]);
      const store = await this.db.get<Store>("stores", text(rawStoreId));
      assert(store, "Cafe not found.", 404);
      assert(
        !(await this.db.list<Checkout>("checkouts")).some(
          (checkout) =>
            checkout.storeId === store.id && checkout.status === "pending",
        ) &&
          !(await this.db.list<Voucher>("vouchers")).some(
            (voucher) => voucher.storeId === store.id && !!voucher.reservedBy,
          ),
        "Resolve pending checkouts before deleting this cafe.",
        409,
      );
      for (const kind of [
        "menu",
        "templates",
        "vouchers",
        "orders",
        "checkouts",
        "builds",
        "savedCards",
        "paymentForms",
        "paymentAttempts",
        "squareConfigurations",
        "coffeeLoyalty",
        "customerActivity",
      ])
        for (const row of await this.db.list<{ id: string; storeId?: string }>(
          kind,
        ))
          if (row.storeId === store.id) await this.db.delete(kind, row.id);
      await this.db.delete("stores", store.id);
      await this.db.delete("paymentIntegrations", store.id);
      const stores = await this.db.list<Store>("stores");
      for (const account of await this.db.list<User>("users")) {
        if (account.storeId !== store.id) continue;
        const updated: User = { ...account };
        delete updated.storeId;
        const replacement = stores.find((cafe) => cafe.ownerId === account.id);
        if (replacement) updated.storeId = replacement.id;
        // An owner without a cafe can select a role again on their next sign-in.
        else if (updated.role === "owner") delete updated.role;
        await this.db.put("users", updated);
      }
      return { ok: true };
    });
  }
  async adminChangeEmail(admin: User, userId: string, raw: unknown) {
    return this.db.atomic(async () => {
      this.require(admin, ["admin"]);
      const target = await this.db.get<User>("users", userId);
      assert(target, "Account not found.", 404);
      const address = email(raw);
      assert(
        !(await this.db.list<User>("users")).some(
          (account) =>
            account.id !== target.id &&
            account.email.trim().toLowerCase() === address,
        ),
        "This email already has an account.",
        409,
      );
      if (address === target.email) return target;
      assert(
        !(await this.db.list<Checkout>("checkouts")).some(
          (checkout) =>
            checkout.userId === target.id && checkout.status === "pending",
        ),
        "Finish or cancel pending checkouts before changing this email address.",
        409,
      );
      const vouchers = (await this.db.list<Voucher>("vouchers")).filter(
        (voucher) => voucher.email === target.email,
      );
      assert(
        vouchers.every((voucher) => !voucher.reservedBy),
        "Finish or cancel pending checkouts before changing this email address.",
        409,
      );
      for (const voucher of vouchers)
        await this.db.put("vouchers", { ...voucher, email: address });
      await this.db.delete("emailChanges", target.id);
      await this.db.delete("otp", target.email);
      await this.db.delete("otp", address);
      return this.db.put<User>("users", {
        ...target,
        email: address,
        ...(isAdminAccount(target) ? { adminAccount: true } : {}),
      });
    });
  }
  async saveProfile(user: User, body: any) {
    if (body.banner !== undefined) this.require(user, ["owner"]);
    user.name = text(body.name, 120);
    user.phone = typeof body.phone === "string" ? body.phone.slice(0, 40) : "";
    if (user.role === "owner") {
      const s = await this.ownedStore(user);
      assert(
        ["AUD", "USD", "NZD", "GBP", "EUR"].includes(body.currency),
        "Select a supported currency.",
      );
      if (s.currency !== body.currency)
        assert(
          !(await this.db.list<Order>("orders")).some(
            (o) => o.storeId === s.id,
          ) &&
            !(await this.db.list<Voucher>("vouchers")).some(
              (v) => v.storeId === s.id,
            ) &&
            !(await this.db.list<Checkout>("checkouts")).some(
              (checkout) => checkout.storeId === s.id,
            ),
          "Currency cannot change while orders, vouchers or checkouts exist.",
        );
      const logo = typeof body.logo === "string" ? body.logo : s.logo;
      if (logo && logo !== s.logo)
        assert(
          (await this.storePlan(s)).brandedLogo,
          "A branded cafe logo is not included in this cafe's tier.",
          403,
        );
      let banner = s.banner;
      if (body.banner !== undefined && body.banner !== s.banner) {
        assert(typeof body.banner === "string", "Choose a banner image.");
        banner = body.banner
          ? (
              await (
                await import("./cafe-banner")
              ).prepareCafeBanner(body.banner)
            ).image
          : "";
      }
      assert(
        !logo ||
          (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo) &&
            logo.length < 180000),
        "Upload a PNG, JPEG, or WebP logo smaller than 130 KB.",
      );
      await this.db.put("stores", {
        ...s,
        name: text(body.storeName, 120),
        address:
          typeof body.address === "string" ? body.address.slice(0, 300) : "",
        phone: user.phone,
        currency: body.currency,
        logo,
        ...(banner !== undefined ? { banner } : {}),
      });
    }
    let profile: User = {
      ...(await this.db.get<User>("users", user.id))!,
      name: user.name,
      phone: user.phone,
    };
    if (user.role === "customer") {
      assert(
        body.companyName === undefined ||
          (typeof body.companyName === "string" &&
            body.companyName.trim().length <= 120),
        "Company name must be 120 characters or fewer.",
      );
      const companyName =
        typeof body.companyName === "string"
          ? body.companyName.trim()
          : (profile.companyName ?? "");
      profile =
        profile.role === "customer"
          ? customerCompanyProfile(profile, companyName)
          : { ...profile, companyName };
    }
    return await this.db.put("users", profile);
  }
  async ownerPromotionStore(user: User, storeId: unknown) {
    this.require(user, ["owner"]);
    return this.ownedStore(user, text(storeId));
  }
  async ownerReportTimeZone(user: User) {
    this.require(user, ["owner"]);
    const store = await this.ownedStore(user);
    return { storeId: store.id, timeZone: await cafeTimeZone(this.db, store) };
  }
  async ownerOrderReport(user: User, body: any) {
    this.require(user, ["owner"]);
    return this.db.atomic(async () => {
      const store = await this.ownedStore(user);
      const timeZone = await cafeTimeZone(this.db, store);
      const startDate = text(body?.startDate, 10),
        endDate = text(body?.endDate, 10);
      try {
        reportDateRange(startDate, endDate, timeZone);
      } catch (error) {
        throw new AppError((error as Error).message, 400);
      }
      return buildOrderReport(this.db, store, startDate, endDate, timeZone);
    });
  }
  async trackOrderAgain(user: User, body: any) {
    this.require(user, ["customer"]);
    return this.db.atomic(async () => {
      const order = await this.db.get<Order>("orders", text(body?.orderId));
      assert(order && order.userId === user.id, "Order not found.", 404);
      const key = text(body?.key, 100);
      assert(key, "A request key is required.");
      const eventId = `order-again:${user.id}:${key}`;
      const existing = await this.db.get<CustomerActivityEvent>(
        "customerActivity",
        eventId,
      );
      if (!existing)
        await this.db.put<CustomerActivityEvent>("customerActivity", {
          id: eventId,
          storeId: order.storeId,
          userId: user.id,
          type: "order-again",
          createdAt: Date.now(),
        });
      return { ok: true };
    });
  }
  async ownerCustomerActivity(user: User, body: any) {
    this.require(user, ["owner"]);
    assert(
      ["month", "3months", "6months", "ytd"].includes(body?.period),
      "Choose a valid activity period.",
    );
    return this.db.atomic(async () => {
      const store = await this.ownedStore(user);
      const timeZone = await cafeTimeZone(this.db, store);
      const dates = activityDates(
        body.period as ActivityPeriod,
        Date.now(),
        timeZone,
      );
      return buildCustomerActivity(
        this.db,
        store,
        dates.startDate,
        dates.endDate,
        timeZone,
      );
    });
  }
  async ownerOrderTrends(user: User, body: any) {
    this.require(user, ["owner"]);
    return this.db.atomic(async () => {
      const store = await this.ownedStore(user);
      const timeZone = await cafeTimeZone(this.db, store);
      const startDate = text(body?.startDate, 10),
        endDate = text(body?.endDate, 10);
      try {
        reportDateRange(startDate, endDate, timeZone);
      } catch (error) {
        throw new AppError((error as Error).message, 400);
      }
      return buildOrderTrends(this.db, store, startDate, endDate, timeZone);
    });
  }
  private adminReportRange(user: User, body: any) {
    this.require(user, ["admin"]);
    try {
      const range = calendarDateRange(body?.startDate, body?.endDate);
      return {
        ...range,
        startDate: body.startDate as string,
        endDate: body.endDate as string,
      };
    } catch (error) {
      throw new AppError((error as Error).message, 400);
    }
  }
  async adminFeedbackReport(
    user: User,
    body: any,
  ): Promise<AdminFeedbackReport> {
    const { startDate, endDate, start, endExclusive } = this.adminReportRange(
      user,
      body,
    );
    assert(
      body.storeIds === undefined ||
        (Array.isArray(body.storeIds) &&
          body.storeIds.length > 0 &&
          body.storeIds.every(
            (id: unknown) => typeof id === "string" && id.trim().length > 0,
          )),
      "Choose at least one cafe or select all cafes.",
    );
    return this.db.atomic(async () => {
      const feedback = await this.feedbackInbox(user);
      if (body.storeIds) {
        const known = new Set([
          ...(await this.db.list<Store>("stores")).map((store) => store.id),
          ...feedback.map((item) => item.storeId).filter(Boolean),
        ]);
        assert(
          body.storeIds.every((id: string) => known.has(id)),
          "Choose cafes from the list.",
        );
      }
      const selected = body.storeIds ? new Set<string>(body.storeIds) : null;
      return {
        startDate,
        endDate,
        rows: feedback
          .filter(
            (row) =>
              row.createdAt >= start &&
              row.createdAt < endExclusive &&
              (!selected || (row.storeId && selected.has(row.storeId))),
          )
          .map(
            ({
              id,
              storeId,
              storeName,
              senderRole,
              email,
              rating,
              subject,
              message,
              createdAt,
            }) => ({
              id,
              storeId,
              storeName,
              senderRole,
              email,
              rating,
              subject,
              message,
              createdAt,
            }),
          ),
      };
    });
  }
  async adminErrorLogReport(user: User, body: any): Promise<AdminLogReport> {
    const { startDate, endDate, start, endExclusive } = this.adminReportRange(
      user,
      body,
    );
    const category = this.adminLogCategory(body.category);
    return this.db.atomic(async () => ({
      startDate,
      endDate,
      rows: (await this.db.list<ErrorLog>("logs"))
        .filter((row) => row.createdAt >= start && row.createdAt < endExclusive)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(categorizeErrorLog)
        .filter((row) => !category || row.category === category),
    }));
  }
  private adminLogCategory(value: unknown): ErrorLogCategory | undefined {
    assert(
      value === undefined || value === "" || isErrorLogCategory(value),
      "Choose an error category from the list.",
    );
    return value === "" ? undefined : (value as ErrorLogCategory | undefined);
  }
  async adminErrorLogs(
    user: User,
    rawCategory?: unknown,
  ): Promise<AdminErrorLogList> {
    this.require(user, ["admin"]);
    const category = this.adminLogCategory(rawCategory);
    return this.db.atomic(async () => {
      const all = await this.db.list<ErrorLog>("logs");
      const matching = all
        .map(categorizeErrorLog)
        .filter((row) => !category || row.category === category)
        .sort((a, b) => b.createdAt - a.createdAt);
      return {
        rows: matching.slice(0, ADMIN_LOG_LIMIT),
        total: all.length,
        matching: matching.length,
      };
    });
  }
  async deleteAllErrorLogs(user: User, body: any) {
    this.require(user, ["admin"]);
    assert(
      body?.confirm === true,
      "Confirm that you want to delete all error logs.",
    );
    return this.db.atomic(async () => {
      const logs = await this.db.list<ErrorLog>("logs");
      for (const log of logs) await this.db.delete("logs", log.id);
      return { deleted: logs.length };
    });
  }
  async sendFeedback(user: User, body: any) {
    this.require(user, ["customer", "owner"]);
    return this.db.atomic(async () => {
      let store: Store | undefined;
      if (user.role === "customer") {
        store = await this.db.get<Store>("stores", text(body.storeId));
        assert(store, "Choose a cafe for your feedback.", 404);
      } else {
        assert(
          !body.storeId || body.storeId === user.storeId,
          "Choose your own cafe.",
          403,
        );
        if (user.storeId) store = await this.ownedStore(user, user.storeId);
      }
      return this.db.put<Feedback>("feedback", {
        id: id(),
        userId: user.id,
        email: user.email,
        senderRole: user.role,
        ...(store ? { storeId: store.id, storeName: store.name } : {}),
        rating: integer(body.rating, 1, 5),
        subject: text(body.subject, 100),
        message: text(body.message, 4000),
        createdAt: Date.now(),
      });
    });
  }
  async feedbackInbox(user: User): Promise<Feedback[]> {
    this.require(user, ["owner", "admin"]);
    const feedback = await this.db.list<Feedback>("feedback");
    if (user.role === "admin")
      return feedback
        .filter((item) => !item.adminDeletedAt)
        .sort((a, b) => b.createdAt - a.createdAt);
    const store = user.storeId
      ? await this.db.get<Store>("stores", user.storeId)
      : undefined;
    if (!store || store.ownerId !== user.id) return [];
    return feedback
      .filter(
        (item) =>
          item.senderRole === "customer" &&
          item.storeId === store.id &&
          !item.ownerDeletedAt,
      )
      .sort((a, b) => b.createdAt - a.createdAt);
  }
  async deleteFeedback(user: User, feedbackId: string) {
    this.require(user, ["owner", "admin"]);
    return this.db.atomic(async () => {
      const feedback = await this.db.get<Feedback>("feedback", feedbackId);
      assert(feedback, "Feedback not found.", 404);
      const field = user.role === "admin" ? "adminDeletedAt" : "ownerDeletedAt";
      if (user.role === "owner") {
        const store = await this.ownedStore(user);
        assert(
          feedback.senderRole === "customer" && feedback.storeId === store.id,
          "Feedback not found.",
          404,
        );
      }
      if (!feedback[field])
        await this.db.put("feedback", { ...feedback, [field]: Date.now() });
    });
  }
  async bootstrap(
    user: User | null,
    deferMenus = false,
  ): Promise<Omit<Bootstrap, "paymentsEnabled" | "cards">> {
    const allStores = (await this.db.list<Store>("stores")).filter(
      (store) => !store.registrationPending || user?.role === "admin",
    );
    const plans = await this.tierPlans();
    const stores = await Promise.all(
      allStores.map(async ({ ownerId, ...s }) => {
        const tier = await this.storeTier({ ...s, ownerId });
        return {
          ...s,
          ownerId: "",
          tier,
          subscription: TIER_LABELS[tier],
          logo:
            user?.role === "owner" ||
            user?.role === "admin" ||
            plans[tier].brandedLogo
              ? s.logo
              : "",
          reportTimeZone:
            user?.role === "owner" && user.storeId === s.id
              ? await cachedCafeTimeZone(this.db, { ...s, ownerId })
              : undefined,
        };
      }),
    );
    const menu = (deferMenus ? [] : await this.db.list<MenuItem>("menu")).map(
      (item) => {
        const store = stores.find((row) => row.id === item.storeId);
        return user?.role === "owner" ||
          user?.role === "admin" ||
          plans[normalizeTier(store?.tier)].menuImages
          ? item
          : { ...item, image: undefined };
      },
    );
    const settings = (await this.db.get<{
      subscriptionPrice: number;
      defaultLogo?: string;
      brandIdentity?: string;
    }>("settings", "global")) ?? { subscriptionPrice: 2900 };
    const appLogo = defaultAppLogo(settings);
    if (!user)
      return {
        user: null,
        appLogo,
        tierPlans: plans,
        stores,
        menu,
        orders: [],
        vouchers: [],
        templates: [],
        demo: this.demo,
      };
    const owner = user.role === "owner";
    const admin = user.role === "admin";
    return {
      user: { ...user, stripeCustomer: undefined },
      ...(user.role === "customer" && !deferMenus
        ? {
            coffeeRewards: await Promise.all(
              allStores.map((store) => this.coffeeProgress(user.id, store)),
            ),
          }
        : {}),
      appLogo,
      tierPlans: plans,
      ...(admin || owner ? { feedback: await this.feedbackInbox(user) } : {}),
      stores,
      menu: menu.filter((m) => !owner || m.storeId === user.storeId),
      orders: (await this.db.list<Order>("orders"))
        .filter(
          (o) =>
            admin ||
            (owner && o.storeId === user.storeId) ||
            o.userId === user.id,
        )
        .sort((a, b) => b.createdAt - a.createdAt),
      vouchers: (await this.db.list<Voucher>("vouchers")).filter(
        (v) =>
          v.expiresAt > Date.now() &&
          v.balance > 0 &&
          (admin ||
            (owner && v.storeId === user.storeId) ||
            (user.role === "customer" && v.email === user.email)),
      ),
      pendingVoucherPurchases: (await this.db.list<Checkout>("checkouts"))
        .filter(
          (checkout) =>
            checkout.type === "vouchers" &&
            checkout.status === "pending" &&
            checkout.payload?.cashPending === true &&
            checkout.payload.expiresAt > Date.now() &&
            (admin ||
              (owner && checkout.storeId === user.storeId) ||
              checkout.userId === user.id),
        )
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((checkout) => ({
          id: checkout.id,
          orderNumber: checkout.orderNumber,
          storeId: checkout.storeId,
          email: checkout.payload.assignedEmail,
          quantity: checkout.payload.quantity,
          amount: checkout.payload.amount,
          total: checkout.amount,
          currency: checkout.currency.toUpperCase(),
          expiresAt: checkout.payload.expiresAt,
          createdAt: checkout.createdAt,
        })),
      templates: (await this.db.list<MenuItem>("templates")).filter(
        (t) => t.storeId === user.storeId,
      ),
      demo: this.demo,
      ...(admin
        ? {
            users: (await this.db.list<User>("users")).map((u) => ({
              ...u,
              stripeCustomer: undefined,
            })),
            logs: (await this.db.list<ErrorLog>("logs"))
              .sort((a, b) => b.createdAt - a.createdAt)
              .slice(0, ADMIN_LOG_LIMIT)
              .map(categorizeErrorLog),
            settings,
            builds: await this.db.list("builds"),
          }
        : {}),
    };
  }
  async seed() {
    if (!this.demo || (await this.db.list<Store>("stores")).length) return;
    await this.db.atomic(async () => {
      const owner = await this.db.put("users", {
        id: "demo-owner",
        email: "owner@cafe.test",
        role: "owner",
        name: "Anne Miren Arevalo",
        phone: "",
        storeId: "demo-cafe",
        orderNotifications: true,
        announcements: true,
      } as User);
      await this.db.put("stores", {
        id: "demo-cafe",
        ownerId: owner.id,
        name: "Gordon",
        address: "123 Bourke Street, Melbourne VIC 3000",
        phone: "",
        currency: "AUD",
        logo: "",
        tier: "free",
        subscription: "Free",
      } as Store);
      await this.db.put("cafeTimeZones", {
        id: cafeTimeZoneKey("123 Bourke Street, Melbourne VIC 3000"),
        timeZone: "Australia/Melbourne",
        expires: Date.now() + 30 * 86400000,
      });
      await this.addTemplate(owner, "Coffee");
      await this.addTemplate(owner, "Food");
      await this.db.put<User>("users", {
        id: "demo-customer-user",
        email: "customer@cafe.test",
        role: "customer",
        name: "John Parker",
        phone: "",
        orderNotifications: true,
        announcements: true,
      });
      for (let i = 0; i < 4; i++)
        await this.db.put("vouchers", {
          id: id(),
          code: `cafe0${i}`,
          storeId: "demo-cafe",
          balance: [1500, 500, 200, 180][i],
          initialAmount: 1500,
          expiresAt: Date.UTC(new Date().getUTCFullYear() + 1, 9, 1),
          ...(i < 2 ? { email: "customer@cafe.test" } : {}),
        });
      const first = (await this.db.list<MenuItem>("menu"))[0];
      for (const [i, name] of [
        "John P.",
        "Maria A.",
        "Stephen K.",
        "Miren A.",
      ].entries())
        await this.db.put("orders", {
          orderNumber: await nextOrderNumber(this.db),
          id: id(),
          storeId: "demo-cafe",
          userId: "demo-customer-user",
          customer: name,
          lines: [
            {
              itemId: first.id,
              selections: {},
              name:
                i === 3 ? "Hot chocolate" : i === 0 ? "Latte" : "Cappuccino",
              description:
                i === 0
                  ? "Almond milk, Strong, 1 Sugar"
                  : "Oat milk, Extra Strong, 2 Sugars",
              quantity: i === 2 ? 2 : 1,
              note: "",
              unitAmount: 520,
            },
          ],
          total: i === 2 ? 1040 : 520,
          voucherAmount: 0,
          payment: "demo",
          status: "incoming",
          createdAt: Date.now() - i * 120000,
        } as Order);
    });
  }
}
export { templateNames };
