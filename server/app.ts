import express from "express";
import { imageContentType, readMenuImage } from "./menu-assets";
import { BRAND_IDENTITY } from "../src/brand-logo";
import { normalizeTier } from "../src/tiers";
import { actorContext, actorFor } from "./monitoring";
import { AwsMonitoring } from "./aws-monitoring";
import { ALERT_EMAIL } from "../src/monitoring";
import { PaymentMonitoring } from "./payment-monitoring";
import helmet from "helmet";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import {
  Domain,
  AppError,
  assert,
  email,
  text,
  integer,
  id,
  type Checkout,
} from "./domain";
import { checkout, stripe, customer, getCards } from "./integrations";
import { isLocalTestingRequest } from "./local-testing";
import { emailConfiguration } from "./email";
import { normalizeBasePath } from "../src/paths";
import {
  isAdminAccount,
  canChangeProtectedAccountType,
} from "../src/allowed-accounts";
import { SquarePayments } from "./square";
import { SquareOrders } from "./square-orders";
import { squarePage, squareClientScript } from "./square-page";
import { saveTestingCard, testingCards } from "./testing-cards";
import type { User, Store, Voucher, SavedCard } from "../src/types";
import { requestErrorCategory } from "../src/error-logs";
import {
  requestContext,
  requestIdFor,
  requestRoute,
  safeErrorDetails,
} from "./request-context";
export function createApp(
  d: Domain,
  {
    origin = "http://localhost:8080",
    production = false,
    alternateOrigin = process.env.ALTERNATE_APP_ORIGIN ?? "",
    adminOrigin = process.env.ADMIN_ORIGIN ??
      (production ? "" : "http://localhost:8081"),
    basePath = process.env.APP_BASE_PATH ?? "",
    squarePayments,
    orderSync,
    awsMonitoring = new AwsMonitoring(),
  }: {
    origin?: string;
    production?: boolean;
    adminOrigin?: string;
    alternateOrigin?: string;
    basePath?: string;
    squarePayments?: SquarePayments;
    orderSync?: SquareOrders;
    awsMonitoring?: AwsMonitoring;
  } = {},
) {
  const square = squarePayments ?? new SquarePayments(d);
  const squareOrders = orderSync ?? new SquareOrders(d, square);
  const paymentsMonitor = new PaymentMonitoring(d, square, stripe);
  const prefix = normalizeBasePath(basePath);
  const paymentAppUrl = (req: express.Request, res: express.Response) =>
    adminOrigin &&
    res.locals.user?.role === "admin" &&
    req.headers.origin === adminOrigin
      ? adminOrigin
      : origin + prefix;
  const app = express();
  const sessionCookieName = (req: express.Request) => {
    const path = req.originalUrl.split("?")[0];
    return !production &&
      (req.headers["x-cafe-surface"] === "admin" ||
        path === prefix + "/api/admin" ||
        path.startsWith(prefix + "/api/admin/"))
      ? "cafe_admin_session"
      : "cafe_session";
  };
  const testingAvailable = (req: express.Request) =>
    d.demo &&
    !production &&
    process.env.NODE_ENV !== "production" &&
    isLocalTestingRequest(req);
  app.disable("x-powered-by");
  if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
  app.use((req, res, next) => {
    const requestId = requestContext.getStore()?.requestId ?? requestIdFor();
    const started = performance.now();
    res.locals.requestId = requestId;
    res.locals.requestPhase = "middleware";
    res.setHeader("X-Request-ID", requestId);
    res.on("finish", () => {
      if (process.env.MONITORING_TELEMETRY === "1" || res.statusCode >= 500)
        process.stdout.write(
          JSON.stringify({
            kind: res.statusCode >= 500 ? "api_error" : "api_response",
            requestId,
            method: req.method,
            status: res.statusCode,
            durationMs: Math.round(performance.now() - started),
            route: requestRoute(req.path, req.route?.path),
            at: Date.now(),
          }) + "\n",
        );
    });
    requestContext.run({ requestId }, next);
  });
  app.use(
    helmet({
      contentSecurityPolicy: production
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", "data:", "blob:"],
              connectSrc: ["'self'"],
              fontSrc: ["'self'", "data:"],
              frameSrc: ["'self'"],
              frameAncestors: ["'none'"],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.post(
    ["/hooks", "/api/square/webhook"],
    express.raw({ type: "application/json", limit: "256kb" }),
    async (req, res) => {
      assert(Buffer.isBuffer(req.body), "Expected a Square JSON event.");
      await squareOrders.acceptWebhook(
        req.body,
        String(req.headers["x-square-hmacsha256-signature"] ?? ""),
      );
      res.status(202).json({ received: true });
    },
  );
  app.post(
    "/api/stripe/webhook",
    express.raw({ type: "application/json" }),
    async (req, res, next) => {
      try {
        assert(
          stripe && process.env.STRIPE_WEBHOOK_SECRET,
          "Webhook not configured.",
          503,
        );
        const event = stripe.webhooks.constructEvent(
          req.body,
          req.headers["stripe-signature"] as string,
          process.env.STRIPE_WEBHOOK_SECRET,
        );
        await d.db.atomic(async () => {
          if (await d.db.get("events", event.id)) return;
          const session = event.data.object as any;
          const c = await d.db.get<Checkout>(
            "checkouts",
            session.metadata?.checkoutId ?? "",
          );
          if (c && c.stripeId === session.id) {
            if (
              (event.type === "checkout.session.completed" ||
                event.type === "checkout.session.async_payment_succeeded") &&
              session.payment_status === "paid"
            ) {
              assert(
                session.amount_total === c.amount &&
                  session.currency === c.currency,
                "Payment amount mismatch.",
                409,
              );
              await d.fulfill(c.id);
            }
            if (event.type === "checkout.session.async_payment_failed")
              await d.monitoring.payment({
                id: `stripe:session:${c.id}`,
                provider: "stripe",
                providerId: session.id,
                checkoutId: c.id,
                storeId: c.storeId,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                kind: "payment",
                state: "failed",
                amount: c.amount,
                currency: c.currency,
                attribution: "app",
                issues: [],
              });
            if (
              event.type === "checkout.session.expired" ||
              event.type === "checkout.session.async_payment_failed"
            )
              await d.cancelCheckout(c.id);
          }
          await d.db.put("events", { id: event.id, createdAt: Date.now() });
        });
        res.json({ received: true });
      } catch (e) {
        next(e);
      }
    },
  );
  // Parse before asynchronous middleware: Lambda's synthetic request already has
  // a Buffer body and can otherwise appear complete before body-parser runs.
  // The Stripe route above must retain its raw body for signature verification.
  app.get("/api/menu-assets/:hash", async (req, res) => {
    const hash = String(req.params.hash);
    assert(/^[a-f0-9]{64}$/.test(hash), "Image not found.", 404);
    const bytes = await readMenuImage(d.db, hash);
    assert(bytes, "Image not found.", 404);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("ETag", `"${hash}"`);
    if (req.headers["if-none-match"] === `"${hash}"`)
      return res.status(304).end();
    res.type(imageContentType(bytes)).send(bytes);
  });
  app.use("/api/profile/banner/prepare", express.json({ limit: "6mb" }));
  app.use("/api/menu/image/prepare", express.json({ limit: "12mb" }));
  app.use("/api/menu", express.json({ limit: "2mb" }));
  app.use(express.json({ limit: "1mb" }));
  // Establish the async read scope after body parsing, so POST continuations
  // receive the same request cache as GET handlers.
  app.use((_req, _res, next) =>
    d.db.readScope ? d.db.readScope(next) : next(),
  );
  app.use(
    "/api",
    rateLimit({
      windowMs: 60000,
      limit: 300,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  app.use("/api", async (req, res, next) => {
    const incoming = req.headers.origin;
    if (
      incoming &&
      incoming !== origin &&
      incoming !== adminOrigin &&
      incoming !== alternateOrigin &&
      (production || incoming !== "http://127.0.0.1:8081") &&
      (production || incoming !== "http://127.0.0.1:8080")
    )
      return res.status(403).json({ error: "Origin not allowed." });
    if (incoming) {
      res.setHeader("Access-Control-Allow-Origin", incoming);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader(
        "Access-Control-Expose-Headers",
        "X-Request-ID, Retry-After",
      );
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, X-Cafe-Client, X-Cafe-Surface, Idempotency-Key",
      );
      res.setHeader(
        "Access-Control-Allow-Methods",
        "GET, POST, DELETE, OPTIONS",
      );
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    if (
      !["GET", "HEAD"].includes(req.method) &&
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return res.status(403).json({ error: "Origin not allowed." });
    res.setHeader("Cache-Control", "no-store");
    const bearer = req.headers.authorization?.replace(/^Bearer /, "");
    const cookieName = sessionCookieName(req);
    const readCookie = (name: string) =>
      req.headers.cookie
        ?.split(";")
        .map((s) => s.trim())
        .find((s) => s.startsWith(name + "="))
        ?.slice(name.length + 1);
    const cookie =
      readCookie(cookieName) ??
      (cookieName === "cafe_admin_session"
        ? readCookie("cafe_session")
        : undefined);
    const sessionToken = bearer ?? cookie;
    res.locals.sessionToken = sessionToken;
    res.locals.requestPhase = "authentication";
    const principal =
      sessionToken?.startsWith("testing_") && !testingAvailable(req)
        ? null
        : await d.authenticate(sessionToken);
    res.locals.user = principal?.guest ? null : principal;
    res.locals.guest = principal?.guest ? principal : null;
    res.locals.requestPhase = "handler";
    actorContext.run(actorFor(res.locals.user ?? res.locals.guest), next);
  });
  const auth = (req: any, res: any, next: any) => {
    if (!res.locals.user)
      return res.status(401).json({ error: "Please sign in to continue." });
    next();
  };
  const checkoutAuth = (req: any, res: any, next: any) => {
    res.locals.user ??= res.locals.guest;
    if (!res.locals.user)
      return res
        .status(401)
        .json({ error: "Enter your email to continue as a guest." });
    next();
  };
  const loginLimit = rateLimit({
    windowMs: 15 * 60000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  const passwordRecoveryLimit = rateLimit({
    windowMs: 15 * 60000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: "Too many password reset requests. Please try again later.",
    },
  });
  app.post(
    "/api/auth/forgot-password",
    passwordRecoveryLimit,
    async (req, res) => {
      const result = await d.requestPasswordRecovery(
        req.body?.email,
        origin + prefix,
        "main",
      );
      res.json({
        ok: true,
        message: result.message,
        ...(testingAvailable(req) && result.developmentEmail
          ? { developmentEmail: result.developmentEmail }
          : {}),
      });
    },
  );
  const respondSession = (
    req: express.Request,
    res: express.Response,
    result: Awaited<ReturnType<Domain["verify"]>>,
  ) => {
    res.cookie(sessionCookieName(req), result.token, {
      httpOnly: true,
      secure: production,
      sameSite: "strict",
      maxAge: 30 * 86400000,
      path: "/",
    });
    res.json({
      ...result,
      token:
        req.headers["x-cafe-client"] === "native" ? result.token : undefined,
    });
  };
  app.post("/api/auth/testing", loginLimit, async (req, res) => {
    assert(testingAvailable(req), "Testing mode is unavailable.", 404);
    const result =
      req.body.role === undefined && req.body.email !== undefined
        ? await d.localTestingSignIn(req.body.email)
        : await d.testingLogin(req.body.role);
    respondSession(req, res, result);
  });
  app.post("/api/auth/request", loginLimit, async (req, res) => {
    respondSession(
      req,
      res,
      await d.signInWithEmail(req.body.email, req.body.password, "main"),
    );
  });
  app.post("/api/admin/auth/request", loginLimit, async (req, res) => {
    respondSession(
      req,
      res,
      await d.signInWithEmail(req.body.email, req.body.password, "admin"),
    );
  });
  app.post(
    "/api/admin/auth/forgot-password",
    passwordRecoveryLimit,
    async (req, res) => {
      assert(adminOrigin, "Admin portal is not configured.", 503);
      const result = await d.requestPasswordRecovery(
        req.body?.email,
        adminOrigin,
        "admin",
      );
      res.json({
        ok: true,
        message: result.message,
        ...(testingAvailable(req) && result.developmentEmail
          ? { developmentEmail: result.developmentEmail }
          : {}),
      });
    },
  );
  app.post("/api/business/register", loginLimit, async (req, res) => {
    const result = await d.registerBusiness(req.body, origin + prefix);
    res.json({
      ok: true,
      email: result.email,
      ...(testingAvailable(req)
        ? {
            developmentEmail: {
              verificationUrl: result.verificationUrl,
              temporaryPassword: result.temporaryPassword,
            },
          }
        : {}),
    });
  });
  app.post("/api/business/verify", loginLimit, async (req, res) => {
    res.json(await d.verifyBusinessEmail(req.body?.token));
  });
  app.post("/api/account/password", auth, loginLimit, async (req, res) => {
    respondSession(req, res, await d.changePassword(res.locals.user, req.body));
  });
  app.post(
    "/api/admin/accounts/reset-password",
    auth,
    loginLimit,
    async (req, res) => {
      d.require(res.locals.user, ["admin"]);
      const target = await d.db.get<User>("users", text(req.body?.id));
      const targetIsAdmin =
        target &&
        isAdminAccount(target) &&
        (!target.role || target.role === "admin");
      res.json(
        await d.adminResetPassword(
          res.locals.user,
          text(req.body?.id),
          targetIsAdmin && adminOrigin ? adminOrigin : origin + prefix,
        ),
      );
    },
  );
  app.post("/api/guest/start", loginLimit, async (req, res) => {
    assert(!res.locals.user, "You are already signed in.", 409);
    if (res.locals.guest?.email === email(req.body.email))
      return res.json({ guest: true });
    const result = await d.startGuest(req.body.email);
    respondSession(req, res, result);
  });
  app.post("/api/guest/register", loginLimit, async (req, res) => {
    assert(res.locals.guest, "Complete a guest order first.", 401);
    respondSession(
      req,
      res,
      await d.registerGuest(
        res.locals.guest,
        req.body.password,
        origin + prefix,
      ),
    );
  });
  app.get(
    "/api/cafes/locations",
    rateLimit({ windowMs: 60000, limit: 10 }),
    async (_req, res) => {
      const { cafeLocations } = await import("./cafe-locations");
      res.json(await cafeLocations(d.db));
    },
  );
  app.post("/api/auth/verify", loginLimit, async (req, res) => {
    throw new AppError("Sign in with your email address and password.", 410);
  });
  app.post("/api/auth/logout", auth, async (req, res) => {
    await d.logout(res.locals.user);
    res.clearCookie(sessionCookieName(req), { path: "/" });
    res.json({ ok: true });
  });
  app.post("/api/auth/role", auth, async (req, res) => {
    res.json(
      await d.db.atomic(
        async () => await d.setRole(res.locals.user, req.body.role),
      ),
    );
  });
  app.get(["/api/bootstrap", "/api/admin/bootstrap"], async (req, res) => {
    if (req.path === "/api/admin/bootstrap") {
      if (!res.locals.user)
        return res.json({
          user: null,
          stores: [],
          menu: [],
          orders: [],
          vouchers: [],
          templates: [],
          cards: [],
          paymentsEnabled: false,
          demo: testingAvailable(req),
        });
      assert(
        res.locals.user.role === "admin" && isAdminAccount(res.locals.user),
        "Administrator access is required.",
        403,
      );
    }
    if (req.path === "/api/bootstrap" && res.locals.user?.role === "admin") {
      res.locals.user = null;
      res.clearCookie(sessionCookieName(req), { path: "/" });
    }
    const result = await d.bootstrap(
      res.locals.user,
      req.query.menus === "deferred",
    );
    let cards: SavedCard[] = [];
    let paymentWarning: string | undefined;
    try {
      cards = res.locals.user
        ? [
            ...(await getCards(res.locals.user)).map((card) => ({
              ...card,
              provider: "stripe" as const,
            })),
            ...(await square.cards(res.locals.user)),
            ...(testingAvailable(req)
              ? await testingCards(d, res.locals.user)
              : []),
          ]
        : [];
    } catch {
      paymentWarning =
        "Saved cards are temporarily unavailable. Please try again.";
    }
    res.json({
      ...result,
      guest: !!res.locals.guest,
      guestEmail: res.locals.guest?.email,
      paymentsEnabled: !!stripe,
      stores: await Promise.all(
        result.stores.map(async (store) => {
          const connection =
            store.paymentProvider === "square"
              ? await square.status(store.id)
              : null;
          return {
            ...store,
            ...(connection
              ? { paymentEnvironment: connection.environment }
              : {}),
            onlinePaymentsAvailable:
              store.onlinePaymentsEnabled === true &&
              (connection ? connection.configured : !!stripe),
          };
        }),
      ),
      cards,
      paymentWarning,
      testingModeAvailable: testingAvailable(req),
    });
  });
  app.get("/api/cafes/:id/menu", async (req, res) => {
    const store = await d.db.get<Store>("stores", String(req.params.id));
    assert(
      store &&
        (!store.registrationPending ||
          res.locals.user?.role === "admin" ||
          res.locals.user?.id === store.ownerId),
      "Cafe not found.",
      404,
    );
    const showImages =
      (await d.storePlan(store)).menuImages ||
      res.locals.user?.role === "admin" ||
      (res.locals.user?.role === "owner" &&
        res.locals.user.storeId === store.id);
    const rows = await d.db.list<import("../src/types").MenuItem>("menu");
    res.json({
      menu: rows
        .filter((item) => item.storeId === store.id)
        .map((item) => (showImages ? item : { ...item, image: undefined })),
      ...(res.locals.user?.role === "customer"
        ? { coffeeReward: await d.coffeeProgress(res.locals.user.id, store) }
        : {}),
    });
  });
  app.post("/api/menu/template", auth, async (req, res) => {
    await d.db.atomic(
      async () => await d.addTemplate(res.locals.user, text(req.body.name)),
    );
    res.json({ ok: true });
  });
  app.post("/api/menu", auth, async (req, res) => {
    res.json(
      await d.db.atomic(
        async () => await d.saveMenu(res.locals.user, req.body),
      ),
    );
  });
  app.post(
    "/api/menu/image/prepare",
    auth,
    rateLimit({
      windowMs: 60000,
      limit: 10,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    async (req, res) => {
      const store = await d.ownedStore(res.locals.user);
      assert(
        (await d.storePlan(store)).menuImages,
        "Menu images are not included in this cafe's tier.",
        403,
      );
      const { prepareMenuImage } = await import("./menu-image");
      res.json(await prepareMenuImage(req.body.image));
    },
  );
  app.post("/api/menu/group-template/rename", auth, async (req, res) => {
    await d.renameMenuGroupTemplate(res.locals.user, req.body);
    res.json({ ok: true });
  });
  app.post("/api/menu/group-template/delete", auth, async (req, res) => {
    await d.deleteMenuGroupTemplate(res.locals.user, req.body);
    res.json({ ok: true });
  });
  app.post("/api/menu/delete", auth, async (req, res) => {
    await d.db.atomic(
      async () => await d.deleteMenu(res.locals.user, req.body),
    );
    res.json({ ok: true });
  });
  app.post(
    "/api/profile/banner/prepare",
    auth,
    rateLimit({
      windowMs: 60000,
      limit: 10,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    async (req, res) => {
      d.require(res.locals.user, ["owner"]);
      await d.ownedStore(res.locals.user);
      const { prepareCafeBanner } = await import("./cafe-banner");
      res.json(await prepareCafeBanner(req.body.image));
    },
  );
  app.post("/api/profile", auth, async (req, res) =>
    res.json(
      await d.db.atomic(
        async () => await d.saveProfile(res.locals.user, req.body),
      ),
    ),
  );
  app.post("/api/profile/email/request", auth, loginLimit, async (req, res) => {
    assert(
      d.demo || emailConfiguration(),
      "Email delivery is not configured.",
      503,
    );
    res.json(await d.changeEmailRequest(res.locals.user, req.body.email));
  });
  app.post("/api/profile/email/verify", auth, loginLimit, async (req, res) =>
    res.json(await d.changeEmailVerify(res.locals.user, req.body.code)),
  );
  app.post("/api/settings", auth, async (req, res) => {
    const u = res.locals.user as User;
    assert(
      typeof req.body.orderNotifications === "boolean" &&
        typeof req.body.announcements === "boolean",
      "Invalid settings.",
    );
    res.json(
      await d.db.put("users", {
        ...(await d.db.get<User>("users", u.id))!,
        orderNotifications: req.body.orderNotifications,
        announcements: req.body.announcements,
      }),
    );
  });
  app.post("/api/devices", auth, async (req, res) => {
    const token = text(req.body.token, 300);
    assert(
      /^(ExponentPushToken|ExpoPushToken)\[[a-zA-Z0-9_-]+\]$/.test(token),
      "Invalid push token.",
    );
    const previous = (await d.db.list<any>("devices")).find(
      (x) => x.token === token,
    );
    await d.db.put("devices", {
      id: previous?.id ?? id(),
      userId: res.locals.user.id,
      token,
    });
    res.json({ ok: true });
  });
  app.post("/api/orders/complete", auth, async (req, res) => {
    await d.db.atomic(
      async () => await d.completeOrder(res.locals.user, text(req.body.id)),
    );
    res.json({ ok: true });
  });
  app.post("/api/orders/cancel", auth, async (req, res) => {
    await d.cancelOrder(res.locals.user, text(req.body.id));
    res.json({ ok: true });
  });
  app.post("/api/orders/ready/read", auth, async (req, res) => {
    await d.readOrderReadyNotification(res.locals.user, text(req.body.id));
    res.json({ ok: true });
  });
  const voucherCodeLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    keyGenerator: (req, res) =>
      res.locals.user?.id ?? ipKeyGenerator(req.ip ?? "unknown"),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many voucher attempts. Please try again later." },
  });
  app.post("/api/vouchers/verify", voucherCodeLimit, async (req, res) => {
    res.json(
      res.locals.user
        ? await d.verifyVoucher(
            res.locals.user,
            req.body.code,
            text(req.body.storeId),
          )
        : await d.guestVoucher(req.body.code, text(req.body.storeId)),
    );
  });
  app.post("/api/vouchers/delete", auth, async (req, res) => {
    await d.db.atomic(
      async () => await d.deleteVouchers(res.locals.user, req.body.ids),
    );
    res.json({ ok: true });
  });
  app.post("/api/vouchers/assign", auth, async (req, res) => {
    res.json(await d.assignVoucher(res.locals.user, req.body));
  });
  app.post("/api/vouchers/confirm-cash", auth, async (req, res) => {
    assert(
      req.body.cashReceived === true,
      "Confirm that cash payment has been received.",
    );
    const result = await d.confirmVoucherCashPayment(
      res.locals.user,
      text(req.body.id),
    );
    res.json({ result });
  });
  app.post("/api/vouchers/share", auth, async (req, res) => {
    await d.db.atomic(async () => await d.share(res.locals.user, req.body));
    res.json({ ok: true });
  });
  app.get("/api/cafes/:id/promotion", auth, async (req, res) => {
    const store = await d.ownerPromotionStore(res.locals.user, req.params.id);
    const { buildCafePromotion } = await import("./promotion");
    res.json(await buildCafePromotion(store.id, origin + prefix));
  });
  app.post("/api/cafes/:id/promotion/flyer", auth, async (req, res) => {
    await d.ownerPromotionStore(res.locals.user, req.params.id);
    const { buildPromotionFlyer } = await import("./promotion");
    res.json(await buildPromotionFlyer(origin + prefix));
  });
  app.post("/api/reports/orders", auth, async (req, res) => {
    res.json(await d.ownerOrderReport(res.locals.user, req.body));
  });
  app.post("/api/reports/export", auth, async (_req, res) => {
    d.require(res.locals.user, ["owner"]);
    await d.monitoring.activity(
      "report_export",
      "Order report CSV requested.",
      { storeId: res.locals.user.storeId, target: "orders" },
    );
    res.json({ ok: true });
  });
  app.post("/api/reports/time-zone", auth, async (_req, res) => {
    res.json(await d.ownerReportTimeZone(res.locals.user));
  });
  app.post("/api/reports/customer-activity", auth, async (req, res) => {
    res.json(await d.ownerCustomerActivity(res.locals.user, req.body));
  });
  app.post("/api/orders/order-again", auth, async (req, res) => {
    res.json(await d.trackOrderAgain(res.locals.user, req.body));
  });
  app.post("/api/reports/order-trends", auth, async (req, res) => {
    res.json(await d.ownerOrderTrends(res.locals.user, req.body));
  });
  app.post("/api/admin/reports/feedback", auth, async (req, res) => {
    const report = await d.adminFeedbackReport(res.locals.user, req.body);
    await d.monitoring.activity("report_export", "Feedback report exported.", {
      target: "feedback",
    });
    res.json(report);
  });
  app.post("/api/admin/reports/error-logs", auth, async (req, res) => {
    const report = await d.adminErrorLogReport(res.locals.user, req.body);
    await d.monitoring.activity("report_export", "Error log report exported.", {
      target: "error-logs",
    });
    res.json(report);
  });
  app.post("/api/admin/operations/:kind", auth, async (req, res) => {
    assert(
      ["payments", "activity"].includes(String(req.params.kind)),
      "Choose a report.",
    );
    d.require(res.locals.user, ["admin"]);
    if (req.params.kind === "payments") await d.monitoring.reconcile();
    res.json(
      await d.monitoring.report(
        res.locals.user,
        req.params.kind as "payments" | "activity",
        req.body,
      ),
    );
  });
  app.post("/api/admin/operations/payments/trends", auth, async (req, res) => {
    res.json(await d.monitoring.paymentTrends(res.locals.user, req.body));
  });
  app.post("/api/admin/operations/:kind/delete", auth, async (req, res) => {
    assert(
      ["payments", "activity"].includes(String(req.params.kind)),
      "Choose a report.",
    );
    res.json(
      await d.monitoring.deleteLogs(
        res.locals.user,
        req.params.kind as "payments" | "activity",
        req.body,
      ),
    );
  });
  app.post(
    "/api/admin/operations/activity/delete-all",
    auth,
    async (req, res) => {
      res.json(
        await d.monitoring.deleteAllAccountActivity(res.locals.user, req.body),
      );
    },
  );
  app.post("/api/admin/operations/:kind/export", auth, async (req, res) => {
    assert(
      ["payments", "activity"].includes(String(req.params.kind)),
      "Choose a report.",
    );
    res.json(
      await d.monitoring.export(
        res.locals.user,
        req.params.kind as "payments" | "activity",
        req.body,
      ),
    );
  });
  app.get("/api/admin/monitoring/settings", auth, async (_req, res) => {
    d.require(res.locals.user, ["admin"]);
    res.json({ value: await d.monitoring.policy(), recipient: ALERT_EMAIL });
  });
  app.post("/api/admin/monitoring/settings", auth, async (req, res) =>
    res.json(await d.monitoring.savePolicy(res.locals.user, req.body)),
  );
  app.get("/api/admin/aws", auth, async (_req, res) => {
    d.require(res.locals.user, ["admin"]);
    res.json(await awsMonitoring.dashboard(d));
  });
  app.post("/api/admin/aws/budget", auth, async (req, res) =>
    res.json(await awsMonitoring.updateBudget(d, res.locals.user, req.body)),
  );
  app.get("/api/admin/payment-sync", auth, async (_req, res) => {
    d.require(res.locals.user, ["admin"]);
    res.json(await paymentsMonitor.status());
  });
  app.post("/api/admin/payment-sync", auth, async (req, res) =>
    res.json(await paymentsMonitor.start(res.locals.user, req.body)),
  );
  app.get("/api/admin/error-logs", auth, async (req, res) => {
    res.json(await d.adminErrorLogs(res.locals.user, req.query.category));
  });
  app.post("/api/admin/error-logs/delete-all", auth, async (req, res) => {
    res.json(await d.deleteAllErrorLogs(res.locals.user, req.body));
  });
  app.post("/api/feedback", auth, async (req, res) => {
    await d.sendFeedback(res.locals.user, req.body);
    res.json({ ok: true });
  });
  app.post("/api/feedback/delete", auth, async (req, res) => {
    await d.deleteFeedback(res.locals.user, text(req.body.id));
    res.json({ ok: true });
  });
  app.post(
    "/api/checkout",
    checkoutAuth,
    (req, res, next) => {
      if (req.body.voucherCode) return voucherCodeLimit(req, res, next);
      next();
    },
    async (req, res) => {
      const user: User = res.locals.user;
      const payment =
        req.body.type === "vouchers" && req.body.payment === undefined
          ? "card"
          : req.body.payment;
      if (req.body.type === "order")
        assert(
          payment === undefined ||
            ["card", "apple-pay", "google-pay"].includes(payment),
          "Choose one payment method.",
        );
      if (req.body.type === "vouchers")
        assert(
          ["card", "apple-pay", "google-pay", "cash", "voucher"].includes(
            payment,
          ),
          "Choose one payment method.",
        );
      const key = text(req.headers["idempotency-key"], 100);
      let c: Checkout = await d.db.atomic(async () => {
        if (req.body.type === "vouchers") {
          const existing = (await d.db.list<Checkout>("checkouts")).find(
            (c) => c.userId === user.id && c.key === key,
          );
          if (existing) return existing;
          const customerCash = user.role === "customer" && payment === "cash";
          if (customerCash)
            assert(
              req.body.cashAcknowledged === true,
              "Confirm that you will pay cash in store.",
              403,
            );
          const draft = await d.generateDraft(user, {
            ...req.body,
            useVouchers: payment === "voucher",
          });
          return await d.newCheckout(
            user,
            "vouchers",
            draft.store,
            {
              ...draft.payload,
              ...(customerCash ? { cashPending: true } : {}),
            },
            draft.total,
            key,
          );
        }
        return await d.orderDraft(user, req.body, key);
      });
      if (c.status === "fulfilled")
        return res.json({ result: c.result, checkoutId: c.id });
      assert(c.status === "pending", "This checkout has expired.", 409);
      if (c.type === "vouchers" && c.payload.cashPending === true)
        return res.json({ pendingCash: true, checkoutId: c.id });
      assert(
        !c.square || payment !== "cash",
        "Cancel the existing Square checkout before changing payment methods.",
        409,
      );
      if (c.amount === 0 || payment === "cash") {
        try {
          assert(
            c.amount === 0 ||
              (c.type === "vouchers" &&
                (user.role === "owner" || user.role === "admin") &&
                req.body.cashReceived === true),
            "Only cafe owners can confirm cash received.",
            403,
          );
          const result = await d.db.atomic(
            async () =>
              await d.fulfill(
                c.id,
                c.amount === 0
                  ? c.payload.coffeeRewardAmount > 0 &&
                    c.payload.voucherAmount === 0
                    ? "Coffee reward"
                    : "voucher"
                  : "cash in store",
              ),
          );
          return res.json({ result, checkoutId: c.id });
        } catch (e) {
          await d.db.atomic(async () => await d.cancelCheckout(c.id));
          throw e;
        }
      }
      try {
        await d.requireCardPayments(user);
        const store = await d.db.get<Store>("stores", c.storeId);
        assert(
          store && (c.square || store.onlinePaymentsEnabled === true),
          "Online payments are disabled for this cafe. Use vouchers or cash where available.",
          403,
        );
        if (store.paymentProvider === "square" || c.square) {
          if (c.square && c.square.mode !== "direct") {
            const url = await square.start(c, paymentAppUrl(req, res));
            return res.json({
              url,
              checkoutId: c.id,
              coffeeRewardAmount: c.payload.coffeeRewardAmount ?? 0,
            });
          }
          const method =
            payment === "apple-pay" || payment === "google-pay"
              ? payment
              : "card";
          const localCard =
            testingAvailable(req) &&
            method === "card" &&
            typeof req.body.savedCardId === "string"
              ? (await testingCards(d, user)).find(
                  (card) => card.id === req.body.savedCardId,
                )
              : undefined;
          if (localCard) {
            assert(
              Date.UTC(localCard.exp_year, localCard.exp_month, 1) > Date.now(),
              "The saved test card has expired.",
              409,
            );
            assert(
              (await square.status(store.id)).environment === "sandbox",
              "Test cards cannot be used for production payments.",
              403,
            );
            const result = await d.fulfill(
              c.id,
              "Local test card · no money charged",
            );
            return res.json({ result, checkoutId: c.id });
          }
          const saved =
            method === "card"
              ? (await square.cards(user)).find(
                  (card) =>
                    card.usable &&
                    card.id === req.body.savedCardId &&
                    card.storeId === store.id,
                )
              : undefined;
          if (method === "card" && !user.guest)
            assert(
              saved,
              "Save a valid card for this cafe before choosing Card payment.",
              409,
            );
          const url = await square.openForm(
            user,
            c.storeId,
            paymentAppUrl(req, res),
            c,
            method,
            saved?.id,
          );
          return res.json({
            url,
            checkoutId: c.id,
            embedded: true,
            coffeeRewardAmount: c.payload.coffeeRewardAmount ?? 0,
          });
        }
        assert(
          payment !== "apple-pay" && payment !== "google-pay",
          "Set up Square for separate Apple Pay and Google Pay payments.",
          503,
        );
        const savedCards = await getCards(user);
        assert(
          user.guest ||
            savedCards.some((card) => card.id === req.body.savedCardId),
          "Save and select a card before choosing Card payment.",
          409,
        );
        assert(
          stripe,
          "Card payments have not been configured. Choose vouchers or contact the cafe.",
          503,
        );
        const url = await checkout(d, c, user, paymentAppUrl(req, res));
        res.json({
          url,
          checkoutId: c.id,
          coffeeRewardAmount: c.payload.coffeeRewardAmount ?? 0,
        });
      } catch (e) {
        // A timed-out Square request may have created a payable link. Keep its
        // voucher reservation until Square confirms payment or cancellation.
        const current = await d.db.get<Checkout>("checkouts", c.id);
        if (!current?.square)
          await d.db.atomic(async () => await d.cancelCheckout(c.id));
        throw e;
      }
    },
  );
  app.get("/api/checkout/:id", checkoutAuth, async (req, res) => {
    let c = await d.db.get<Checkout>("checkouts", String(req.params.id));
    assert(c && c.userId === res.locals.user.id, "Checkout not found.", 404);
    if (c.status === "pending" && c.square) c = await square.sync(c);
    if (c.status === "pending" && c.stripeId && stripe) {
      const s = await stripe.checkout.sessions.retrieve(c.stripeId);
      if (s.payment_status === "paid") {
        assert(
          s.amount_total === c.amount && s.currency === c.currency,
          "Payment amount mismatch.",
        );
        await d.db.atomic(async () => await d.fulfill(c!.id));
        c = (await d.db.get("checkouts", c.id))!;
      } else if (s.status === "expired")
        await d.db.atomic(async () => await d.cancelCheckout(c!.id));
    }
    res.json({
      status: c.status,
      result: c.result,
      ...(c.type === "vouchers"
        ? {
            purchase: {
              checkoutId: c.id,
              orderNumber: c.orderNumber,
              storeId: c.storeId,
              quantity: c.payload.quantity,
              amount: c.payload.amount,
              total: c.payload.total ?? c.amount,
              currency: c.currency.toUpperCase(),
              email: c.payload.assignedEmail,
              expiresAt: c.payload.expiresAt,
              pendingCash:
                c.status === "pending" && c.payload.cashPending === true,
              ...(c.status === "fulfilled" && c.result?.vouchers
                ? { vouchers: c.result.vouchers }
                : {}),
            },
          }
        : {}),
    });
  });
  app.post("/api/checkout/cancel", checkoutAuth, async (req, res) => {
    const c = await d.db.get<Checkout>("checkouts", text(req.body.id));
    assert(c && c.userId === res.locals.user.id, "Checkout not found.", 404);
    if (c.square) {
      await square.cancel(c);
      return res.json({ ok: true });
    }
    if (c.stripeId && stripe) {
      const s = await stripe.checkout.sessions.retrieve(c.stripeId);
      assert(
        s.payment_status !== "paid",
        "Payment has already completed.",
        409,
      );
      if (s.status === "open") await stripe.checkout.sessions.expire(s.id);
    }
    await d.db.atomic(async () => await d.cancelCheckout(c.id));
    res.json({ ok: true });
  });
  app.post("/api/cards/testing", auth, async (req, res) => {
    assert(
      testingAvailable(req),
      "Test cards are only available in local testing mode.",
      404,
    );
    res.json(await saveTestingCard(d, res.locals.user, req.body));
  });
  app.get("/api/payments/client.js", (_req, res) =>
    res.type("js").send(squareClientScript()),
  );
  app.get("/api/payments/form/:token", async (req, res) => {
    const { config } = await square.form(String(req.params.token));
    const nonce = randomUUID().replace(/-/g, "");
    const page = squarePage(config, nonce);
    res.setHeader("Content-Security-Policy", page.csp);
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.type("html").send(page.html);
  });
  app.post("/api/payments/form/:token", async (req, res) => {
    assert(
      Object.keys(req.body).every((key) =>
        ["sourceId", "verificationToken", "name", "consent", "cancel"].includes(
          key,
        ),
      ),
      "Use the secure Square payment form.",
    );
    res.json(await square.submitForm(String(req.params.token), req.body));
  });
  app.post("/api/cards/setup", auth, async (req, res) => {
    const user: User = res.locals.user;
    await d.requireCardPayments(user);
    if (req.body.storeId) {
      const store = await d.db.get<Store>("stores", String(req.body.storeId));
      assert(store, "Cafe not found.", 404);
      if (store.paymentProvider === "square")
        return res.json({
          url: await square.openForm(user, store.id, paymentAppUrl(req, res)),
        });
    }
    assert(stripe, "Card payments have not been configured.", 503);
    const customerId = await customer(d, user);
    const s = await stripe.checkout.sessions.create({
      mode: "setup",
      customer: customerId,
      currency: "aud",
      success_url: `${origin}${prefix}/?card=saved`,
      cancel_url: `${origin}${prefix}/?card=cancelled`,
    });
    res.json({ url: s.url });
  });
  app.post("/api/cards/delete", auth, async (req, res) => {
    const cardId = text(req.body.id);
    if (cardId.startsWith("test-")) {
      assert(
        testingAvailable(req),
        "Test cards are only available in local testing mode.",
        404,
      );
      const card = (await testingCards(d, res.locals.user)).find(
        (card) => card.id === cardId,
      );
      assert(card, "Card not found.", 404);
      await d.db.delete("testingCards", cardId);
      return res.json({ ok: true });
    }
    if (cardId.startsWith("square-")) {
      await square.deleteCard(res.locals.user, cardId);
      return res.json({ ok: true });
    }
    assert(stripe && res.locals.user.stripeCustomer, "No saved card.", 404);
    const method = await stripe.paymentMethods.retrieve(text(req.body.id));
    assert(
      method.customer === res.locals.user.stripeCustomer,
      "Card not found.",
      404,
    );
    await stripe.paymentMethods.detach(method.id);
    res.json({ ok: true });
  });
  app.get(
    "/api/admin/cafes/:id/square/configurations",
    auth,
    async (req, res) => {
      res.json(
        await square.configurations(res.locals.user, String(req.params.id)),
      );
    },
  );
  app.post(
    "/api/admin/cafes/:id/square/configurations/:environment",
    auth,
    async (req, res) => {
      d.require(res.locals.user, ["admin"]);
      res.json(
        await square.configure(
          res.locals.user,
          String(req.params.id),
          {
            ...req.body,
            environment: String(req.params.environment),
          },
          false,
        ),
      );
    },
  );
  app.post(
    "/api/admin/cafes/:id/square/environment",
    auth,
    async (req, res) => {
      res.json(
        await square.activateEnvironment(
          res.locals.user,
          String(req.params.id),
          req.body,
        ),
      );
    },
  );
  app.get("/api/admin/cafes/:id/square", auth, async (req, res) => {
    d.require(res.locals.user, ["admin"]);
    const storeId = String(req.params.id);
    assert(await d.db.get("stores", storeId), "Cafe not found.", 404);
    res.json(await square.status(storeId));
  });
  app.post("/api/admin/cafes/:id/square", auth, async (req, res) => {
    d.require(res.locals.user, ["admin"]);
    res.json(
      await square.configure(res.locals.user, String(req.params.id), req.body),
    );
  });
  app.get("/api/cafes/:id/square", auth, async (req, res) => {
    const store = await d.ownedStore(res.locals.user, String(req.params.id));
    res.json(await square.status(store.id));
  });
  app.post("/api/cafes/:id/square", auth, async (req, res) => {
    res.json(
      await square.configure(res.locals.user, String(req.params.id), req.body),
    );
  });
  app.post("/api/cafes/:id/payments", auth, async (req, res) => {
    res.json(
      await d.db.atomic(async () => {
        const store = await d.ownedStore(
          res.locals.user,
          String(req.params.id),
        );
        assert(
          typeof req.body.enabled === "boolean",
          "Choose whether online payments are active.",
        );
        if (req.body.enabled)
          assert(
            (await square.status(store.id)).configured,
            "Save a valid Square integration before activating online payments.",
            409,
          );
        return d.db.put("stores", {
          ...store,
          onlinePaymentsEnabled: req.body.enabled,
        });
      }),
    );
  });
  app.post("/api/cafes/:id/currency", auth, async (req, res) => {
    res.json(
      await d.saveCafeCurrency(
        res.locals.user,
        String(req.params.id),
        req.body.currency,
      ),
    );
  });
  app.post("/api/cafes/:id/coffee-rewards", auth, async (req, res) => {
    res.json(
      await d.saveCoffeeRewards(
        res.locals.user,
        String(req.params.id),
        req.body.target,
        req.body.showCoffeeRewards,
      ),
    );
  });
  app.post("/api/admin", auth, async (req, res) => {
    const user: User = res.locals.user;
    d.require(user, ["admin"]);
    const b = req.body;
    const result = await d.db.atomic(async () => {
      switch (b.action) {
        case "tier-plan":
          return d.saveTierPlan(user, b.tier, b.plan);
        case "cafe": {
          if (b.onlinePaymentsEnabled === true)
            assert(
              (await square.status(text(b.storeId))).configured,
              "Save a valid Square integration before activating online payments.",
              409,
            );
          return d.adminSaveCafe(user, b);
        }
        case "settings":
          return await d.db.put("settings", {
            ...(await d.db.get<{ id: string; defaultLogo?: string }>(
              "settings",
              "global",
            )),
            id: "global",
            subscriptionPrice: integer(b.price, 0, 1000000),
          });
        case "branding": {
          assert(
            typeof b.logo === "string" &&
              (!b.logo ||
                (b.logo.length < 180000 &&
                  /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(
                    b.logo,
                  ))),
            "Upload a PNG, JPEG, or WebP logo smaller than 130 KB.",
          );
          const current = await d.db.get<{
            id: string;
            subscriptionPrice: number;
          }>("settings", "global");
          await d.db.put("settings", {
            subscriptionPrice: 2900,
            ...current,
            id: "global",
            defaultLogo: b.logo,
            brandIdentity: BRAND_IDENTITY,
          });
          return { ok: true };
        }
        case "announcement": {
          const message = text(b.message, 1000);
          for (const u of (await d.db.list<User>("users")).filter(
            (u) => u.announcements && !u.disabled,
          ))
            await d.queue("push", u.id, "Cafe announcement", message, {
              kind: "announcement",
            });
          return { ok: true };
        }
        case "user": {
          const address = email(b.email);
          assert(
            b.storeId === undefined || typeof b.storeId === "string",
            "Choose a valid cafe.",
          );
          const selectedCafe =
            typeof b.storeId === "string" && b.storeId.trim()
              ? b.storeId.trim()
              : undefined;
          assert(
            b.cardPaymentsDisabled === undefined ||
              typeof b.cardPaymentsDisabled === "boolean",
            "Invalid card payment setting.",
          );
          let u =
            b.id !== undefined
              ? await d.db.get<User>("users", text(b.id))
              : (await d.db.list<User>("users")).find(
                  (x) => x.email === address,
                );
          assert(b.id === undefined || u, "Account not found.", 404);
          assert(
            !b.role || ["owner", "customer"].includes(b.role),
            "Invalid role.",
          );
          const desiredRole = b.role ?? u?.role ?? "customer";
          assert(
            !selectedCafe || desiredRole === "owner",
            "Only owner accounts can be assigned a cafe.",
          );
          if (u?.role === "owner" && b.storeId !== undefined)
            assert(selectedCafe, "Select a cafe for this owner account.");
          if (!u) {
            u = await d.db.put("users", {
              id: id(),
              email: address,
              name: typeof b.name === "string" ? b.name.slice(0, 120) : "",
              phone: typeof b.phone === "string" ? b.phone.slice(0, 40) : "",
              orderNotifications: true,
              announcements: true,
            });
            if (desiredRole === "owner" && selectedCafe)
              await d.db.put("users", { ...u, role: "owner" });
            else await d.setRole(u, desiredRole, user);
          } else {
            if (u.email !== address)
              u = await d.adminChangeEmail(user, u.id, address);
            assert(
              (u.role !== "admin" && !isAdminAccount(u)) || !b.disabled,
              "Cannot disable an administrator.",
            );
            if (b.role && u.role !== b.role) {
              const flexibleAccount = canChangeProtectedAccountType(u);
              assert(
                !isAdminAccount(u) || flexibleAccount,
                "Administrator role is fixed.",
              );
              assert(
                flexibleAccount || !u.role || u.role === "customer",
                "Only customer accounts can be reassigned.",
              );
              if (flexibleAccount) u = { ...u, adminAccount: true };
              const existingCafe =
                flexibleAccount && b.role === "owner" && !selectedCafe
                  ? ((await d.db.list<Store>("stores")).find(
                      (store) =>
                        store.ownerId === u!.id && store.id === u!.storeId,
                    ) ??
                    (await d.db.list<Store>("stores")).find(
                      (store) => store.ownerId === u!.id,
                    ))
                  : undefined;
              if (flexibleAccount && b.role === "customer")
                await d.db.put("users", { ...u, role: "customer" });
              else if (existingCafe)
                await d.db.put("users", {
                  ...u,
                  role: "owner",
                  storeId: existingCafe.id,
                });
              else if (b.role === "owner" && selectedCafe)
                await d.db.put("users", { ...u, role: "owner" });
              else {
                u.role = undefined;
                await d.db.put("users", u);
                await d.setRole(u, b.role, user);
              }
            }
          }
          const saved = selectedCafe
            ? await d.adminAssignCafe(user, u.id, selectedCafe)
            : (await d.db.get<User>("users", u.id))!;
          assert(
            saved.role === "customer" || b.cardPaymentsDisabled !== true,
            "Payment restrictions apply only to customer accounts.",
          );
          const updated = {
            ...saved,
            name: typeof b.name === "string" ? b.name.slice(0, 120) : u.name,
            phone: typeof b.phone === "string" ? b.phone.slice(0, 40) : u.phone,
            disabled: !!b.disabled,
            cardPaymentsDisabled:
              saved.role === "customer"
                ? (b.cardPaymentsDisabled ??
                  saved.cardPaymentsDisabled ??
                  false)
                : false,
          };
          await d.db.put("users", updated);
          if (b.tier !== undefined)
            await d.setAccountTier(user, updated.id, b.tier);
          return { ok: true };
        }
        case "delete-cafe":
          return await d.deleteCafe(user, b.storeId);
        case "delete-user": {
          const target = await d.db.get<User>("users", text(b.id));
          assert(
            target && target.role !== "admin" && !isAdminAccount(target),
            "Account cannot be deleted.",
          );
          const storeIds = (await d.db.list<Store>("stores"))
            .filter((s) => s.ownerId === target.id)
            .map((s) => s.id);
          assert(
            !(await d.db.list<Checkout>("checkouts")).some(
              (c) =>
                c.status === "pending" &&
                (c.userId === target.id || storeIds.includes(c.storeId)),
            ),
            "Resolve pending checkouts before deleting this account.",
            409,
          );
          for (const v of (await d.db.list<Voucher>("vouchers")).filter(
            (v) => v.email === target.email,
          )) {
            assert(
              !v.reservedBy,
              "Resolve pending checkouts before deleting this account.",
              409,
            );
            delete v.email;
            await d.db.put("vouchers", v);
          }
          for (const kind of [
            "vouchers",
            "menu",
            "templates",
            "orders",
            "checkouts",
            "builds",
            "savedCards",
            "testingCards",
            "paymentForms",
            "paymentAttempts",
            "squareConfigurations",
            "coffeeLoyalty",
            "customerActivity",
            "passwordResets",
            "passwordRecoveryLimits",
          ])
            for (const row of await d.db.list<any>(kind))
              if (storeIds.includes(row.storeId) || row.userId === target.id)
                await d.db.delete(kind, row.id);
          for (const sid of storeIds) {
            await d.db.delete("paymentIntegrations", sid);
            await d.db.delete("stores", sid);
          }
          await d.logout(target);
          await d.db.delete("passwords", target.id);
          await d.db.delete("users", target.id);
          return { ok: true };
        }
        case "subscription": {
          const s = await d.db.get<Store>("stores", text(b.storeId));
          assert(s, "Cafe not found.", 404);
          assert(
            ["free", "paid", "basic", "premium", "vip"].includes(b.tier),
            "Invalid tier.",
          );
          await d.setAccountTier(user, s.ownerId, normalizeTier(b.tier));
          return await d.db.put("stores", {
            ...s,
            tier: b.tier,
            subscription:
              b.tier === "paid" ? "Paid · manually managed" : "Free",
          });
        }
        case "import": {
          assert(
            Array.isArray(b.cafes) &&
              b.cafes.length > 0 &&
              b.cafes.length <= 500,
            "Import 1 to 500 cafes.",
          );
          for (const row of b.cafes) {
            const address = email(row.ownerEmail);
            let owner = (await d.db.list<User>("users")).find(
              (x) => x.email === address,
            );
            assert(
              !owner?.role || owner.role === "owner",
              "An imported email belongs to a different role.",
            );
            if (!owner)
              owner = await d.db.put("users", {
                id: id(),
                email: address,
                name:
                  typeof row.ownerName === "string"
                    ? row.ownerName.slice(0, 120)
                    : "",
                phone: "",
                orderNotifications: true,
                announcements: true,
              });
            if (!owner.role) owner = await d.setRole(owner, "owner");
            const s = (await d.db.get<Store>("stores", owner.storeId!))!;
            await d.db.put("stores", {
              ...s,
              name: text(row.name, 120),
              address:
                typeof row.address === "string"
                  ? row.address.slice(0, 300)
                  : s.address,
            });
          }
          return { imported: b.cafes.length };
        }
        case "build": {
          const store = await d.db.get<Store>("stores", text(b.storeId));
          assert(store, "Cafe not found.", 404);
          return await d.db.put("builds", {
            id: randomUUID(),
            storeId: store.id,
            name: store.name,
            createdAt: Date.now(),
          });
        }
        default:
          throw new AppError("Unknown management action.");
      }
    });
    res.json(result);
  });
  app.get("/api/admin/build/:id", auth, async (req, res) => {
    d.require(res.locals.user, ["admin"]);
    const build = await d.db.get<any>("builds", String(req.params.id));
    assert(build, "App configuration not found.", 404);
    await d.monitoring.activity(
      "report_export",
      "App configuration exported.",
      { target: build.id, storeId: build.storeId },
    );
    res.json({
      name: build.name,
      slug: `cafe-${build.id.slice(0, 8)}`,
      extra: { storeId: build.storeId, apiUrl: origin },
      instructions:
        "Set unique bundle identifiers and an Expo project ID, then run EAS Build. This configuration does not contain signing credentials.",
    });
  });
  // API requests must never fall through to Express's HTML 404 or the SPA.
  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found." }));
  app.use(
    "/.well-known",
    express.static(resolve("public/.well-known"), {
      dotfiles: "allow",
      maxAge: "1h",
      fallthrough: false,
      setHeaders: (res) => res.setHeader("Content-Type", "text/plain"),
    }),
  );
  app.use("/fonts", express.static(resolve("public/fonts"), { maxAge: "7d" }));
  app.use(
    "/design",
    express.static(resolve("public/design"), { maxAge: "7d" }),
  );
  app.use(express.static(resolve("dist")));
  app.get("/{*path}", (req, res) => {
    if (req.path.startsWith("/api"))
      return res.status(404).json({ error: "Not found." });
    res.sendFile(resolve("dist/index.html"));
  });
  app.use(async (err: any, req: express.Request, res: any, _next: any) => {
    const requestId = res.locals.requestId;
    if (!(err instanceof AppError) || err.status >= 500)
      process.stderr.write(
        JSON.stringify({
          kind: "request_failure",
          requestId,
          route: requestRoute(req.path, req.route?.path),
          phase: res.locals.requestPhase,
          ...safeErrorDetails(err),
          at: Date.now(),
        }) + "\n",
      );
    if (!(err instanceof AppError))
      try {
        await d.log(
          `Request failed: ${safeErrorDetails(err).errorType} [Request ID: ${requestId}]`,
          requestErrorCategory(req.path),
        );
      } catch {
        /* Database errors must still receive a JSON response. */
      }
    const status =
      err instanceof AppError
        ? err.status
        : err?.type === "entity.too.large"
          ? 413
          : err?.type === "entity.parse.failed"
            ? 400
            : 500;
    res.status(status).json({
      ...(status >= 500 ? { requestId } : {}),
      error:
        err instanceof AppError
          ? err.message
          : "Something went wrong. Please try again.",
    });
  });
  if (prefix) {
    const root = express();
    root.disable("x-powered-by");
    root.use(prefix, app);
    return root;
  }
  return app;
}
