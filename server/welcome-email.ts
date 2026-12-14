import { APP_NAME } from "../src/brand";

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!,
  );

export function welcomeEmail(
  customer: { name?: string; email: string },
  appUrl: string,
) {
  const url = new URL(appUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    (url.protocol !== "https:" && !(local && url.protocol === "http:"))
  )
    throw new Error(
      "Welcome email requires an HTTPS app URL or local development URL.",
    );
  url.search = "";
  url.hash = "";
  url.searchParams.set("signin", "1");
  const signInUrl = url.toString();
  const name = customer.name?.trim() || "there";
  const address = escapeHtml(customer.email),
    greeting = escapeHtml(name),
    link = escapeHtml(signInUrl);
  const rewards =
    "Earn coffee stamps with eligible purchases towards a free coffee. Your cafe sets the target: buy 5 coffees and get 1 free by default.";
  return {
    subject: `Welcome to ${APP_NAME}`,
    message: `Hi ${name},\n\nWelcome to ${APP_NAME} — your cafe app for little moments worth looking forward to. Your customer account is ready, and your recent purchases are saved in one place.\n\nYOUR SIGN-IN DETAILS\nEmail address: ${customer.email}\nPassword: Use the password you just created.\nSign in: ${signInUrl}\n\nWe never include your password in emails. Keep it private.\n\nMORE GOOD THINGS WITH YOUR CAFE APP\n- Buy vouchers as a gift — a thoughtful coffee treat for someone special.\n- Share vouchers with a friend or colleagues and make their day.\n- ${rewards}\n\nThanks for joining us. We look forward to your next coffee!\n\nThe ${APP_NAME} team\n\nIf you didn't create this account, contact the cafe for help.`,
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Welcome to ${APP_NAME}</title></head>
<body style="margin:0;padding:0;background:#f5f2ed;color:#171717;font-family:Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your account is ready. Sign in and make your next coffee moment a good one.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f2ed;"><tr><td align="center" style="padding:36px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
<tr><td style="padding:28px 32px;background:#111;color:#fff;border-radius:16px 16px 0 0;font-size:22px;font-weight:700;">${APP_NAME}<p style="margin:8px 0 0;font-size:11px;letter-spacing:2px;font-weight:400;color:#d2c7b8;">GOOD COFFEE. GOOD COMPANY.</p></td></tr>
<tr><td style="padding:36px 32px;background:#fff;">
<p style="margin:0 0 12px;color:#786047;font-size:11px;font-weight:700;letter-spacing:2px;">WELCOME TO YOUR CAFE COMMUNITY</p>
<h1 style="margin:0 0 20px;font-size:30px;line-height:37px;letter-spacing:-.8px;">Your next great coffee<br>starts here.</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:26px;color:#555;">Hi ${greeting},<br>Welcome to ${APP_NAME}. Your customer account is ready, and your recent purchases are saved in one place. We're happy to have you with us.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:24px;background:#f8f6f2;border:1px solid #e7e1d8;border-radius:12px;">
<p style="margin:0 0 18px;font-size:12px;letter-spacing:1px;font-weight:700;">YOUR SIGN-IN DETAILS</p>
<p style="margin:0 0 5px;font-size:12px;color:#777;">Email address</p><p style="margin:0 0 18px;font-size:16px;line-height:24px;font-weight:700;word-break:break-all;">${address}</p>
<p style="margin:0 0 5px;font-size:12px;color:#777;">Password</p><p style="margin:0;font-size:15px;line-height:24px;">Use the password you just created.</p>
</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:26px 0 12px;"><a href="${link}" style="display:inline-block;background:#000;color:#fff;padding:16px 32px;border-radius:8px;font-size:16px;font-weight:700;text-decoration:none;">Sign in to your cafe app</a></td></tr></table>
<p style="margin:8px 0 24px;text-align:center;font-size:12px;line-height:20px;color:#777;">We never include your password in emails. Keep it private.</p>
<p style="margin:0;font-size:13px;line-height:21px;color:#666;">Button not working? Open this link:<br><a href="${link}" style="color:#171717;word-break:break-all;">${link}</a></p>
</td></tr>
<tr><td style="padding:28px 32px;background:#ede7dc;border-top:1px solid #e0d8ca;">
<h2 style="margin:0 0 22px;font-size:21px;line-height:28px;">More good things to look forward to</h2>
<p style="margin:0 0 6px;font-size:15px;font-weight:700;">A gift they'll love</p><p style="margin:0 0 20px;font-size:14px;line-height:23px;color:#574f45;">Buy vouchers as a gift and treat someone special to their next cafe visit.</p>
<p style="margin:0 0 6px;font-size:15px;font-weight:700;">Share a little happiness</p><p style="margin:0 0 20px;font-size:14px;line-height:23px;color:#574f45;">Share vouchers with a friend or colleagues. Good coffee is even better together.</p>
<p style="margin:0 0 6px;font-size:15px;font-weight:700;">Your next coffee could be on us</p><p style="margin:0;font-size:14px;line-height:23px;color:#574f45;">${rewards}</p>
</td></tr>
<tr><td style="padding:26px 32px;background:#fff;border-radius:0 0 16px 16px;"><p style="margin:0;font-size:14px;line-height:24px;color:#555;">Thanks for joining us. See you for coffee!<br><strong style="color:#171717;">The ${APP_NAME} team</strong></p></td></tr>
<tr><td style="padding:22px 16px;text-align:center;font-size:12px;line-height:20px;color:#857c70;">If you didn't create this account, contact the cafe for help.</td></tr>
</table></td></tr></table></body></html>`,
  };
}
