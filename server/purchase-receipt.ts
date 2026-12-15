import type { Store } from "../src/types";
import { money } from "../src/types";

export interface EmailAttachment {
  filename: string;
  content: string;
  contentType: string;
  cid: string;
}
export interface ReceiptDetails {
  store: Pick<Store, "name" | "address" | "phone" | "logo" | "currency">;
  reference: string;
  placedAt: number;
  customerName?: string;
  purchaserEmail: string;
  recipientEmail: string;
  lines: {
    name: string;
    description?: string;
    note?: string;
    quantity: number;
    unitAmount: number;
  }[];
  total: number;
  voucherAmount: number;
  rewardAmount: number;
  paidAmount: number;
  payment: string;
  vouchers?: { code: string; balance: number; expiresAt: number }[];
  ownerConfirmation?: boolean;
}
const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!,
  );

// Embed a small PNG snapshot rather than relying on remote images or data-URI support in email clients.
export async function receiptLogo(logo: string): Promise<EmailAttachment[]> {
  if (
    logo.length >= 180000 ||
    !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)
  )
    return [];
  try {
    const { default: sharp } = await import("sharp");
    const image = await sharp(Buffer.from(logo.split(",")[1], "base64"), {
      limitInputPixels: 16000000,
    })
      .rotate()
      .resize({
        width: 320,
        height: 80,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
    return [
      {
        filename: "cafe-logo.png",
        content: image.toString("base64"),
        contentType: "image/png",
        cid: "cafe-logo",
      },
    ];
  } catch {
    return [];
  }
}

export function purchaseReceipt(
  details: ReceiptDetails,
  attachments: EmailAttachment[] = [],
) {
  const { store, vouchers = [], ownerConfirmation = false } = details;
  const cash = details.payment.toLowerCase().includes("cash");
  const amount = (value: number) =>
    `${store.currency.toUpperCase()} ${money(value, store.currency)}`;
  const date = new Date(details.placedAt).toLocaleString("en-AU", {
    timeZone: "Australia/Melbourne",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const expiry = (value: number) =>
    new Date(value - 1).toLocaleDateString("en-AU", {
      timeZone: "UTC",
      dateStyle: "medium",
    });
  const title = ownerConfirmation
    ? "Voucher purchase confirmed"
    : "Thank you for your purchase";
  const intro = ownerConfirmation
    ? `Your voucher purchase is complete. The vouchers are assigned to ${details.recipientEmail}, and their receipt has been queued for delivery.`
    : vouchers.length
      ? `Your vouchers for ${store.name} are ready. They are assigned to ${details.recipientEmail} and can only be used at this cafe.`
      : "Your order has been placed. Your order will be ready shortly. Thank you.";
  const subtotal = details.lines.reduce(
    (sum, line) => sum + line.quantity * line.unitAmount,
    0,
  );
  const breakdown: [string, string][] = [
    ["Subtotal", amount(subtotal)],
    ...(details.rewardAmount
      ? [
          ["Free coffee reward", `−${amount(details.rewardAmount)}`] as [
            string,
            string,
          ],
        ]
      : []),
    ["Total", amount(details.total)],
    ...(details.voucherAmount
      ? [
          ["Paid with vouchers", amount(details.voucherAmount)] as [
            string,
            string,
          ],
        ]
      : []),
    ...(details.paidAmount > 0
      ? [
          [
            cash ? "Paid in store" : "Paid by card / wallet",
            amount(details.paidAmount),
          ] as [string, string],
        ]
      : []),
  ];
  const customer = details.customerName?.trim();
  const linesText = details.lines
    .map(
      (line) =>
        `${line.quantity} × ${line.name}${line.description ? ` — ${line.description}` : ""}\n  ${amount(line.unitAmount)} each · ${amount(line.quantity * line.unitAmount)}${line.note ? `\n  Note: ${line.note}` : ""}`,
    )
    .join("\n");
  // Voucher codes are bearer credit. Keep them only in the recipient's receipt, never an owner's separate confirmation.
  const voucherText =
    !ownerConfirmation && vouchers.length
      ? `\n\nYOUR VOUCHERS\n${vouchers.map((voucher) => `${voucher.code} · ${amount(voucher.balance)} · Valid until ${expiry(voucher.expiresAt)}`).join("\n")}\nKeep these codes private. Anyone with a code can spend its balance.`
      : "";
  const message = `${store.name}\n${store.address ? store.address + "\n" : ""}${store.phone ? store.phone + "\n" : ""}\n${title}\n\n${intro}\n\nReceipt #${details.reference}\nPlaced: ${date} (Melbourne time)\n${customer ? `Order name: ${customer}\n` : ""}Purchaser: ${details.purchaserEmail}\n${vouchers.length ? "Voucher recipient" : "Receipt email"}: ${details.recipientEmail}\n\n${linesText}\n\n${breakdown.map(([label, value]) => `${label}: ${value}`).join("\n")}\nPayment method: ${details.payment}${voucherText}\n\nThank you for supporting ${store.name}.\nPlease keep this receipt for your records.`;
  const text = escapeHtml;
  const row = (label: string, value: string, strong = false) =>
    `<tr><td style="padding:${strong ? "16" : "7"}px 0;${strong ? "border-top:1px solid #dedbd5;font-weight:700;font-size:20px;" : "color:#555;font-size:14px;"}">${text(label)}</td><td align="right" style="padding:7px 0;white-space:nowrap;${strong ? "border-top:1px solid #dedbd5;font-weight:700;font-size:20px;" : "font-size:14px;"}">${text(value)}</td></tr>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${text(title)}</title></head>
<body style="margin:0;padding:0;background:#f5f2ed;color:#171717;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f2ed;"><tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border:1px solid #e8e3da;border-radius:16px;">
<tr><td style="padding:32px;text-align:center;border-bottom:1px solid #eee;">${attachments.length ? `<img src="cid:cafe-logo" alt="${text(store.name)}" style="display:block;max-width:240px;max-height:80px;width:auto;height:auto;margin:0 auto 12px;">` : ""}<div style="font-size:${attachments.length ? "18" : "28"}px;font-weight:700;">${text(store.name)}</div>${store.address ? `<p style="margin:10px 0 0;font-size:12px;line-height:20px;color:#666;">${text(store.address)}</p>` : ""}${store.phone ? `<p style="margin:4px 0 0;font-size:12px;color:#666;">${text(store.phone)}</p>` : ""}</td></tr>
<tr><td style="padding:32px;"><div style="font-size:11px;letter-spacing:2px;font-weight:700;color:#76634d;">PURCHASE CONFIRMED</div><h1 style="margin:12px 0 16px;font-size:28px;line-height:35px;">${text(title)}</h1><p style="margin:0 0 24px;font-size:15px;line-height:25px;color:#555;">${text(intro)}</p>
<div style="padding:18px;background:#f8f6f2;border-radius:10px;font-size:13px;line-height:23px;word-break:break-word;"><strong>Receipt #${text(details.reference)}</strong><br>${text(date)} · Melbourne time${customer ? `<br>Order name: ${text(customer)}` : ""}<br>Purchaser: ${text(details.purchaserEmail)}<br>${vouchers.length ? "Voucher recipient" : "Receipt email"}: ${text(details.recipientEmail)}</div>
<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:24px;border-collapse:collapse;"><thead><tr><th align="left" style="padding:12px 0;font-size:11px;color:#777;border-bottom:1px solid #ddd;">ITEM</th><th align="right" style="padding:12px 0;font-size:11px;color:#777;border-bottom:1px solid #ddd;">AMOUNT</th></tr></thead><tbody>${details.lines.map((line) => `<tr><td style="padding:16px 8px 16px 0;border-bottom:1px solid #eee;font-size:15px;line-height:23px;"><strong>${line.quantity} × ${text(line.name)}</strong>${line.description ? `<br><span style="font-size:13px;color:#666;">${text(line.description)}</span>` : ""}<br><span style="font-size:12px;color:#777;">${text(amount(line.unitAmount))} each</span>${line.note ? `<br><span style="font-size:12px;color:#666;">Note: ${text(line.note)}</span>` : ""}</td><td align="right" style="padding:16px 0;border-bottom:1px solid #eee;font-size:15px;white-space:nowrap;vertical-align:top;">${text(amount(line.quantity * line.unitAmount))}</td></tr>`).join("")}</tbody></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px;">${breakdown.map(([label, value]) => row(label, value, label === "Total")).join("")}</table><p style="margin:12px 0 0;font-size:12px;color:#777;">Payment method: ${text(details.payment)}</p>
${!ownerConfirmation && vouchers.length ? `<div style="margin-top:28px;padding:20px;background:#f8f6f2;border-radius:10px;"><h2 style="margin:0 0 14px;font-size:18px;">Your vouchers</h2>${vouchers.map((voucher) => `<p style="margin:0 0 14px;font-size:13px;line-height:22px;"><strong style="font-family:monospace;font-size:22px;letter-spacing:2px;">${text(voucher.code)}</strong><br>${text(amount(voucher.balance))} · Valid until ${text(expiry(voucher.expiresAt))}</p>`).join("")}<p style="margin:0;font-size:12px;line-height:20px;color:#666;">Keep these codes private. Anyone with a code can spend its balance.</p></div>` : ""}
</td></tr><tr><td style="padding:24px 32px;background:#111;color:#fff;border-radius:0 0 16px 16px;text-align:center;font-size:14px;line-height:23px;">Thank you for supporting ${text(store.name)}.</td></tr></table><p style="margin:20px 0 0;font-size:11px;color:#887e70;">Please keep this receipt for your records.</p></td></tr></table></body></html>`;
  return {
    subject: ownerConfirmation
      ? `${store.name} — Voucher purchase confirmed`
      : vouchers.length
        ? "Your Café voucher receipt"
        : "Your Café order receipt",
    message,
    html,
    ...(attachments.length ? { attachments } : {}),
  };
}
