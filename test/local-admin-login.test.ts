import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { Domain } from "../server/domain";
import { createApp } from "../server/app";
import { passwordRecord } from "../server/passwords";
import { Database } from "./support/database";
import type { User } from "../src/types";

const password = "LocalLogin7!";
async function fixture(
  t: { after: (fn: () => Promise<void>) => void },
  production = false,
) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const admin = (await d.localTestingSignIn("marco.arevalo3426@gmail.com"))
    .user;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  for (const account of [admin, owner])
    await db.put("passwords", await passwordRecord(account.id, password));
  const server = createApp(d, {
    production,
    origin: "http://localhost:8080",
    adminOrigin: "http://localhost:8081",
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const url = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const request = (
    path: string,
    body?: unknown,
    cookie = "",
    surface?: string,
    host?: string,
  ): Promise<Response> =>
    new Promise((resolve, reject) => {
      const req = httpRequest(
        url + path,
        {
          method: body === undefined ? "GET" : "POST",
          headers: {
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
            ...(surface ? { "X-Cafe-Surface": surface } : {}),
            ...(host ? { Host: host } : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () =>
            resolve(
              new Response(Buffer.concat(chunks), {
                status: res.statusCode,
                headers: Object.fromEntries(
                  Object.entries(res.headers)
                    .filter(([, value]) => value !== undefined)
                    .map(([key, value]) => [
                      key,
                      Array.isArray(value)
                        ? value.join(", ")
                        : (value as string),
                    ]),
                ),
              }),
            ),
          );
        },
      );
      req.on("error", reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  return { db, d, admin, owner, request };
}
test("local Admin and main app sign-ins keep independent sessions on the same host", async (t) => {
  const { db, admin, owner, request } = await fixture(t);
  const adminLogin = await request("/admin/auth/request", {
    email: admin.email,
    password,
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.headers.get("set-cookie")!.split(";")[0];
  assert.match(adminCookie, /^cafe_admin_session=/);
  const ownerLogin = await request("/auth/request", {
    email: owner.email,
    password,
  });
  const ownerCookie = ownerLogin.headers.get("set-cookie")!.split(";")[0];
  assert.match(ownerCookie, /^cafe_session=/);
  const both = adminCookie + "; " + ownerCookie;
  assert.equal(
    (await (await request("/bootstrap", undefined, both)).json()).user.id,
    owner.id,
  );
  assert.equal(
    (await (await request("/admin/bootstrap", undefined, both)).json()).user.id,
    admin.id,
  );
  const publicView = await request("/bootstrap", undefined, adminCookie);
  assert.equal((await publicView.json()).user, null);
  assert.equal(publicView.headers.get("set-cookie"), null);
  assert.equal(
    (
      await request(
        "/profile",
        { name: "Admin updated", phone: "" },
        both,
        "admin",
      )
    ).status,
    200,
  );
  assert.equal((await db.get<User>("users", admin.id))!.name, "Admin updated");
  assert.equal((await db.get<User>("users", owner.id))!.name, owner.name);
  const ownerLogout = await request("/auth/logout", {}, both);
  assert.match(ownerLogout.headers.get("set-cookie")!, /^cafe_session=;/);
  assert.equal(
    (await (await request("/admin/bootstrap", undefined, both)).json()).user.id,
    admin.id,
  );
  const ownerAgain = await request("/auth/request", {
    email: owner.email,
    password,
  });
  const current =
    adminCookie + "; " + ownerAgain.headers.get("set-cookie")!.split(";")[0];
  const adminLogout = await request("/auth/logout", {}, current, "admin");
  assert.match(adminLogout.headers.get("set-cookie")!, /^cafe_admin_session=;/);
  assert.equal(
    (await (await request("/bootstrap", undefined, current)).json()).user.id,
    owner.id,
  );
});
test("anonymous local Admin exposes the simulated recovery preview only in explicit loopback demo mode", async (t) => {
  const { admin, request } = await fixture(t);
  assert.equal((await (await request("/admin/bootstrap")).json()).demo, true);
  assert.equal(
    (
      await (
        await request(
          "/admin/bootstrap",
          undefined,
          "",
          undefined,
          "public.example",
        )
      ).json()
    ).demo,
    false,
  );
  const recovery = await request("/admin/auth/forgot-password", {
    email: admin.email,
  });
  const result = await recovery.json();
  assert.equal(recovery.status, 200);
  assert.match(result.developmentEmail.temporaryPassword, /^\d{7}$/);
  const login = await request("/admin/auth/request", {
    email: admin.email,
    password: result.developmentEmail.temporaryPassword,
  });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.role, "admin");
});
test("production keeps its existing cookie behavior and never enables the local Admin recovery preview", async (t) => {
  const { admin, request } = await fixture(t, true);
  assert.equal((await (await request("/admin/bootstrap")).json()).demo, false);
  const recovery = await request("/admin/auth/forgot-password", {
    email: admin.email,
  });
  assert.equal((await recovery.json()).developmentEmail, undefined);
  const login = await request("/admin/auth/request", {
    email: admin.email,
    password,
  });
  assert.match(login.headers.get("set-cookie")!, /^cafe_session=/);
  assert.match(login.headers.get("set-cookie")!, /Secure/);
});
