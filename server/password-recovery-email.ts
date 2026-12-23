import { accountLinks } from "./account-access-email";
import { PASSWORD_RECOVERY_MINUTES } from "../src/password-recovery";
const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function passwordRecoveryEmail(details: {
  name: string;
  email: string;
  password: string;
  appUrl: string;
  verificationUrl?: string;
}) {
  const signInUrl = accountLinks(details.appUrl);
  const verification = details.verificationUrl
    ? `Your business email still needs verification. Verify it before signing in: ${details.verificationUrl}\n\n`
    : "";
  const expiry = `This temporary password expires in ${PASSWORD_RECOVERY_MINUTES} minutes. After signing in, change it in Profile > Password.`;
  const note =
    "If you did not request this, ignore this email. Your current password keeps working until the temporary password is used.";
  return {
    signInUrl,
    subject: "Your temporary My Local Cafe password",
    message: `Hi ${details.name || "there"},\n\nHere is your seven-digit temporary password for My Local Cafe.\n\nEmail address: ${details.email}\nTemporary password: ${details.password}\n\n${expiry}\n\n${verification}Sign in to My Local Cafe: ${signInUrl}\n\n${note}\n\nThe My Local Cafe team`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f3f3f3;color:#202020;font-family:Arial,sans-serif"><table role="presentation" width="100%"><tr><td align="center" style="padding:36px 16px"><table role="presentation" width="100%" style="max-width:540px"><tr><td style="font-size:24px;font-weight:bold;padding:0 12px 24px">My Local Cafe</td></tr><tr><td style="background:#fff;border:1px solid #ddd;border-radius:16px;padding:32px"><h1 style="font-size:26px;margin:0 0 20px">Let's get you back in</h1><p style="line-height:24px">Hi ${escape(details.name || "there")},</p><p style="line-height:24px">Use this seven-digit temporary password to sign in to My Local Cafe.</p><div style="background:#f6f6f6;border-radius:10px;padding:20px;text-align:center;margin:24px 0"><p style="font-size:13px;color:#666;margin:0 0 12px">TEMPORARY PASSWORD</p><p style="font-family:monospace;font-size:32px;font-weight:bold;letter-spacing:6px;margin:0">${escape(details.password)}</p></div><p style="line-height:22px"><strong>Email address:</strong> ${escape(details.email)}</p><p style="font-size:13px;color:#666;line-height:21px">${expiry}</p>${details.verificationUrl ? `<p style="line-height:22px">Your business email still needs verification. <a href="${escape(details.verificationUrl)}" style="color:#000;font-weight:bold">Verify your email address</a> before signing in.</p>` : ""}<p style="text-align:center;margin:28px 0"><a href="${escape(signInUrl)}" style="display:inline-block;background:#000;color:#fff;border-radius:8px;padding:15px 24px;text-decoration:none;font-weight:bold">Sign in to My Local Cafe</a></p><p style="font-size:12px;color:#777;line-height:20px">${note}</p></td></tr></table></td></tr></table></body></html>`,
  };
}
