import { APP_NAME } from "../src/brand";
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
export function accountAccessEmail(details: {
  name: string;
  email: string;
  password: string;
  appUrl: string;
  verificationUrl?: string;
  shopName?: string;
  reset?: boolean;
}) {
  const title = details.verificationUrl
    ? "Verify your business email address"
    : details.reset
      ? "Your password has been reset"
      : "Your customer account is ready";
  const intro = details.verificationUrl
    ? `Thank you for registering ${details.shopName || "your business"} with ${APP_NAME}. Verify your email address before signing in.`
    : details.reset
      ? "Admin has reset your account password. Your previous password and sign-in sessions no longer work."
      : `Welcome to ${APP_NAME}. An account has been created for your cafe vouchers.`;
  const url = details.verificationUrl || accountLinks(details.appUrl);
  const action = details.verificationUrl ? "Verify email address" : "Sign in";
  const footer = details.verificationUrl
    ? "This verification link expires in 24 hours and can only be used once. After verification, sign in using the temporary password above and update it in Profile → Password."
    : "Sign in using this temporary password and update it in Profile → Password. If you did not expect this email, contact the cafe or Admin.";
  return {
    subject: title,
    message: `Hi ${details.name || "there"},\n\n${intro}\n\nEmail address: ${details.email}\nTemporary password: ${details.password}\n\n${action}: ${url}\n\n${footer}\n\nThe ${APP_NAME} team`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f3f3f3;font-family:Arial,sans-serif;color:#202020"><table role="presentation" width="100%"><tr><td align="center" style="padding:36px 16px"><table role="presentation" width="100%" style="max-width:540px"><tr><td style="font-size:24px;font-weight:bold;padding:0 12px 24px">${escape(APP_NAME)}</td></tr><tr><td style="background:white;border:1px solid #ddd;border-radius:16px;padding:32px"><h1 style="font-size:26px;margin:0 0 20px">${escape(title)}</h1><p style="line-height:24px">Hi ${escape(details.name || "there")},</p><p style="line-height:24px">${escape(intro)}</p><div style="background:#f6f6f6;border-radius:10px;padding:20px;margin:24px 0"><p style="margin:0 0 12px;line-height:24px"><strong>Email address</strong><br>${escape(details.email)}</p><p style="margin:0;line-height:24px"><strong>Temporary password</strong><br><span style="font-family:monospace;font-size:23px;letter-spacing:2px">${escape(details.password)}</span></p></div><p style="text-align:center;margin:28px 0"><a href="${escape(url)}" style="display:inline-block;background:black;color:white;border-radius:8px;padding:15px 24px;text-decoration:none;font-weight:bold">${action}</a></p><p style="font-size:13px;color:#666;line-height:21px">${escape(footer)}</p><p style="font-size:12px;color:#777;line-height:20px">Keep your temporary password private. Never share your sign-in details.</p></td></tr></table></td></tr></table></body></html>`,
  };
}
