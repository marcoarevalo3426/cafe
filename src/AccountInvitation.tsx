import React, { useState } from "react";
import { Box, Copy, Small, Field, ErrorText, Btn, Link } from "./ui";
import { useApp } from "./context";
import { api, setSession } from "./api";
import { passwordValid } from "./password-policy";
const ACCOUNT_PASSWORD_HELP =
  "Use 7–20 characters, including at least one number and one special character";
export default function AccountInvitation({
  heading = "Unlock more features",
}: {
  heading?: string;
}) {
  const { data, refresh, nav } = useApp();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function createAccount() {
    setError("");
    if (!passwordValid(password) || password.length > 20)
      return setError(ACCOUNT_PASSWORD_HELP);
    if (password !== confirmPassword)
      return setError("The passwords do not match.");
    setSaving(true);
    try {
      const result = await api("/guest/register", { password });
      if (result.token) await setSession(result.token);
      await refresh();
      nav("Account created");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  if (!data.guest || data.user) return null;
  return (
    <Box
      style={{
        borderWidth: 1,
        borderColor: "#ddd",
        borderRadius: 16,
        padding: 24,
        gap: 16,
        backgroundColor: "#faf9f6",
      }}
    >
      <Copy style={{ fontSize: 22, fontWeight: "700" }}>{heading}</Copy>
      <Copy>
        Create your account to keep your orders and vouchers together, share
        vouchers, and enjoy free coffee offers. Your order has already been
        placed.
      </Copy>
      <Field
        label="Create a password"
        value={password}
        onChange={setPassword}
        secureTextEntry
        autoComplete="new-password"
        maxLength={20}
      />
      <Small>{ACCOUNT_PASSWORD_HELP}</Small>
      <Field
        label="Confirm password"
        value={confirmPassword}
        onChange={setConfirmPassword}
        secureTextEntry
        autoComplete="new-password"
        maxLength={20}
      />
      {!!error && <ErrorText>{error}</ErrorText>}
      <Btn disabled={saving} onPress={() => void createAccount()}>
        {saving ? "Creating your account…" : "Create my account"}
      </Btn>
      <Link onPress={() => nav("Sign up")}>
        Already have an account? Sign in
      </Link>
    </Box>
  );
}
