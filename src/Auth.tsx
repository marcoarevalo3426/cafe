import React, { useState, useEffect } from "react";
import { View, KeyboardAvoidingView, Platform } from "react-native";
import { Copy, Card, Btn, Field, ErrorText, Small, Link } from "./ui";
import { api, setSession } from "./api";
import { emailValid, type Role, type User } from "./types";
import { useApp } from "./context";
import { accountChoices } from "./account-choices";
import { APP_LOADING_TEXT } from "./brand";
export default function Auth() {
  const { data, refresh, nav, run, setStoreId, logout } = useApp();
  const [stage, setStage] = useState<"email" | "role">(
    data.user ? "role" : "email",
  );
  const [email, setEmail] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [password, setPassword] = useState(""),
    [passwordRequired, setPasswordRequired] = useState(false);
  useEffect(() => {
    setStage(data.user ? "role" : "email");
  }, [data.user?.id]);
  async function send() {
    setError("");
    if (!emailValid(email.trim())) {
      setError("Invalid email address. Please try again.");
      return;
    }
    setBusy(true);
    try {
      const r = await api("/auth/request", {
        email,
        ...(passwordRequired ? { password } : {}),
      });
      if (r.passwordRequired) {
        setPasswordRequired(true);
        return;
      }
      await completeSignIn(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function completeSignIn(result: { user: User; token?: string }) {
    if (result.token) await setSession(result.token);
    await refresh();
    if (!result.user.role) setStage("role");
    else
      nav(
        result.user.role === "owner"
          ? "Orders"
          : result.user.role === "admin"
            ? "Management"
            : "My Cafe",
      );
  }
  async function role(role: Role) {
    await run(async () => {
      const user = await api("/auth/role", { role });
      await refresh();
      setStoreId(user.storeId ?? "");
      nav(
        role === "admin"
          ? "Management"
          : role === "owner"
            ? "Orders"
            : "My Cafe",
      );
    });
  }
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{
        flex: 1,
        backgroundColor: "#e8e8e8",
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: 24,
      }}
    >
      <Card style={{ width: 320, maxWidth: "100%", gap: 24 }}>
        {stage === "email" ? (
          <>
            <Copy
              style={{ fontSize: 20, fontWeight: "700", textAlign: "center" }}
            >
              {APP_LOADING_TEXT}
            </Copy>
            <Field
              label="Email"
              value={email}
              onChange={(value) => {
                setEmail(value);
                setPassword("");
                setPasswordRequired(false);
              }}
              placeholder="you@example.com"
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              onSubmitEditing={() => void send()}
            />
            {passwordRequired && (
              <Field
                label="Password"
                value={password}
                onChange={setPassword}
                secureTextEntry
                autoComplete="current-password"
                onSubmitEditing={() => void send()}
              />
            )}
            <Btn disabled={busy} onPress={() => void send()}>
              {busy ? APP_LOADING_TEXT : "Sign in / Sign up"}
            </Btn>
            {error && <ErrorText>{error}</ErrorText>}
          </>
        ) : (
          <>
            <Copy>
              {data.accountRoles?.length ? "Choose account" : "Sign up as"}
            </Copy>
            {accountChoices(data).map((account) => (
              <Btn key={account.role} onPress={() => void role(account.role)}>
                {account.label}
              </Btn>
            ))}
            {data.user && <Link onPress={() => void run(logout)}>Log out</Link>}
          </>
        )}
      </Card>
      {stage === "email" && (
        <View
          style={{ position: "absolute", bottom: 24, alignItems: "center" }}
        >
          <Link onPress={() => nav("My Cafe")}>Browse cafes</Link>
          {data.demo && (
            <Small>Development demo · email delivery is simulated</Small>
          )}
        </View>
      )}
    </KeyboardAvoidingView>
  );
}
