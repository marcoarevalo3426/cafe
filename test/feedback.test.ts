import { test } from "node:test";
import assert from "node:assert/strict";
import { Database } from "./support/database";
import { Domain, AppError } from "../server/domain";
import { createApp } from "../server/app";
import type { Feedback, Store, User } from "../src/types";
import { navigationItems } from "../src/navigation";

const body = { rating: 4, subject: "Compliment", message: "Friendly service." };
const ids = (feedback: Feedback[]) => feedback.map((item) => item.id).sort();

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const login = await d.localTestingSignIn("marevalo@nepgroup.com");
  const admin = login.user;
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const store = (await db.get<Store>("stores", "demo-cafe"))!;
  const other = await db.put<User>("users", {
    ...owner,
    id: "feedback-owner-two",
    email: "owner-two@example.com",
    storeId: "feedback-cafe-two",
  });
  await db.put("stores", {
    ...store,
    id: other.storeId!,
    ownerId: other.id,
    name: "Second cafe",
  });
  const customer = await db.put<User>("users", {
    id: "feedback-customer",
    email: "customer-feedback@example.com",
    role: "customer",
    name: "Customer",
    phone: "",
    orderNotifications: false,
    announcements: false,
  });
  return {
    db,
    d,
    admin,
    adminToken: login.token,
    owner,
    other,
    store,
    customer,
  };
}

test("customer feedback reaches only the selected cafe owner and the Admin inbox, without email jobs", async (t) => {
  const { db, d, admin, owner, other, customer, store } = await setup(t);
  assert.equal(
    (await db.list<any>("orders")).filter(
      (order) => order.userId === customer.id,
    ).length,
    0,
  );
  const beforeJobs = await db.list("jobs");
  const first = await d.sendFeedback(customer, {
    ...body,
    storeId: store.id,
    userId: other.id,
    email: other.email,
    senderRole: "owner",
    ownerDeletedAt: 1,
  });
  const second = await d.sendFeedback(customer, {
    ...body,
    storeId: other.storeId,
  });
  assert.equal(first.userId, customer.id);
  assert.equal(first.email, customer.email);
  assert.equal(first.senderRole, "customer");
  assert.equal(first.storeName, store.name);
  assert.equal(first.ownerDeletedAt, undefined);
  assert.deepEqual(ids(await d.feedbackInbox(owner)), [first.id]);
  assert.deepEqual(ids(await d.feedbackInbox(other)), [second.id]);
  assert.deepEqual(
    ids(await d.feedbackInbox(admin)),
    [first.id, second.id].sort(),
  );
  assert.deepEqual(ids((await d.bootstrap(owner)).feedback!), [first.id]);
  assert.equal((await d.bootstrap(customer)).feedback, undefined);
  assert.equal((await d.bootstrap(null)).feedback, undefined);
  assert.deepEqual(await db.list("jobs"), beforeJobs);
});

test("owner feedback goes to Admin only, including feedback from an owner with no cafe", async (t) => {
  const { db, d, admin, owner, other } = await setup(t);
  const first = await d.sendFeedback(owner, body);
  const second = await d.sendFeedback(other, body);
  const third = await d.sendFeedback({ ...owner, storeId: undefined }, body);
  assert.equal(first.senderRole, "owner");
  assert.equal(first.storeId, owner.storeId);
  assert.equal(third.storeId, undefined);
  assert.equal((await d.feedbackInbox(owner)).length, 0);
  assert.equal((await d.feedbackInbox(other)).length, 0);
  assert.deepEqual(
    ids(await d.feedbackInbox(admin)),
    [first.id, second.id, third.id].sort(),
  );
  await assert.rejects(
    d.sendFeedback(owner, { ...body, storeId: other.storeId }),
    (e: AppError) => e.status === 403,
  );
  await assert.rejects(
    d.sendFeedback(admin, body),
    (e: AppError) => e.status === 403,
  );
  const guest = await d.startGuest("guest-feedback@example.com");
  await assert.rejects(
    d.sendFeedback(guest.user, { ...body, storeId: owner.storeId }),
    (e: AppError) => e.status === 403,
  );
  assert.equal((await db.list("feedback")).length, 3);
});

test("deleting feedback removes only that inbox copy and rejects customer and cross-cafe deletions", async (t) => {
  const { db, d, admin, owner, other, customer } = await setup(t);
  const first = await d.sendFeedback(customer, {
    ...body,
    storeId: owner.storeId,
  });
  const second = await d.sendFeedback(customer, {
    ...body,
    storeId: owner.storeId,
  });
  await assert.rejects(
    d.deleteFeedback(customer, first.id),
    (e: AppError) => e.status === 403,
  );
  await assert.rejects(
    d.deleteFeedback(other, first.id),
    (e: AppError) => e.status === 404,
  );
  await d.deleteFeedback(owner, first.id);
  assert.deepEqual(ids(await d.feedbackInbox(owner)), [second.id]);
  assert.deepEqual(
    ids(await d.feedbackInbox(admin)),
    [first.id, second.id].sort(),
  );
  await d.deleteFeedback(admin, second.id);
  assert.deepEqual(ids(await d.feedbackInbox(owner)), [second.id]);
  assert.deepEqual(ids(await d.feedbackInbox(admin)), [first.id]);
  const deleted = await db.get<Feedback>("feedback", first.id);
  await d.deleteFeedback(owner, first.id);
  assert.deepEqual(await db.get("feedback", first.id), deleted);
  assert((await db.get<Feedback>("feedback", second.id))!.adminDeletedAt);
  assert.equal(
    (await db.get<Feedback>("feedback", second.id))!.ownerDeletedAt,
    undefined,
  );
});

test("legacy feedback stays Admin-only and cafe ownership transfers move access to the new owner", async (t) => {
  const { db, d, admin, owner, other, customer, store } = await setup(t);
  const legacy: Feedback = {
    id: "legacy-feedback",
    userId: customer.id,
    email: customer.email,
    ...body,
    createdAt: 1,
  };
  await db.put("feedback", legacy);
  const current = await d.sendFeedback(customer, {
    ...body,
    storeId: store.id,
  });
  assert.deepEqual(ids(await d.feedbackInbox(owner)), [current.id]);
  assert.deepEqual(
    ids(await d.feedbackInbox(admin)),
    [current.id, legacy.id].sort(),
  );
  await assert.rejects(
    d.deleteFeedback(owner, legacy.id),
    (e: AppError) => e.status === 404,
  );
  await db.put("stores", { ...store, ownerId: other.id });
  const newOwner = await db.put("users", { ...other, storeId: store.id });
  assert.deepEqual(await d.feedbackInbox(owner), []);
  assert.deepEqual(ids(await d.feedbackInbox(newOwner)), [current.id]);
  await assert.rejects(
    d.deleteFeedback(owner, current.id),
    (e: AppError) => e.status === 404,
  );
});

test("invalid feedback is rejected without partial writes and owner navigation uses Feedback", async (t) => {
  const { db, d, customer, owner } = await setup(t);
  for (const invalid of [
    { storeId: "" },
    { storeId: "missing-cafe" },
    { rating: 0 },
    { rating: 1.5 },
    { subject: "" },
    { message: " " },
    { message: "x".repeat(4001) },
  ]) {
    await assert.rejects(
      d.sendFeedback(customer, { ...body, storeId: owner.storeId, ...invalid }),
    );
  }
  assert.equal((await db.list("feedback")).length, 0);
  assert(navigationItems({ user: owner, vouchers: [] }).includes("Feedback"));
  assert(
    !navigationItems({ user: owner, vouchers: [] }).includes("Send feedback"),
  );
  assert(
    navigationItems({ user: customer, vouchers: [] }).includes("Send feedback"),
  );
});

test("HTTP feedback submission and deletion enforce account roles and cafe inbox isolation", async (t) => {
  const { db, d, adminToken, owner, other, customer } = await setup(t);
  const ownerLogin = (await d.localExistingSignIn(owner.email))!;
  const otherLogin = (await d.localExistingSignIn(other.email))!;
  const customerLogin = (await d.localExistingSignIn(customer.email))!;
  const guest = await d.startGuest("http-guest-feedback@example.com");
  const server = createApp(d).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.on("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  const post = (path: string, value: unknown, token: string) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(value),
    });
  const inbox = async (token: string) =>
    (
      await (
        await fetch(
          base + (token === adminToken ? "/admin/bootstrap" : "/bootstrap"),
          {
            headers: { Authorization: `Bearer ${token}` },
          },
        )
      ).json()
    ).feedback;
  assert.equal(
    (
      await post(
        "/feedback",
        { ...body, storeId: other.storeId },
        customerLogin.token,
      )
    ).status,
    200,
  );
  const feedback = (await db.list<Feedback>("feedback"))[0];
  assert.deepEqual(await inbox(ownerLogin.token), []);
  assert.equal((await inbox(otherLogin.token)).length, 1);
  assert.equal((await inbox(adminToken)).length, 1);
  assert.equal((await post("/feedback", body, ownerLogin.token)).status, 200);
  assert.equal((await inbox(adminToken)).length, 2);
  for (const token of ["invalid", guest.token])
    assert.equal(
      (await post("/feedback", { ...body, storeId: owner.storeId }, token))
        .status,
      401,
    );
  assert.equal(
    (await post("/feedback/delete", { id: feedback.id }, ownerLogin.token))
      .status,
    404,
  );
  assert.equal(
    (await post("/feedback/delete", { id: feedback.id }, customerLogin.token))
      .status,
    403,
  );
  assert.equal(
    (await post("/feedback/delete", { id: feedback.id }, otherLogin.token))
      .status,
    200,
  );
  assert.equal((await inbox(otherLogin.token)).length, 0);
  assert.equal((await inbox(adminToken)).length, 2);
});
