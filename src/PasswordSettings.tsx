import React, { useState } from "react";
import { api, setSession } from "./api";
import { useApp } from "./context";
import { passwordValid, PASSWORD_HELP } from "./password-policy";
import { Box, Copy, Field, Small, ErrorText, Btn } from "./ui";

export default function PasswordSettings() {
  const { data, run, refresh } = useApp();
  const customerOrOwner =
    data.user?.role === "customer" || data.user?.role === "owner";
  const maximumLength = customerOrOwner ? 20 : 128;
  const passwordHelp = customerOrOwner
    ? "Use 7–20 characters, including at least one number and one special character."
    : PASSWORD_HELP;
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  function save() {
    setError("");
    if (!currentPassword) return setError("Enter your current password.");
    if (!passwordValid(password) || password.length > maximumLength)
      return setError(passwordHelp);
    if (password !== confirmPassword)
      return setError("The new passwords do not match.");
    void run(async () => {
      const result = await api("/account/password", {
        currentPassword,
        password,
        confirmPassword,
      });
      if (result.token) await setSession(result.token);
      await refresh();
      setCurrentPassword("");
      setPassword("");
      setConfirmPassword("");
    }, "Password updated. Other sign-in sessions have been signed out.");
  }
  return (
    <Box
      style={{
        borderWidth: 1,
        borderColor: "#ddd",
        borderRadius: 12,
        padding: 20,
      }}
    >
      <Copy style={{ fontSize: 20, fontWeight: "700" }}>Password</Copy>
      {!customerOrOwner && (
        <Small>
          Replace your temporary password here, or update your current password.
        </Small>
      )}
      <Field
        label="Current password"
        value={currentPassword}
        onChange={setCurrentPassword}
        secureTextEntry
        autoComplete="current-password"
        maxLength={128}
      />
      <Field
        label="New password"
        value={password}
        onChange={setPassword}
        secureTextEntry
        autoComplete="new-password"
        maxLength={maximumLength}
      />
      <Small>{passwordHelp}</Small>
      <Field
        label="Confirm new password"
        value={confirmPassword}
        onChange={setConfirmPassword}
        secureTextEntry
        autoComplete="new-password"
        maxLength={maximumLength}
      />
      {!!error && <ErrorText>{error}</ErrorText>}
      <Btn onPress={save}>Update password</Btn>
    </Box>
  );
}
