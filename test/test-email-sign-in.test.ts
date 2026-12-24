import { setPasswordFixture, TEST_PASSWORD } from "./support/auth";
import { test } from "node:test";
import assert from "node:assert/strict";
import serverlessExpress from "@codegenie/serverless-express";
import {
  testEmailSignInEnabled,
  emailVerificationExempt,
} from "../server/test-email-sign-in";
import { Database } from "./support/database";
import { Domain, digest } from "../server/domain";
import { createApp } from "../server/app";
import type { User } from "../src/types";
import type { Session } from "../server/storage";

const exemptEmail = "marco.arevalo3426@gmail.com";

test("legacy test sessions retain their original email-code exemption policy", () => {
  assert.equal(testEmailSignInEnabled({}), false);
  for (const stage of ["test", "production"]) {
    const enabled = { APP_STAGE: stage, TEST_EMAIL_SIGN_IN: "allowlisted" };
    assert.equal(testEmailSignInEnabled(enabled), true);
    assert.equal(
      emailVerificationExempt(" MARCO.AREVALO3426@GMAIL.COM ", enabled),
      true,
    );
    for (const address of [
      "marevalo@nepgroup.com",
      "other@example.com",
      "marco.arevalo3426@gmail.com.attacker.test",
      undefined,
    ])
      assert.equal(emailVerificationExempt(address, enabled), false);
    assert.equal(
      emailVerificationExempt(exemptEmail, {
        ...enabled,
        TEST_EMAIL_SIGN_IN: "disabled",
      }),
      false,
    );
  }
  assert.equal(
    emailVerificationExempt(exemptEmail, {
      APP_STAGE: "development",
      TEST_EMAIL_SIGN_IN: "allowlisted",
    }),
    false,
  );
});

for (const production of [false, true]) {
  test(`password sign-in works with production=${production}, preserves accounts and enforces session and role restrictions`, async () => {
    const db = new Database();
    const d = new Domain(db, false);
    const http = serverlessExpress({
      app: createApp(d, { production, origin: "https://cafe.example.com" }),
    });
    let cookies: string[] = [];
    const request = async (path: string, body?: unknown, native = false) => {
      if (path.endsWith("/auth/request") && body)
        body = { ...(body as any), password: TEST_PASSWORD };
      const response = (await http(
        {
          version: "2.0",
          routeKey: "$default",
          rawPath: "/api" + path,
          rawQueryString: "",
          headers: {
            "content-type": "application/json",
            origin: "https://cafe.example.com",
            ...(cookies.some((cookie) =>
              cookie.startsWith("cafe_admin_session="),
            )
              ? { "x-cafe-surface": "admin" }
              : {}),
            ...(native ? { "x-cafe-client": "native" } : {}),
          },
          requestContext: {
            http: {
              method: body === undefined ? "GET" : "POST",
              sourceIp: "127.0.0.1",
            },
          },
          cookies,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          isBase64Encoded: false,
        } as any,
        {} as any,
      )) as any;
      if (response.cookies)
        cookies = response.cookies.map((c: string) => c.split(";")[0]);
      return {
        status: response.statusCode,
        body: JSON.parse(response.body),
        cookies: response.cookies ?? [],
      };
    };
    try {
      for (const role of ["customer", "owner"] as const) {
        const user: User = {
          id: role,
          email: `${role}@example.com`,
          role,
          name: "Existing",
          phone: "0400000000",
          orderNotifications: false,
          announcements: false,
          cardPaymentsDisabled: true,
        };
        await db.put("users", user);
        await setPasswordFixture(db, user.email);
        cookies = [];
        const login = await request("/auth/request", {
          email: ` ${role.toUpperCase()}@EXAMPLE.COM `,
        });
        assert.equal(login.status, 200);
        assert.deepEqual(login.body.user, user);
        assert.equal(login.body.token, undefined);
        assert.equal(login.body.developmentCode, undefined);
        assert.equal(login.body.expiresAt, undefined);
        assert.match(login.cookies[0], /HttpOnly/);
        assert.match(login.cookies[0], /SameSite=Strict/);
        assert.equal(/; Secure/.test(login.cookies[0]), production);
        assert.equal((await request("/bootstrap")).body.user.id, user.id);
      }
      for (const email of [exemptEmail, "marevalo@nepgroup.com"]) {
        cookies = [];
        await setPasswordFixture(db, email);
        const login = await request("/admin/auth/request", { email });
        assert.equal(login.status, 200);
        assert.equal(login.body.user.role, "admin");
        assert.equal(
          (await request("/admin/bootstrap")).body.accountRoles,
          undefined,
        );
        for (const role of ["admin", "customer", "owner"])
          assert.equal((await request("/auth/role", { role })).status, 409);
        assert.equal(
          (await request("/admin/bootstrap")).body.user.role,
          "admin",
        );
      }
      cookies = [];
      await setPasswordFixture(db, "new@example.com");
      const signup = await request(
        "/auth/request",
        { email: "new@example.com", role: "admin" },
        true,
      );
      assert.equal(signup.status, 200);
      assert.equal(signup.body.user.role, undefined);
      assert.doesNotMatch(signup.body.token, /^testing_/);
      assert.equal((await request("/bootstrap")).body.accountRoles, undefined);
      assert.equal(
        (await request("/auth/role", { role: "admin" })).status,
        400,
      );
      assert.equal(
        (await request("/auth/role", { role: "customer" })).status,
        200,
      );
      const repeated = await request("/auth/request", {
        email: "NEW@example.com",
      });
      assert.equal(repeated.body.user.id, signup.body.user.id);
      assert.equal(repeated.body.user.role, "customer");
      assert.equal(
        (await db.list<User>("users")).filter(
          (u) => u.email === "new@example.com",
        ).length,
        1,
      );
      const token = cookies[0].slice("cafe_session=".length);
      const session = (await db.get<Session>("sessions", digest(token)))!;
      await db.put("sessions", { ...session, expires: Date.now() - 1 });
      assert.equal((await request("/bootstrap")).body.user, null);
      await request("/auth/request", { email: "new@example.com" });
      assert.equal((await request("/auth/logout", {})).status, 200);
      assert.equal(await d.authenticate(signup.body.token), null);
      const user = (await db.get<User>("users", signup.body.user.id))!;
      await db.put("users", { ...user, disabled: true });
      assert.equal(
        (await request("/auth/request", { email: user.email })).status,
        403,
      );
      assert.equal(
        (await request("/auth/request", { email: "invalid" })).status,
        400,
      );
      assert.equal((await db.list("otp")).length, 0);
      assert.equal((await db.list("jobs")).length, 0);
    } finally {
      await db.close();
    }
  });
}
