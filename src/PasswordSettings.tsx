import React, { useState } from "react";
import { api, setSession } from "./api";
import { useApp } from "./context";
import { passwordValid, PASSWORD_HELP } from "./password-policy";
import { Box, Copy, Field, Small, ErrorText, Btn } from "./ui";

export default function PasswordSettings() {
  const { run, refresh } = useApp();
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  function save() {
    setError("");
    if (!currentPassword) return setError("Enter your current password.");
    if (!passwordValid(password)) return setError(PASSWORD_HELP);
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
      <Small>
        Replace your temporary password here, or update your current password.
      </Small>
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
        maxLength={128}
      />
      <Small>{PASSWORD_HELP}</Small>
      <Field
        label="Confirm new password"
        value={confirmPassword}
        onChange={setConfirmPassword}
        secureTextEntry
        autoComplete="new-password"
        maxLength={128}
      />
      {!!error && <ErrorText>{error}</ErrorText>}
      <Btn onPress={save}>Update password</Btn>
    </Box>
  );
}
