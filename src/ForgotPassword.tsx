import React, { useEffect, useState } from "react";
import { api } from "./api";
import { useApp } from "./context";
import { emailValid } from "./types";
import { localTestingClient } from "./platform";
import { Box, Copy, Small, Field, Btn, Link, Dialog, ErrorText } from "./ui";
import {
  PASSWORD_RECOVERY_MINUTES,
  type PasswordRecoveryResult,
} from "./password-recovery";
export default function ForgotPassword({
  visible,
  initialEmail,
  onClose,
  onSignIn,
}: {
  visible: boolean;
  initialEmail: string;
  onClose: () => void;
  onSignIn: (email: string) => void;
}) {
  const { data } = useApp();
  const [email, setEmail] = useState(initialEmail);
  const [result, setResult] = useState<PasswordRecoveryResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (visible) {
      setEmail(initialEmail);
      setResult(null);
      setError("");
    }
  }, [visible, initialEmail]);
  async function submit() {
    setError("");
    if (!emailValid(email.trim()))
      return setError("Enter a valid email address.");
    setBusy(true);
    try {
      setResult(
        await api<PasswordRecoveryResult>("/auth/forgot-password", {
          email: email.trim(),
        }),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      visible={visible}
      title={result ? "Check your email" : "Forgot my password"}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      {result ? (
        <>
          <Copy>{result.message}</Copy>
          <Small>
            The seven-digit temporary password expires in{" "}
            {PASSWORD_RECOVERY_MINUTES} minutes. Use it to sign in, then change
            it in Profile → Password.
          </Small>
          {data.demo && localTestingClient() && result.developmentEmail && (
            <Box
              style={{
                padding: 14,
                backgroundColor: "#f4f4f4",
                borderRadius: 8,
                gap: 6,
              }}
            >
              <Small>Local email preview · no email was sent</Small>
              <Copy
                selectable
                style={{ fontSize: 24, fontWeight: "700", letterSpacing: 4 }}
              >
                {result.developmentEmail.temporaryPassword}
              </Copy>
            </Box>
          )}
          <Btn onPress={() => onSignIn(email.trim())}>Back to Sign in</Btn>
        </>
      ) : (
        <>
          <Copy>
            Enter your account email address to request a seven-digit temporary
            password.
          </Copy>
          <Field
            label="Email address"
            value={email}
            onChange={(value) => {
              setEmail(value);
              setError("");
            }}
            placeholder="you@example.com"
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
            maxLength={254}
            editable={!busy}
            onSubmitEditing={() => {
              if (!busy) void submit();
            }}
          />
          {!!error && <ErrorText>{error}</ErrorText>}
          <Btn disabled={busy} onPress={() => void submit()}>
            {busy ? "Sending…" : "Send temporary password"}
          </Btn>
          <Link disabled={busy} onPress={() => onSignIn(email.trim())}>
            Back to Sign in
          </Link>
        </>
      )}
    </Dialog>
  );
}
