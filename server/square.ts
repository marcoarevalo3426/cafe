import { APP_NAME } from "../src/brand";
import { SquareOrders } from "./square-orders";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { assert, AppError, type Checkout, type Domain } from "./domain";
import type {
  Store,
  User,
  SquareIntegrationStatus,
  SquareConfigurations,
  SavedCard,
} from "../src/types";

type Integration = SquareIntegrationStatus & {
  id: string;
  encryptedToken: string;
  currency: string;
  country?: string;
};
type Configuration = { id: string; storeId: string; integration: Integration };
export interface SquareCheckout {
  integrationId: string;
  returnUrl: string;
  linkId?: string;
  orderId?: string;
  url?: string;
  mode?: "direct";
  method?: "card" | "apple-pay" | "google-pay";
  savedCardId?: string;
  paymentId?: string;
  cancelRequested?: boolean;
}
type VaultCard = SavedCard & {
  userId: string;
  providerId: string;
  customerId: string;
  fingerprint: string;
  integration: Integration;
};
type SquareForm = {
  id: string;
  userId: string;
  storeId: string;
  purpose: "save" | "charge";
  method: "card" | "apple-pay" | "google-pay";
  checkoutId?: string;
  cardId?: string;
  expires: number;
  returnUrl: string;
  complete?: boolean;
  source?: string;
  name?: string;
  integration: Integration;
};
const empty: SquareIntegrationStatus = {
  environment: "sandbox",
  locationId: "",
  applicationId: "",
  configured: false,
};
class SquareApiError extends AppError {
  constructor(public providerStatus: number) {
    super(
      "Square could not process the request. Check the integration details or payment status.",
      502,
    );
  }
}

export class SquarePayments {
  constructor(
    private domain: Domain,
    private request: typeof fetch = fetch,
    private keyValue = () => process.env.PAYMENT_ENCRYPTION_KEY,
  ) {}
  private key() {
    const value = this.keyValue();
    assert(
      value && /^[a-f0-9]{64}$/i.test(value),
      "Payment credential storage is not configured on this server.",
      503,
    );
    return Buffer.from(value, "hex");
  }
  private encrypt(storeId: string, token: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    cipher.setAAD(Buffer.from(storeId));
    const ciphertext = Buffer.concat([
      cipher.update(token, "utf8"),
      cipher.final(),
    ]);
    return [iv, cipher.getAuthTag(), ciphertext]
      .map((part) => part.toString("base64"))
      .join(".");
  }
  private token(config: Integration) {
    try {
      const [iv, tag, data] = config.encryptedToken
        .split(".")
        .map((part) => Buffer.from(part, "base64"));
      const decipher = createDecipheriv("aes-256-gcm", this.key(), iv);
      decipher.setAAD(Buffer.from(config.id));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString(
        "utf8",
      );
    } catch {
      throw new AppError(
        "Square credentials are unavailable. Ask an administrator to update the integration.",
        503,
      );
    }
  }
  private async call(
    config: Integration,
    path: string,
    method = "GET",
    body?: unknown,
  ) {
    let response: Response;
    try {
      response = await this.request(
        (config.environment === "production"
          ? "https://connect.squareup.com"
          : "https://connect.squareupsandbox.com") +
          "/v2" +
          path,
        {
          method,
          headers: {
            Authorization: `Bearer ${this.token(config)}`,
            "Content-Type": "application/json",
            "Square-Version": "2026-11-18",
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(15000),
        },
      );
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        "Square is temporarily unavailable. Please retry or check payment status.",
        503,
      );
    }
    if (!response.ok) throw new SquareApiError(response.status);
    try {
      return (await response.json()) as any;
    } catch {
      throw new AppError(
        "Square returned an unreadable response. Please check payment status.",
        502,
      );
    }
  }
  async status(storeId: string): Promise<SquareIntegrationStatus> {
    const config = await this.domain.db.get<Integration>(
      "paymentIntegrations",
      storeId,
    );
    return this.integrationStatus(storeId, config);
  }
  private async integrationStatus(
    storeId: string,
    config?: Integration,
  ): Promise<SquareIntegrationStatus> {
    if (!config) return { ...empty };
    let configured = true;
    try {
      this.token(config);
      const store = await this.domain.db.get<Store>("stores", storeId);
      configured =
        !!store &&
        config.id === storeId &&
        store.currency === config.currency &&
        !!config.applicationId;
    } catch {
      configured = false;
    }
    const { environment, locationId, applicationId, locationName } = config;
    return { environment, locationId, applicationId, locationName, configured };
  }
  private async savedConfiguration(
    storeId: string,
    environment: "sandbox" | "production",
  ) {
    const active = await this.domain.db.get<Integration>(
      "paymentIntegrations",
      storeId,
    );
    if (active?.id === storeId && active.environment === environment)
      return active;
    const saved = (
      await this.domain.db.get<Configuration>(
        "squareConfigurations",
        `${storeId}:${environment}`,
      )
    )?.integration;
    return saved?.id === storeId && saved.environment === environment
      ? saved
      : undefined;
  }
  private remember(config: Integration) {
    return this.domain.db.put<Configuration>("squareConfigurations", {
      id: `${config.id}:${config.environment}`,
      storeId: config.id,
      integration: config,
    });
  }
  async configurations(
    user: User,
    storeId: string,
  ): Promise<SquareConfigurations> {
    this.domain.require(user, ["admin"]);
    assert(await this.domain.db.get("stores", storeId), "Cafe not found.", 404);
    const active = await this.domain.db.get<Integration>(
      "paymentIntegrations",
      storeId,
    );
    const status = async (environment: "sandbox" | "production") => {
      const config = await this.savedConfiguration(storeId, environment);
      return config
        ? this.integrationStatus(storeId, config)
        : { ...empty, environment };
    };
    return {
      activeEnvironment: active?.environment ?? null,
      sandbox: await status("sandbox"),
      production: await status("production"),
    };
  }
  private async assertNoPendingPayments(storeId: string) {
    assert(
      !(await this.domain.db.list<Checkout>("checkouts")).some(
        (c) => c.storeId === storeId && c.status === "pending" && c.square,
      ),
      "Resolve pending Square checkouts before changing the integration.",
      409,
    );
    const sync = await this.domain.db.get<{
      tasks?: { provider: string; storeId?: string }[];
    }>("monitoring", "provider-sync");
    assert(
      !sync?.tasks?.some(
        (task) => task.provider === "square" && task.storeId === storeId,
      ),
      "Finish the cafe's Square provider sync before changing the integration.",
      409,
    );
  }
  async activateEnvironment(user: User, storeId: string, body: any) {
    this.domain.require(user, ["admin"]);
    assert(
      ["sandbox", "production"].includes(body?.environment),
      "Choose a Square environment.",
    );
    await this.domain.db.atomic(async () => {
      await this.domain.ownedStore(user, storeId);
      const config = await this.savedConfiguration(storeId, body.environment);
      assert(
        config && (await this.integrationStatus(storeId, config)).configured,
        "Verify and save the selected Square configuration before activating it.",
        409,
      );
      const current = await this.domain.db.get<Integration>(
        "paymentIntegrations",
        storeId,
      );
      if (current && this.sameIntegration(current, config)) return;
      await this.assertNoPendingPayments(storeId);
      if (current) await this.remember(current);
      await this.domain.db.put("paymentIntegrations", config);
      const store = await this.domain.ownedStore(user, storeId);
      await this.domain.db.put("stores", {
        ...store,
        paymentProvider: "square",
        onlinePaymentsEnabled: store.onlinePaymentsEnabled ?? false,
      });
    });
    return this.configurations(user, storeId);
  }
  async monitoringPage(
    storeId: string,
    kind: "payments" | "refunds",
    start: string,
    end: string,
    cursor?: string,
  ) {
    const config = await this.config(storeId);
    const query = new URLSearchParams({
      begin_time: start,
      end_time: end,
      location_id: config.locationId,
      limit: "100",
      sort_order: "ASC",
    });
    if (cursor) query.set("cursor", cursor);
    const response = await this.call(config, `/${kind}?${query}`);
    return {
      applicationId: config.applicationId,
      cursor: response.cursor as string | undefined,
      rows: response[kind] ?? [],
    };
  }
  async monitoringPayment(storeId: string, paymentId: string) {
    const config = await this.config(storeId);
    const result = await this.call(
      config,
      `/payments/${encodeURIComponent(paymentId)}`,
    );
    return { applicationId: config.applicationId, payment: result.payment };
  }
  async configure(user: User, storeId: string, body: any, activate = true) {
    if (!activate) this.domain.require(user, ["admin"]);
    const store = await this.domain.ownedStore(user, storeId);
    assert(
      ["sandbox", "production"].includes(body.environment),
      "Choose a Square environment.",
    );
    assert(
      typeof body.locationId === "string" &&
        /^[A-Za-z0-9_-]{1,100}$/.test(body.locationId),
      "Enter a valid Square location ID.",
    );
    assert(
      typeof body.applicationId === "string" &&
        body.applicationId.trim().length > 0 &&
        body.applicationId.length <= 150,
      "Enter a valid Square application ID.",
    );
    const old = await this.savedConfiguration(storeId, body.environment);
    assert(
      typeof body.accessToken === "string" && body.accessToken.length <= 4096,
      "Enter a Square access token.",
    );
    const token =
      body.accessToken.trim() ||
      (old && old.environment === body.environment ? this.token(old) : "");
    assert(
      token.length > 0 && !/[\r\n]/.test(token),
      "Enter a Square access token for the selected environment.",
    );
    const config: Integration = {
      id: storeId,
      environment: body.environment,
      locationId: body.locationId,
      applicationId: body.applicationId?.trim() ?? "",
      configured: true,
      currency: store.currency,
      encryptedToken: this.encrypt(storeId, token),
    };
    const { location } = await this.call(
      config,
      `/locations/${encodeURIComponent(config.locationId)}`,
    );
    assert(
      location?.id === config.locationId &&
        location.status === "ACTIVE" &&
        location.currency === store.currency &&
        location.capabilities?.includes("CREDIT_CARD_PROCESSING"),
      "Square location must be active, support cards and use the cafe's currency.",
    );
    config.locationName = location.name;
    if (
      typeof location.country === "string" &&
      /^[A-Z]{2}$/.test(location.country)
    )
      config.country = location.country;
    await this.domain.db.atomic(async () => {
      const current = await this.domain.ownedStore(user, storeId);
      assert(
        current && current.currency === location.currency,
        "The cafe changed. Reload its settings.",
        409,
      );
      const active = await this.domain.db.get<Integration>(
        "paymentIntegrations",
        storeId,
      );
      const apply = activate || active?.environment === config.environment;
      if (apply) await this.assertNoPendingPayments(storeId);
      if (active) await this.remember(active);
      await this.remember(config);
      if (apply) {
        await this.domain.db.put("paymentIntegrations", config);
        await this.domain.db.put("stores", {
          ...current,
          paymentProvider: "square",
          onlinePaymentsEnabled: current.onlinePaymentsEnabled ?? false,
        });
      } else {
        await this.domain.monitoring.activity(
          "payment_settings_change",
          `Cafe Square ${config.environment} configuration saved.`,
          {
            actor: {
              id: user.id,
              email: user.email,
              role: user.role ?? "unassigned",
            },
            storeId,
            target: storeId,
          },
        );
      }
    });
    return this.integrationStatus(storeId, config);
  }
  private async config(storeId: string) {
    const config = await this.domain.db.get<Integration>(
      "paymentIntegrations",
      storeId,
    );
    assert(config, "Configure the cafe's Square integration first.", 503);
    return config;
  }
  async ordersConnection(
    storeId: string,
    environment?: "sandbox" | "production",
  ) {
    const config = environment
      ? await this.savedConfiguration(storeId, environment)
      : await this.domain.db.get<Integration>("paymentIntegrations", storeId);
    if (!config) return;
    return {
      environment: config.environment,
      locationId: config.locationId,
      currency: config.currency,
      call: (path: string, method = "GET", body?: unknown) =>
        this.call(config, path, method, body),
    };
  }
  async start(checkout: Checkout, returnUrl: string) {
    let c = await this.domain.db.atomic(async () => {
      const current = await this.domain.db.get<Checkout>(
        "checkouts",
        checkout.id,
      );
      assert(
        current?.status === "pending",
        "Checkout is no longer pending.",
        409,
      );
      if (current.square) return current;
      const store = await this.domain.db.get<Store>("stores", current.storeId);
      assert(
        store?.onlinePaymentsEnabled === true &&
          store.paymentProvider === "square",
        "Online payments are disabled for this cafe.",
        403,
      );
      await this.domain.requireCardPayments(
        (await this.domain.account(current.userId))!,
      );
      const config = await this.config(current.storeId);
      assert(
        config.currency === current.currency.toUpperCase(),
        "Square location currency does not match this cafe. Update the integration.",
        409,
      );
      assert(
        (current.payload.voucherExpiresAt ?? Infinity) >
          Date.now() + 30 * 60000,
        "This voucher expires too soon for online payment. Choose another voucher.",
      );
      return this.domain.db.put<Checkout>("checkouts", {
        ...current,
        square: { integrationId: current.storeId, returnUrl },
      });
    });
    if (!c.square!.linkId) {
      const config = await this.config(c.square!.integrationId);
      const result = await this.call(
        config,
        "/online-checkout/payment-links",
        "POST",
        {
          idempotency_key: c.id,
          order: {
            location_id: config.locationId,
            reference_id: c.id,
            line_items: [
              {
                name:
                  c.type === "order"
                    ? `${APP_NAME} order`
                    : `${APP_NAME} vouchers`,
                quantity: "1",
                base_price_money: {
                  amount: c.amount,
                  currency: c.currency.toUpperCase(),
                },
              },
            ],
          },
          checkout_options: {
            redirect_url: `${c.square!.returnUrl}/?checkout=${encodeURIComponent(c.id)}`,
            allow_tipping: false,
            ask_for_shipping_address: false,
            accepted_payment_methods: {
              apple_pay: true,
              google_pay: true,
              cash_app_pay: false,
              afterpay_clearpay: false,
              bank_account: false,
            },
          },
        },
      );
      const link = result.payment_link;
      assert(
        link?.id && link.order_id && typeof link.url === "string",
        "Square did not return a checkout link. Please retry.",
        502,
      );
      const url = new URL(link.url);
      assert(
        url.protocol === "https:" &&
          [
            "square.link",
            "sandbox.square.link",
            "checkout.square.site",
            "connect.squareup.com",
            "connect.squareupsandbox.com",
          ].includes(url.hostname),
        "Square returned an unexpected checkout URL.",
        502,
      );
      c = await this.domain.db.atomic(async () => {
        const current = (await this.domain.db.get<Checkout>(
          "checkouts",
          c.id,
        ))!;
        assert(
          current.status === "pending",
          "Checkout is no longer pending.",
          409,
        );
        return this.domain.db.put<Checkout>("checkouts", {
          ...current,
          square: {
            ...current.square!,
            linkId: link.id,
            orderId: link.order_id,
            url: link.url,
          },
        });
      });
    }
    return c.square!.url!;
  }
  async sync(checkout: Checkout) {
    if (checkout.square?.mode === "direct") return this.syncDirect(checkout);
    let c = (await this.domain.db.get<Checkout>("checkouts", checkout.id))!;
    if (c.status !== "pending" || !c.square) return c;
    if (!c.square.orderId) {
      await this.start(c, c.square.returnUrl);
      c = (await this.domain.db.get<Checkout>("checkouts", c.id))!;
    }
    const config = await this.config(c.square!.integrationId);
    const { order } = await this.call(
      config,
      `/orders/${encodeURIComponent(c.square!.orderId!)}`,
    );
    assert(
      order?.id === c.square!.orderId &&
        order.location_id === config.locationId &&
        order.reference_id === c.id,
      "Square order does not match this checkout.",
      409,
    );
    const tenders = order.tenders ?? [];
    const ids = [
      ...new Set<string>(tenders.map((t: any) => t.payment_id).filter(Boolean)),
    ];
    let paid = 0;
    let inProgress = false;
    for (const id of ids) {
      const { payment } = await this.call(
        config,
        `/payments/${encodeURIComponent(id)}`,
      );
      assert(
        payment?.order_id === order.id &&
          payment.location_id === config.locationId,
        "Square payment does not match this cafe.",
        409,
      );
      if (payment.status === "COMPLETED") {
        assert(
          payment.amount_money?.currency === c.currency.toUpperCase() &&
            Number.isSafeInteger(payment.amount_money.amount),
          "Square payment currency does not match.",
          409,
        );
        paid += payment.amount_money.amount;
      } else if (!["CANCELED", "FAILED"].includes(payment.status))
        inProgress = true;
    }
    if (paid > 0) {
      assert(
        paid === c.amount &&
          !inProgress &&
          order.total_money?.amount === c.amount &&
          order.total_money?.currency === c.currency.toUpperCase(),
        "Square payment amount does not match. Contact the cafe before retrying.",
        409,
      );
      await this.domain.fulfill(c.id, "Square · Card / Apple Pay / Google Pay");
    } else if (order.state === "CANCELED" && !inProgress) {
      await this.domain.db.atomic(() => this.domain.cancelCheckout(c.id));
    }
    return (await this.domain.db.get<Checkout>("checkouts", c.id))!;
  }
  async cancel(checkout: Checkout) {
    if (checkout.square?.mode === "direct") {
      await this.domain.db.atomic(async () => {
        const current = (await this.domain.db.get<Checkout>(
          "checkouts",
          checkout.id,
        ))!;
        if (current.status === "pending")
          await this.domain.db.put("checkouts", {
            ...current,
            square: { ...current.square!, cancelRequested: true },
          });
      });
      const current = await this.syncDirect(checkout);
      assert(
        current.status === "cancelled",
        current.status === "fulfilled"
          ? "Payment has already completed."
          : "Payment cancellation is still processing. Check its status.",
        409,
      );
      return;
    }
    let c = await this.sync(checkout);
    assert(c.status !== "fulfilled", "Payment has already completed.", 409);
    if (c.status === "cancelled") return;
    const config = await this.config(c.square!.integrationId);
    await this.call(
      config,
      `/online-checkout/payment-links/${encodeURIComponent(c.square!.linkId!)}`,
      "DELETE",
    );
    c = await this.sync(c);
    assert(
      c.status === "cancelled",
      "Square has not confirmed cancellation. Check payment status before retrying.",
      409,
    );
  }

  private sameIntegration(a: Integration, b: Integration) {
    return (
      a.id === b.id &&
      a.environment === b.environment &&
      a.locationId === b.locationId &&
      a.applicationId === b.applicationId
    );
  }
  async cards(user: User): Promise<SavedCard[]> {
    const rows = (await this.domain.db.list<VaultCard>("savedCards")).filter(
      (card) => card.userId === user.id,
    );
    return Promise.all(
      rows.map(async (card) => {
        const current = await this.domain.db.get<Integration>(
          "paymentIntegrations",
          card.storeId!,
        );
        return {
          id: card.id,
          name: card.name,
          provider: "square" as const,
          storeId: card.storeId,
          brand: card.brand,
          last4: card.last4,
          exp_month: card.exp_month,
          exp_year: card.exp_year,
          usable: !!current && this.sameIntegration(current, card.integration),
        };
      }),
    );
  }
  async deleteCard(user: User, cardId: string) {
    const card = await this.domain.db.get<VaultCard>("savedCards", cardId);
    assert(card?.userId === user.id, "Card not found.", 404);
    assert(
      !(await this.domain.db.list<Checkout>("checkouts")).some(
        (c) => c.status === "pending" && c.square?.savedCardId === cardId,
      ),
      "Finish or cancel the checkout using this card first.",
      409,
    );
    const current = await this.domain.db.get<Integration>(
      "paymentIntegrations",
      card.storeId!,
    );
    const config =
      current && this.sameIntegration(current, card.integration)
        ? current
        : card.integration;
    await this.call(
      config,
      `/cards/${encodeURIComponent(card.providerId)}/disable`,
      "POST",
      {},
    );
    await this.domain.db.delete("savedCards", card.id);
  }
  async openForm(
    user: User,
    storeId: string,
    returnUrl: string,
    checkout?: Checkout,
    method: SquareForm["method"] = "card",
    cardId?: string,
  ) {
    await this.domain.requireCardPayments(user);
    assert(!user.guest || !!checkout, "Create an account to save cards.", 403);
    const token = randomBytes(32).toString("hex");
    await this.domain.db.atomic(async () => {
      const config = await this.config(storeId);
      assert(
        config.applicationId,
        "The cafe must add its Square application ID before cards or wallets can be used.",
        503,
      );
      const store = await this.domain.db.get<Store>("stores", storeId);
      assert(
        store && store.currency === config.currency,
        "Square currency does not match the cafe.",
        409,
      );
      if (checkout) {
        const current = await this.domain.db.get<Checkout>(
          "checkouts",
          checkout.id,
        );
        assert(
          current?.status === "pending" &&
            current.userId === user.id &&
            store.onlinePaymentsEnabled === true,
          "Online payments are inactive or this checkout has expired.",
          409,
        );
        if (method === "card" && !user.guest) {
          const saved = await this.domain.db.get<VaultCard>(
            "savedCards",
            cardId ?? "",
          );
          assert(
            saved?.userId === user.id &&
              saved.storeId === storeId &&
              this.sameIntegration(config, saved.integration) &&
              Date.UTC(saved.exp_year, saved.exp_month, 1) > Date.now(),
            "Save a valid card for this cafe before choosing Card payment.",
            409,
          );
        }
        if (current.square)
          assert(
            current.square.mode === "direct" &&
              current.square.method === method &&
              current.square.savedCardId === cardId,
            "Cancel the current payment before changing methods.",
            409,
          );
        await this.domain.db.put<Checkout>("checkouts", {
          ...current,
          square: {
            ...current.square,
            integrationId: storeId,
            returnUrl,
            mode: "direct",
            method,
            ...(cardId ? { savedCardId: cardId } : {}),
          },
        });
      }
      await this.domain.db.put<SquareForm>("paymentForms", {
        id: createHash("sha256").update(token).digest("hex"),
        userId: user.id,
        storeId,
        purpose: checkout ? "charge" : "save",
        method,
        ...(checkout ? { checkoutId: checkout.id } : {}),
        ...(cardId ? { cardId } : {}),
        expires: Date.now() + 15 * 60000,
        returnUrl,
        integration: config,
      });
    });
    return `${returnUrl}/api/payments/form/${token}`;
  }
  async form(token: string) {
    assert(/^[a-f0-9]{64}$/.test(token), "Payment form not found.", 404);
    const form = await this.domain.db.get<SquareForm>(
      "paymentForms",
      createHash("sha256").update(token).digest("hex"),
    );
    assert(
      form && form.expires > Date.now() && !form.complete,
      "This payment form has expired. Return to the app and try again.",
      404,
    );
    const user = await this.domain.account(form.userId);
    assert(user && !user.disabled, "Account unavailable.", 403);
    await this.domain.requireCardPayments(user);
    assert(
      this.sameIntegration(await this.config(form.storeId), form.integration),
      "The Square configuration changed. Return to the app and open a new payment form.",
      409,
    );
    const c = form.checkoutId
      ? await this.domain.db.get<Checkout>("checkouts", form.checkoutId)
      : undefined;
    const card = form.cardId
      ? await this.domain.db.get<VaultCard>("savedCards", form.cardId)
      : undefined;
    if (form.purpose === "charge")
      assert(
        c?.status === "pending" && c.userId === user.id,
        "Checkout is no longer pending.",
        409,
      );
    return {
      form,
      user,
      config: {
        purpose: form.purpose,
        method: form.method,
        environment: form.integration.environment,
        applicationId: form.integration.applicationId,
        locationId: form.integration.locationId,
        country:
          form.integration.country ??
          (
            { AUD: "AU", USD: "US", NZD: "NZ", GBP: "GB", EUR: "IE" } as Record<
              string,
              string
            >
          )[form.integration.currency],
        currency: form.integration.currency,
        amount: ((c?.amount ?? 0) / 100).toFixed(2),
        name: user.name,
        email: user.email,
        cardId: card?.providerId,
        guest: !!user.guest,
        checkoutId: c?.id,
        returnUrl: c
          ? `${form.returnUrl}/?checkout=${encodeURIComponent(c.id)}`
          : form.returnUrl,
      },
    };
  }
  async submitForm(token: string, body: any) {
    const { form, user } = await this.form(token);
    if (body.cancel === true && form.purpose === "charge") {
      const checkout = (await this.domain.db.get<Checkout>(
        "checkouts",
        form.checkoutId!,
      ))!;
      await this.cancel(checkout);
      return { status: "cancelled" };
    }
    assert(
      typeof body.sourceId === "string" &&
        // Square's SDK tokens are opaque; saved-card tokenization must not
        // depend on the prefixes used by older single-use card/wallet tokens.
        /^[\x21-\x7e]{1,4000}$/.test(body.sourceId) &&
        /[A-Za-z]/.test(body.sourceId),
      "Use the secure Square form to verify your payment details.",
    );
    assert(
      body.verificationToken === undefined ||
        (typeof body.verificationToken === "string" &&
          /^[^\s]{1,4000}$/.test(body.verificationToken)),
      "Invalid payment verification. Retry the secure payment form.",
    );
    if (form.purpose === "save") {
      assert(body.consent === true, "Confirm you want to save this card.");
      assert(
        typeof body.name === "string" &&
          body.name.trim().length > 0 &&
          body.name.trim().length <= 120,
        "Enter the name on the card.",
      );
      const frozen = await this.domain.db.atomic(async () => {
        const latest = (await this.domain.db.get<SquareForm>(
          "paymentForms",
          form.id,
        ))!;
        if (latest.source) return latest;
        return this.domain.db.put<SquareForm>("paymentForms", {
          ...latest,
          source: this.encrypt(form.storeId, body.sourceId),
          name: body.name.trim(),
        });
      });
      const { customer } = await this.call(
        form.integration,
        "/customers",
        "POST",
        {
          idempotency_key: createHash("sha256")
            .update(
              `${form.storeId}:${form.integration.environment}:${form.integration.locationId}:${user.id}:${user.email}`,
            )
            .digest("hex")
            .slice(0, 40),
          reference_id: user.id,
          email_address: user.email,
        },
      );
      assert(
        typeof customer?.id === "string",
        "Square did not return a customer record.",
        502,
      );
      const source = this.token({
        ...form.integration,
        encryptedToken: frozen.source!,
      });
      const { card } = await this.call(form.integration, "/cards", "POST", {
        idempotency_key: `card-${form.id.slice(0, 32)}`,
        source_id: source,
        card: { customer_id: customer.id, cardholder_name: frozen.name },
      });
      assert(
        card?.id &&
          /^\d{4}$/.test(card.last_4) &&
          typeof card.fingerprint === "string" &&
          Number.isInteger(card.exp_month) &&
          Number.isInteger(card.exp_year),
        "Square did not return valid saved-card details.",
        502,
      );
      await this.domain.db.atomic(async () => {
        const latest = (await this.domain.db.get<SquareForm>(
          "paymentForms",
          form.id,
        ))!;
        if (latest.complete) return;
        await this.domain.db.put<VaultCard>("savedCards", {
          id: `square-${form.id.slice(0, 32)}`,
          userId: user.id,
          storeId: form.storeId,
          provider: "square",
          providerId: card.id,
          customerId: customer.id,
          fingerprint: card.fingerprint,
          integration: form.integration,
          name: frozen.name,
          brand: card.card_brand,
          last4: card.last_4,
          exp_month: card.exp_month,
          exp_year: card.exp_year,
        });
        await this.domain.db.put("paymentForms", {
          ...latest,
          source: undefined,
          complete: true,
        });
      });
      return { saved: true };
    }
    const c = (await this.domain.db.get<Checkout>(
      "checkouts",
      form.checkoutId!,
    ))!;
    await this.domain.db.atomic(async () => {
      const current = (await this.domain.db.get<Checkout>("checkouts", c.id))!;
      assert(
        current.status === "pending" && !current.square?.cancelRequested,
        "Checkout is no longer payable.",
        409,
      );
      if (await this.domain.db.get("paymentAttempts", c.id)) return;
      const store = await this.domain.db.get<Store>("stores", form.storeId);
      assert(
        store?.onlinePaymentsEnabled === true,
        "Online payments are inactive for this cafe.",
        403,
      );
      const card = form.cardId
        ? await this.domain.db.get<VaultCard>("savedCards", form.cardId)
        : undefined;
      if (form.method === "card" && !user.guest)
        assert(
          card?.userId === user.id,
          "Save a card before choosing Card payment.",
          409,
        );
      await this.domain.db.put("paymentAttempts", {
        id: c.id,
        storeId: form.storeId,
        userId: user.id,
        source: this.encrypt(form.storeId, body.sourceId),
        ...(body.verificationToken
          ? { verification: this.encrypt(form.storeId, body.verificationToken) }
          : {}),
        integration: form.integration,
        ...(card
          ? { customerId: card.customerId, fingerprint: card.fingerprint }
          : {}),
      });
    });
    const current = await this.syncDirect(c);
    return { status: current.status, result: current.result };
  }
  private async syncDirect(checkout: Checkout) {
    let c = (await this.domain.db.get<Checkout>("checkouts", checkout.id))!;
    if (c.status !== "pending") return c;
    const attempt = await this.domain.db.get<{
      id: string;
      source: string;
      integration: Integration;
      customerId?: string;
      fingerprint?: string;
      verification?: string;
    }>("paymentAttempts", c.id);
    if (!attempt) {
      if (c.square?.cancelRequested || c.createdAt < Date.now() - 15 * 60000)
        await this.domain.db.atomic(() => this.domain.cancelCheckout(c.id));
      return (await this.domain.db.get<Checkout>("checkouts", c.id))!;
    }
    const config = attempt.integration;
    let payment: any;
    if (c.square!.paymentId)
      ({ payment } = await this.call(
        config,
        `/payments/${encodeURIComponent(c.square!.paymentId)}`,
      ));
    else {
      try {
        const orderId = await new SquareOrders(
          this.domain,
          this,
        ).ensureCheckout(c);
        ({ payment } = await this.call(config, "/payments", "POST", {
          idempotency_key: c.id,
          source_id: this.token({ ...config, encryptedToken: attempt.source }),
          ...(attempt.verification
            ? {
                verification_token: this.token({
                  ...config,
                  encryptedToken: attempt.verification,
                }),
              }
            : {}),
          amount_money: {
            amount: c.amount,
            currency: c.currency.toUpperCase(),
          },
          location_id: config.locationId,
          reference_id: c.id,
          ...(orderId ? { order_id: orderId } : {}),
          autocomplete: false,
          ...(attempt.customerId ? { customer_id: attempt.customerId } : {}),
        }));
      } catch (error) {
        if (
          error instanceof SquareApiError &&
          error.providerStatus >= 400 &&
          error.providerStatus < 500 &&
          ![408, 409, 429].includes(error.providerStatus)
        ) {
          await this.domain.monitoring.payment({
            id: `square:${c.storeId}:attempt-${c.id}`,
            provider: "square",
            providerId: `attempt-${c.id}`,
            checkoutId: c.id,
            storeId: c.storeId,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            kind: "payment",
            state: "failed",
            amount: c.amount,
            currency: c.currency,
            method: c.square?.method,
            attribution: "app",
            issues: [],
          });
          await this.domain.db.atomic(() => this.domain.cancelCheckout(c.id));
          await this.domain.db.delete("paymentAttempts", c.id);
        }
        throw error;
      }
      assert(
        payment?.id,
        "Square did not return payment status. Check again shortly.",
        502,
      );
      await this.domain.db.atomic(async () => {
        const latest = (await this.domain.db.get<Checkout>("checkouts", c.id))!;
        if (latest.status === "pending")
          await this.domain.db.put("checkouts", {
            ...latest,
            square: { ...latest.square!, paymentId: payment.id },
          });
      });
    }
    c = (await this.domain.db.get<Checkout>("checkouts", c.id))!;
    if (c.status !== "pending") return c;
    const orderSync = await this.domain.db.get<
      import("./square-order-outbox").SquareOrderJob
    >("squareOrders", c.id);
    const valid =
      (!orderSync?.squareId || payment.order_id === orderSync.squareId) &&
      payment.reference_id === c.id &&
      payment.location_id === config.locationId &&
      payment.amount_money?.amount === c.amount &&
      payment.amount_money?.currency === c.currency.toUpperCase() &&
      (!attempt.fingerprint ||
        (payment.card_details?.card?.fingerprint === attempt.fingerprint &&
          payment.customer_id === attempt.customerId));
    if (payment.status === "APPROVED") {
      ({ payment } = await this.call(
        config,
        `/payments/${encodeURIComponent(payment.id)}/${c.square!.cancelRequested || !valid ? "cancel" : "complete"}`,
        "POST",
        {},
      ));
    }
    if (payment.status === "COMPLETED") {
      assert(
        valid &&
          payment.amount_money?.amount === c.amount &&
          payment.amount_money?.currency === c.currency.toUpperCase(),
        "Square payment does not match this checkout. Contact the cafe.",
        409,
      );
      await this.domain.fulfill(c.id, `Square · ${c.square!.method}`);
    } else if (["CANCELED", "FAILED"].includes(payment.status))
      await this.domain.db.atomic(() => this.domain.cancelCheckout(c.id));
    if (["COMPLETED", "CANCELED", "FAILED"].includes(payment.status))
      await this.domain.db.delete("paymentAttempts", c.id);
    assert(
      valid,
      "The verified card does not match the saved card or checkout. No payment was captured.",
      409,
    );
    return (await this.domain.db.get<Checkout>("checkouts", c.id))!;
  }
}
