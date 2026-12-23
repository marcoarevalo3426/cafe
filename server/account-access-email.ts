import { APP_NAME } from "../src/brand";
import { APP_LOGO } from "../src/brand-logo";
import type { EmailAttachment } from "./purchase-receipt";
const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function accountLinks(appUrl: string, token?: string) {
  const url = new URL(appUrl);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("Invalid app URL.");
  url.search = "";
  url.hash = "";
  if (token) url.hash = "verify-business=" + encodeURIComponent(token);
  else url.searchParams.set("signin", "1");
  return url.toString();
}
interface AccountAccessDetails {
  name: string;
  email: string;
  password: string;
  appUrl: string;
  verificationUrl?: string;
  shopName?: string;
  shopAddress?: string;
  reset?: boolean;
}
interface AccountAccessMessage {
  subject: string;
  message: string;
  html: string;
  attachments?: EmailAttachment[];
}
function registrationConfirmation(
  details: AccountAccessDetails,
  activationUrl: string,
): AccountAccessMessage {
  const subject = `Thank you for registering with ${APP_NAME}`;
  const business = [
    ["Shop name", details.shopName || "Your business"],
    ["Shop address", details.shopAddress || "Not provided"],
    ["Owner name", details.name],
    ["Email address", details.email],
  ];
  const rows = business
    .map(
      ([label, value]) =>
        `<tr><td style="padding:12px 0;border-bottom:1px solid #eee;vertical-align:top;width:120px;font-size:13px;color:#666;">${escape(label)}</td><td style="padding:12px 0 12px 16px;border-bottom:1px solid #eee;font-size:14px;line-height:22px;font-weight:600;overflow-wrap:anywhere;white-space:pre-line;">${escape(value)}</td></tr>`,
    )
    .join("");
  return {
    subject,
    message: `Hi ${details.name || "there"},\n\nThank you for registering ${details.shopName || "your business"} with ${APP_NAME}. We're delighted to welcome your business.\n\nActivate your email address before you can sign in. Click the activation link below to verify your email address.\n\nYOUR BUSINESS DETAILS\n${business.map(([label, value]) => `${label}: ${value}`).join("\n")}\n\nYOUR SIGN-IN DETAILS\nEmail address: ${details.email}\nTemporary password: ${details.password}\n\nActivate email address: ${activationUrl}\n\nOnce your email is verified, we'll take you to the Sign in page after a 10-second countdown. Sign in using your email address and the temporary password above.\n\nThis activation link expires in 24 hours and can only be used once. After signing in, update your temporary password in Profile → Password. Keep your sign-in details private.\n\nWe look forward to helping you manage orders, build your menu, share vouchers and reward your regulars.\n\nThe ${APP_NAME} team`,
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:0;background:#e8e8e8;color:#111;font-family:Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your business registration is confirmed. Activate your email address to get started.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:36px 16px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #d9d9d9;border-radius:12px;">
<tr><td align="center" style="padding:32px 28px 24px;border-bottom:1px solid #eee;"><img src="cid:my-local-cafe-logo" alt="${escape(APP_NAME)} logo" width="88" height="88" style="display:block;width:88px;height:88px;margin:0 auto 16px;"><p style="margin:0;font-size:22px;font-weight:700;">${escape(APP_NAME)}</p></td></tr>
<tr><td style="padding:32px 28px;">
<p style="margin:0 0 14px;font-size:11px;font-weight:700;letter-spacing:2px;color:#666;">WELCOME TO YOUR NEXT CHAPTER</p>
<h1 style="font-size:27px;line-height:34px;margin:0 0 20px;">Thank you for registering your business</h1>
<p style="font-size:15px;line-height:25px;margin:0 0 14px;">Hi ${escape(details.name || "there")},</p>
<p style="font-size:15px;line-height:25px;margin:0 0 20px;">Thank you for registering <strong>${escape(details.shopName || "your business")}</strong> with ${escape(APP_NAME)}. We're delighted to welcome you.</p>
<p style="font-size:15px;line-height:25px;margin:0 0 24px;"><strong>Activate your email address before you can sign in.</strong> Click the button below to confirm that this email address belongs to you.</p>
<h2 style="font-size:17px;margin:0 0 8px;">Your business details</h2>
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">${rows}</table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:24px;"><tr><td style="padding:20px;background:#f4f4f4;border-radius:8px;">
<p style="margin:0 0 12px;font-size:12px;font-weight:700;letter-spacing:1px;">YOUR TEMPORARY PASSWORD</p>
<p style="margin:0;font-family:'Courier New',monospace;font-size:25px;font-weight:700;letter-spacing:3px;">${escape(details.password)}</p>
<p style="margin:14px 0 0;font-size:13px;line-height:21px;color:#555;">After activation, sign in with your email address and this password. You can change it in Profile → Password.</p>
</td></tr></table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:28px 0 20px;"><a href="${escape(activationUrl)}" style="display:inline-block;background:#000;color:#fff;border:1px solid #000;border-radius:8px;padding:16px 24px;font-size:16px;line-height:22px;font-weight:700;text-decoration:none;">Activate email address</a></td></tr></table>
<p style="margin:0 0 16px;font-size:13px;line-height:22px;color:#555;">You'll see a confirmation that your email has been verified, followed by a 10-second countdown to the Sign in page.</p>
<p style="margin:0 0 8px;font-size:12px;line-height:20px;color:#666;">If the button doesn't work, click or copy this activation link:</p>
<p style="margin:0 0 24px;font-size:12px;line-height:20px;word-break:break-all;"><a href="${escape(activationUrl)}" style="color:#000;text-decoration:underline;">${escape(activationUrl)}</a></p>
<p style="margin:0;padding-top:20px;border-top:1px solid #eee;font-size:12px;line-height:20px;color:#666;">This link expires in 24 hours and can only be used once. Keep your temporary password private. If you didn't register this business, contact us before activating the account.</p>
<p style="margin:24px 0 0;font-size:14px;line-height:23px;">We look forward to helping you manage orders, build your menu, share vouchers and reward your regulars.<br><br><strong>The ${escape(APP_NAME)} team</strong></p>
</td></tr></table></td></tr></table></body></html>`,
    attachments: [
      {
        filename: "my-local-cafe-logo.png",
        content: APP_LOGO.split(",")[1],
        contentType: "image/png",
        cid: "my-local-cafe-logo",
      },
    ],
  };
}
export function accountAccessEmail(
  details: AccountAccessDetails,
): AccountAccessMessage {
  if (details.verificationUrl)
    return registrationConfirmation(details, details.verificationUrl);
  const title = details.reset
    ? "Your password has been reset"
    : "Your customer account is ready";
  const intro = details.reset
    ? "Admin has reset your account password. Your previous password and sign-in sessions no longer work."
    : `Welcome to ${APP_NAME}. An account has been created for your cafe vouchers.`;
  const url = accountLinks(details.appUrl);
  const action = "Sign in";
  const footer =
    "Sign in using this temporary password and update it in Profile → Password. If you did not expect this email, contact the cafe or Admin.";
  return {
    subject: title,
    message: `Hi ${details.name || "there"},\n\n${intro}\n\nEmail address: ${details.email}\nTemporary password: ${details.password}\n\n${action}: ${url}\n\n${footer}\n\nThe ${APP_NAME} team`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f3f3f3;font-family:Arial,sans-serif;color:#202020"><table role="presentation" width="100%"><tr><td align="center" style="padding:36px 16px"><table role="presentation" width="100%" style="max-width:540px"><tr><td style="font-size:24px;font-weight:bold;padding:0 12px 24px">${escape(APP_NAME)}</td></tr><tr><td style="background:white;border:1px solid #ddd;border-radius:16px;padding:32px"><h1 style="font-size:26px;margin:0 0 20px">${escape(title)}</h1><p style="line-height:24px">Hi ${escape(details.name || "there")},</p><p style="line-height:24px">${escape(intro)}</p><div style="background:#f6f6f6;border-radius:10px;padding:20px;margin:24px 0"><p style="margin:0 0 12px;line-height:24px"><strong>Email address</strong><br>${escape(details.email)}</p><p style="margin:0;line-height:24px"><strong>Temporary password</strong><br><span style="font-family:monospace;font-size:23px;letter-spacing:2px">${escape(details.password)}</span></p></div><p style="text-align:center;margin:28px 0"><a href="${escape(url)}" style="display:inline-block;background:black;color:white;border-radius:8px;padding:15px 24px;text-decoration:none;font-weight:bold">${action}</a></p><p style="font-size:13px;color:#666;line-height:21px">${escape(footer)}</p><p style="font-size:12px;color:#777;line-height:20px">Keep your temporary password private. Never share your sign-in details.</p></td></tr></table></td></tr></table></body></html>`,
  };
}
