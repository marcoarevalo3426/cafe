export const PASSWORD_RECOVERY_MESSAGE =
  "If an account exists for this email address, a temporary password has been sent. Check your inbox and junk folder.";
export const PASSWORD_RECOVERY_MINUTES = 30;
export interface PasswordRecoveryResult {
  ok: true;
  message: string;
  developmentEmail?: { temporaryPassword: string; signInUrl: string };
}
