export function testEmailSignInEnabled(
  env: Record<string, string | undefined> = process.env,
) {
  return (
    ["test", "production"].includes(env.APP_STAGE ?? "") &&
    env.TEST_EMAIL_SIGN_IN === "allowlisted"
  );
}

export function emailVerificationExempt(
  address: unknown,
  env: Record<string, string | undefined> = process.env,
) {
  return (
    testEmailSignInEnabled(env) &&
    typeof address === "string" &&
    address.trim().toLowerCase() === "marco.arevalo3426@gmail.com"
  );
}
