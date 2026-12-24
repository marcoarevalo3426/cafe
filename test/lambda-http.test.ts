import { setPasswordFixture, TEST_PASSWORD } from "./support/auth";
import { test } from "node:test";
import assert from "node:assert/strict";
import serverlessExpress from "@codegenie/serverless-express";
import { createApp } from "../server/app";
import { Domain } from "../server/domain";
import { Database } from "./support/database";

test("API Gateway events preserve JSON bodies, base64 bodies and session cookies through signup", async () => {
  const db = new Database();
  const domain = new Domain(db, true);
  const http = serverlessExpress({
    app: createApp(domain, { origin: "https://cafe.example.com" }),
  });
  let cookies: string[] = [];
  const post = async (path: string, body: unknown, base64 = false) => {
    const payload = JSON.stringify(
      path.endsWith("/auth/request")
        ? { ...(body as any), password: TEST_PASSWORD }
        : body,
    );
    const response = (await http(
      {
        version: "2.0",
        routeKey: "$default",
        rawPath: path,
        rawQueryString: "",
        headers: {
          "content-type": "application/json",
          origin: "https://cafe.example.com",
        },
        requestContext: {
          http: {
            method: "POST",
            sourceIp: "127.0.0.1",
            protocol: "HTTP/1.1",
            path,
          },
          requestId: "test",
          stage: "$default",
        },
        body: base64 ? Buffer.from(payload).toString("base64") : payload,
        isBase64Encoded: base64,
        cookies,
      } as any,
      {} as any,
    )) as any;
    if (response.cookies)
      cookies = response.cookies.map((cookie: string) => cookie.split(";")[0]);
    return {
      status: response.statusCode,
      body: JSON.parse(
        response.isBase64Encoded
          ? Buffer.from(response.body, "base64").toString()
          : response.body,
      ),
    };
  };
  try {
    const invalid = await post("/api/auth/request", { email: "invalid" });
    assert.equal(invalid.status, 400);
    assert.equal(
      invalid.body.error,
      "Invalid email address. Please try again.",
    );
    await setPasswordFixture(db, "lambda@cafe.test");
    const signedIn = await post(
      "/api/auth/request",
      { email: "lambda@cafe.test" },
      true,
    );
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.body.user.email, "lambda@cafe.test");
    assert.equal(signedIn.body.developmentCode, undefined);
    assert.equal((await db.list("otp")).length, 0);
    assert.equal((await db.list("jobs")).length, 0);
    assert.ok(cookies.some((cookie) => cookie.startsWith("cafe_session=")));
    const assigned = await post("/api/auth/role", { role: "customer" }, true);
    assert.equal(assigned.status, 200);
    assert.equal(assigned.body.role, "customer");
  } finally {
    await db.close();
  }
});

test("API account selection trusts the signed-in session and restricts Admin to the two allowed emails", async () => {
  const db = new Database();
  const domain = new Domain(db, true);
  const http = serverlessExpress({
    app: createApp(domain, { origin: "https://cafe.example.com" }),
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
          ...(cookies.some((cookie) => cookie.startsWith("cafe_admin_session="))
            ? { "x-cafe-surface": "admin" }
            : {}),
        },
        requestContext: {
          http: {
            method: body === undefined ? "GET" : "POST",
            sourceIp: "127.0.0.1",
          },
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        isBase64Encoded: false,
        cookies,
      } as any,
      {} as any,
    )) as any;
    if (response.cookies)
      cookies = response.cookies.map((cookie: string) => cookie.split(";")[0]);
    return { status: response.statusCode, body: JSON.parse(response.body) };
  };
  try {
    for (const email of [
      "marco.arevalo3426@gmail.com",
      "marevalo@nepgroup.com",
      "ordinary@example.com",
    ]) {
      cookies = [];
      await setPasswordFixture(db, email);
      const login = await request(
        email === "ordinary@example.com"
          ? "/auth/request"
          : "/admin/auth/request",
        {
          email,
          password: TEST_PASSWORD,
        },
      );
      assert.equal(login.status, 200);
      assert.equal(
        login.body.user.role,
        email === "ordinary@example.com" ? undefined : "admin",
      );
      const bootstrap = await request(
        email === "ordinary@example.com" ? "/bootstrap" : "/admin/bootstrap",
      );
      const allowed = email !== "ordinary@example.com";
      assert.equal(bootstrap.body.accountRoles, undefined);
      assert.equal(
        (await request("/admin", { action: "settings", price: 2900 })).status,
        allowed ? 200 : 403,
      );
      const selection = await request("/auth/role", {
        role: "admin",
        email: "marco.arevalo3426@gmail.com",
      });
      assert.equal(selection.status, allowed ? 409 : 400);
      if (allowed) {
        assert.equal(
          (await request("/admin", { action: "settings", price: 2900 })).status,
          200,
        );
        assert.equal(
          (await request("/auth/role", { role: "customer" })).status,
          409,
        );
        assert.equal(
          (await request("/admin", { action: "settings", price: 1 })).status,
          200,
        );
        assert.ok((await request("/admin/bootstrap")).body.users);
      }
    }
  } finally {
    await db.close();
  }
});
