import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import nodemailer from "nodemailer";
import {
  purchaseReceipt,
  receiptLogo,
  type ReceiptDetails,
} from "../server/purchase-receipt";
import { sendEmail } from "../server/email";
import { Domain, type Job, type Checkout } from "../server/domain";
import { Database } from "./support/database";
import type { Store, User, Voucher, MenuItem } from "../src/types";

const form = {
  quantity: 2,
  amount: 1000,
  month: 12,
  year: new Date().getUTCFullYear() + 1,
  storeId: "demo-cafe",
};
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAAAoCAIAAAC6iKlyAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAb0lEQVRoge3QQQ0AAAyEsFk4/2bnoi9qgIRbiDOZNBppNNJopNFIo5FGI41GGo00Gmk00mik0UijkUYjjUYajTQaaTTSaKTRSKORRiONRhqNNBppNNJopNFIo5FGI41GGo00Gmk00mik0UijkUbPeKH5vG5AjgUTAAAAAElFTkSuQmCC";
async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const db = new Database();
  t.after(() => db.close());
  const d = new Domain(db, true);
  await d.seed();
  const owner = (await db.get<User>("users", "demo-owner"))!;
  const customer = (await db.get<User>("users", "demo-customer-user"))!;
  const store = (await db.get<Store>("stores", form.storeId))!;
  return { db, d, owner, customer, store };
}
const details: ReceiptDetails = {
  store: {
    name: "Gordon & Co",
    address: "12 Example Street",
    phone: "0400000000",
    logo: "",
    currency: "AUD",
  },
  reference: "receipt-123",
  placedAt: Date.UTC(2026, 11, 15, 0),
  customerName: "Alex",
  purchaserEmail: "alex@example.com",
  recipientEmail: "alex@example.com",
  lines: [
    {
      name: "Latte",
      description: "Oat milk",
      quantity: 2,
      unitAmount: 550,
      note: "Extra hot",
    },
    { name: "Toast", quantity: 1, unitAmount: 800 },
  ],
  total: 1350,
  voucherAmount: 500,
  rewardAmount: 550,
  paidAmount: 850,
  payment: "Square · card",
};

test("branded receipts include item details and accurate discounts and payment breakdown with safe HTML and a name fallback", () => {
  const receipt = purchaseReceipt({
    ...details,
    customerName: "Alex <script>alert(1)</script>",
    lines: [
      { ...details.lines[0], note: "<img src=x onerror=bad>" },
      details.lines[1],
    ],
  });
  for (const content of [receipt.message, receipt.html]) {
    for (const expected of [
      "receipt-123",
      "Latte",
      "Oat milk",
      "Toast",
      "Free coffee reward",
      "Paid with vouchers",
      "AUD $19.00",
      "AUD $13.50",
      "AUD $5.00",
      "AUD $8.50",
      "alex@example.com",
    ])
      assert.ok(content.includes(expected), expected);
  }
  assert.match(receipt.html, /Gordon &amp; Co/);
  assert.doesNotMatch(receipt.html, /<script>|<img src=x/);
  assert.match(receipt.html, /&lt;script&gt;/);
  assert.match(receipt.html, /&lt;img/);
  assert.doesNotMatch(receipt.html, /<img /);
  assert.equal(receipt.attachments, undefined);
  assert.match(receipt.message, /Melbourne time/);
});

test("receipt logos are embedded bounded PNGs and invalid or absent logos fall back to the cafe name", async () => {
  const webp = await sharp({
    create: { width: 1000, height: 500, channels: 3, background: "#111" },
  })
    .webp()
    .toBuffer();
  const attachments = await receiptLogo(
    "data:image/webp;base64," + webp.toString("base64"),
  );
  assert.equal(attachments.length, 1);
  assert.equal(attachments[0].contentType, "image/png");
  const image = await sharp(
    Buffer.from(attachments[0].content, "base64"),
  ).metadata();
  assert.ok(image.width! <= 320 && image.height! <= 80);
  const receipt = purchaseReceipt(details, attachments);
  assert.match(receipt.html, /src="cid:cafe-logo"/);
  assert.match(receipt.html, /alt="Gordon &amp; Co"/);
  for (const invalid of [
    "",
    "https://example.com/logo.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "data:image/png;base64,bm90YW5pbWFnZQ==",
  ])
    assert.deepEqual(await receiptLogo(invalid), []);
});

test("owner purchases assign vouchers to the recipient only after success and queue separate owner confirmation and branded receipt exactly once", async (t) => {
  const { db, d, owner, store } = await fixture(t);
  await db.put("stores", { ...store, logo: png });
  const draft = await d.generateDraft(owner, {
    ...form,
    recipientEmail: " Recipient@Example.com ",
  });
  assert.equal(draft.payload.assignedEmail, "recipient@example.com");
  assert.equal((await db.list("users")).length, 2);
  assert.equal((await db.list("jobs")).length, 0);
  const before = new Set((await db.list<Voucher>("vouchers")).map((v) => v.id));
  const checkout = await d.newCheckout(
    owner,
    "vouchers",
    draft.store,
    draft.payload,
    draft.total,
    "owner-recipient",
  );
  const result = await d.fulfill(checkout.id, "cash in store");
  assert.equal(result.assignedEmail, "recipient@example.com");
  const issued = (await db.list<Voucher>("vouchers")).filter(
    (v) => !before.has(v.id),
  );
  assert.equal(issued.length, 2);
  assert.ok(issued.every((v) => v.email === "recipient@example.com"));
  const account = (await db.list<User>("users")).find(
    (u) => u.email === "recipient@example.com",
  )!;
  assert.equal(account.role, "customer");
  const jobs = await db.list<Job>("jobs");
  assert.equal(jobs.length, 2);
  const recipient = jobs.find((j) => j.to === account.email)!,
    confirmation = jobs.find((j) => j.to === owner.email)!;
  assert.match(recipient.html!, /cid:cafe-logo/);
  assert.match(confirmation.html!, /cid:cafe-logo/);
  assert.equal(recipient.attachments?.length, 1);
  assert.equal(confirmation.attachments?.length, 1);
  for (const voucher of issued) {
    assert.ok(recipient.message.includes(voucher.code));
    assert.ok(!confirmation.message.includes(voucher.code));
    assert.ok(!confirmation.html!.includes(voucher.code));
  }
  assert.match(recipient.message, /Valid until/);
  assert.match(confirmation.message, /recipient@example.com/);
  assert.deepEqual(await d.fulfill(checkout.id, "cash in store"), result);
  assert.equal((await db.list("jobs")).length, 2);
  assert.equal((await db.list("users")).length, 3);
});

test("same-address owner receipt is combined; existing recipient accounts are preserved and customers cannot redirect their voucher delivery", async (t) => {
  const { db, d, owner, customer } = await fixture(t);
  for (const recipient of [owner, customer]) {
    const before = await db.list("users");
    const draft = await d.generateDraft(owner, {
      ...form,
      recipientEmail: recipient.email,
    });
    const c = await d.newCheckout(
      owner,
      "vouchers",
      draft.store,
      draft.payload,
      draft.total,
      recipient.id,
    );
    await d.fulfill(c.id, "cash in store");
    assert.deepEqual(await db.list("users"), before);
  }
  const jobs = await db.list<Job>("jobs");
  assert.equal(jobs.filter((j) => j.to === owner.email).length, 2);
  assert.equal(jobs.filter((j) => j.to === customer.email).length, 1);
  const own = await d.generateDraft(customer, {
    ...form,
    recipientEmail: "other@example.com",
    ownerPurchase: true,
  });
  assert.equal(own.payload.assignedEmail, customer.email);
  assert.equal("ownerPurchase" in own.payload, false);
  for (const recipientEmail of [
    "invalid",
    null,
    123,
    "x".repeat(255) + "@example.com",
  ])
    await assert.rejects(d.generateDraft(owner, { ...form, recipientEmail }));
});

test("failed owner confirmation rolls back recipient creation, voucher issuance and all receipt jobs", async (t) => {
  const { db, d, owner } = await fixture(t);
  const draft = await d.generateDraft(owner, {
    ...form,
    recipientEmail: "rollback@example.com",
  });
  const checkout = await d.newCheckout(
    owner,
    "vouchers",
    draft.store,
    draft.payload,
    draft.total,
    "rollback",
  );
  const before = await db.list("vouchers");
  const original = db.put.bind(db);
  db.put = (async (kind: string, value: any) => {
    if (kind === "jobs" && value.to === owner.email)
      throw new Error("Simulated receipt failure");
    return original(kind, value);
  }) as typeof db.put;
  try {
    await assert.rejects(
      d.fulfill(checkout.id, "cash in store"),
      /Simulated receipt failure/,
    );
  } finally {
    db.put = original;
  }
  assert.deepEqual(await db.list("vouchers"), before);
  assert.equal((await db.list("jobs")).length, 0);
  assert.equal(
    (await db.list<User>("users")).some(
      (u) => u.email === "rollback@example.com",
    ),
    false,
  );
  assert.equal(
    (await db.get<Checkout>("checkouts", checkout.id))!.status,
    "pending",
  );
});

test("customer and guest coffee and food orders receive the same receipt layout with authoritative variations and split payment totals", async (t) => {
  const { db, d, customer, store } = await fixture(t);
  await db.put("stores", { ...store, logo: png });
  const menu = await db.list<MenuItem>("menu");
  const coffee = menu.find((item) => item.category === "Coffee")!,
    food = menu.find((item) => item.category === "Food")!;
  const lines = [coffee, food].map((item) => ({
    itemId: item.id,
    quantity: 2,
    selections: { [item.groups[0].id]: item.groups[0].variations[0].id },
    note: "Please pack separately",
  }));
  for (const actor of [
    customer,
    (await d.startGuest("guest-receipt@example.com")).user,
  ]) {
    const draft = await d.orderDraft(
      actor,
      {
        storeId: store.id,
        orderName: "Alex",
        lines,
        useVouchers: !actor.guest,
        useCoffeeReward: !actor.guest,
      },
      "receipt-" + actor.id,
    );
    const order = await d.fulfill(draft.id, "Square · card");
    const job = (await db.list<Job>("jobs")).find(
      (j) => j.type === "email" && j.to === actor.email,
    )!;
    assert.match(job.html!, /PURCHASE CONFIRMED/);
    assert.match(job.html!, /cid:cafe-logo/);
    assert.match(job.message, /Please pack separately/);
    assert.ok(job.message.includes(order.orderNumber));
    assert.ok(job.message.includes(coffee.subcategory));
    assert.ok(job.message.includes(food.subcategory));
    assert.ok(
      job.message.includes((draft.amount / 100).toFixed(2)) ||
        draft.amount === 0,
    );
    assert.equal(job.attachments?.length, 1);
  }
});

test("SMTP and Resend preserve inline logo content IDs without making real email requests", async (t) => {
  const keys = [
    "EMAIL_TRANSPORT",
    "EMAIL_FROM",
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USER",
    "SMTP_PASSWORD",
    "SMTP_FORCE_IPV4",
    "RESEND_API_KEY",
  ] as const;
  const previous = Object.fromEntries(
    keys.map((key) => [key, process.env[key]]),
  );
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  const attachment = (await receiptLogo(png))[0];
  const receipt = purchaseReceipt(details, [attachment]);
  const job = { id: "test-receipt", to: "alex@example.com", ...receipt };
  const transport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
  });
  let raw = "";
  t.mock.method(nodemailer, "createTransport", () => ({
    sendMail: async (message: any) => {
      const result = await transport.sendMail(message);
      raw = result.message.toString();
      return result;
    },
  }));
  Object.assign(process.env, {
    EMAIL_TRANSPORT: "smtp",
    EMAIL_FROM: "receipts@example.com",
    SMTP_HOST: "smtp.example.com",
    SMTP_PORT: "587",
    SMTP_USER: "test",
    SMTP_PASSWORD: "test",
    SMTP_FORCE_IPV4: "0",
  });
  await sendEmail(job);
  assert.match(raw, /Content-ID: <cafe-logo>/);
  assert.match(raw, /Content-Type: image\/png/);
  assert.match(raw, /multipart\/related/);
  Object.assign(process.env, {
    EMAIL_TRANSPORT: "resend",
    RESEND_API_KEY: "test-key",
  });
  let request: any;
  t.mock.method(globalThis, "fetch", async (url: any, options: any) => {
    assert.equal(url, "https://api.resend.com/emails");
    request = JSON.parse(options.body);
    return new Response('{"id":"test"}', { status: 200 });
  });
  await sendEmail(job);
  assert.deepEqual(request.attachments, [
    {
      filename: attachment.filename,
      content: attachment.content,
      content_type: "image/png",
      content_id: "cafe-logo",
    },
  ]);
});
