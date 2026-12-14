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

const exemptEmail = "marco.arevalo3426@gmail.com";

test("the email-code exemption is disabled by default and limited to the approved Gmail address in explicitly enabled deployments", () => {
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

for (const stage of ["test", "production"]) {
  test(`only Gmail skips verification in ${stage}; other admin and customer accounts require codes and old bypass sessions are rejected`, async () => {
    const previous = {
      stage: process.env.APP_STAGE,
      mode: process.env.TEST_EMAIL_SIGN_IN,
    };
    const db = new Database();
    const d = new Domain(db, false);
    const http = serverlessExpress({
      app: createApp(d, {
        production: true,
        origin: "https://cafe.example.com",
      }),
    });
    let cookies: string[] = [];
    const request = async (path: string, body?: unknown) => {
      const response = (await http(
        {
          version: "2.0",
          routeKey: "$default",
          rawPath: "/api" + path,
          rawQueryString: "",
          headers: {
            "content-type": "application/json",
            origin: "https://cafe.example.com",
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
        cookies = response.cookies.map(
          (cookie: string) => cookie.split(";")[0],
        );
      return {
        status: response.statusCode,
        body: JSON.parse(response.body),
        cookies: response.cookies ?? [],
      };
    };
    try {
      process.env.APP_STAGE = stage;
      process.env.TEST_EMAIL_SIGN_IN = "allowlisted";
      const response = await request("/auth/request", { email: exemptEmail });
      assert.equal(response.status, 200);
      assert.equal(response.body.user.email, exemptEmail);
      assert.equal(response.body.user.role, undefined);
      assert.equal(response.body.token, undefined);
      const gmailToken = cookies[0].slice("cafe_session=".length);
      assert.ok(
        response.cookies.some(
          (cookie: string) => /HttpOnly/.test(cookie) && /Secure/.test(cookie),
        ),
      );
      assert.deepEqual((await request("/bootstrap")).body.accountRoles, [
        "owner",
        "customer",
        "admin",
      ]);
      assert.equal(
        (await request("/auth/role", { role: "admin" })).status,
        200,
      );
      assert.equal((await db.list("otp")).length, 0);
      assert.equal((await db.list("jobs")).length, 0);
      await assert.rejects(
        d.signInForTesting("marevalo@nepgroup.com"),
        /verification is required/,
      );
      await assert.rejects(
        d.signInForTesting("other@example.com"),
        /verification is required/,
      );

      // Demo only suppresses outbound delivery/code hiding in this unit fixture.
      // The HTTP application remains production, so local sign-in is unavailable.
      d.demo = true;
      for (const email of ["marevalo@nepgroup.com", "other@example.com"]) {
        cookies = [];
        const required = await request("/auth/request", {
          email,
          skipVerification: true,
        });
        assert.equal(required.status, 200);
        assert.equal(required.body.user, undefined);
        assert.match(required.body.developmentCode, /^\d{6}$/);
        const verified = await d.verify(email, required.body.developmentCode);
        assert.ok(await d.authenticate(verified.token));
        if (email === "marevalo@nepgroup.com") {
          const selected = await d.chooseAccount(
            verified.user,
            "admin",
            verified.token,
          );
          assert.equal(selected.role, "admin");
          await db.put("sessions", {
            id: digest("legacy-nep-bypass"),
            userId: selected.id,
            expires: Date.now() + 60000,
            testEmailSignIn: true,
            activeRole: "admin",
          });
          assert.equal(await d.authenticate("legacy-nep-bypass"), null);
          await assert.rejects(
            d.chooseAccount(selected, "owner", "legacy-nep-bypass"),
            /sign in/,
          );
        }
      }
      process.env.TEST_EMAIL_SIGN_IN = "disabled";
      assert.equal(await d.authenticate(gmailToken), null);
      await assert.rejects(d.signInForTesting(exemptEmail), /unavailable/);
      cookies = [];
      const disabled = await request("/auth/request", { email: exemptEmail });
      assert.equal(disabled.body.user, undefined);
      assert.match(disabled.body.developmentCode, /^\d{6}$/);
    } finally {
      if (previous.stage === undefined) delete process.env.APP_STAGE;
      else process.env.APP_STAGE = previous.stage;
      if (previous.mode === undefined) delete process.env.TEST_EMAIL_SIGN_IN;
      else process.env.TEST_EMAIL_SIGN_IN = previous.mode;
      await db.close();
    }
  });
}
