import ForgotPassword from "./ForgotPassword";
import React, { useState, useEffect } from "react";
import { View, KeyboardAvoidingView, Platform } from "react-native";
import { Copy, Card, Btn, Field, ErrorText, Small, Link } from "./ui";
import { api, setSession } from "./api";
import { apiErrorMessage } from "./api-response";
import { emailValid, type Role, type User } from "./types";
import { useApp } from "./context";
import AppLogo from "./AppLogo";
import { APP_NAME } from "./brand";
import { APP_LOGO } from "./brand-logo";
export default function Auth({ adminOnly = false }: { adminOnly?: boolean }) {
  const { data, refresh, nav, run, setStoreId, logout } = useApp();
  const [stage, setStage] = useState<"email" | "role">(
    data.user && !data.user.role ? "role" : "email",
  );
  const [forgotVisible, setForgotVisible] = useState(false);
  const [email, setEmail] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [password, setPassword] = useState("");
  useEffect(() => {
    setStage(data.user && !data.user.role ? "role" : "email");
  }, [data.user?.id, data.user?.role]);
  async function send() {
    setError("");
    if (!emailValid(email.trim())) {
      setError("Invalid email address. Please try again.");
      return;
    }
    if (!password) return setError("Enter your password.");
    setBusy(true);
    try {
      const r = await api("/auth/request", {
        email,
        password,
      });
      await completeSignIn(r);
    } catch (e) {
      setError(apiErrorMessage(e));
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
            ? "Cafes"
            : "My Local Cafe",
      );
  }
  async function role(role: Role) {
    await run(async () => {
      const user = await api("/auth/role", { role });
      await refresh();
      setStoreId(user.storeId ?? "");
      nav(
        role === "admin"
          ? "Cafes"
          : role === "owner"
            ? "Orders"
            : "My Local Cafe",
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
            <View style={{ alignItems: "center" }}>
              <AppLogo
                uri={data.appLogo || APP_LOGO}
                label={`${APP_NAME} logo`}
                maxWidth={96}
                maxHeight={96}
              />
            </View>
            <Field
              label="Email"
              value={email}
              onChange={(value) => {
                setEmail(value);
                setPassword("");
              }}
              placeholder="you@example.com"
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              onSubmitEditing={() => void send()}
            />
            <Field
              label="Password"
              value={password}
              onChange={setPassword}
              secureTextEntry
              autoComplete="current-password"
              onSubmitEditing={() => void send()}
            />
            <Btn disabled={busy} onPress={() => void send()}>
              {busy ? "Signing in…" : "Sign in"}
            </Btn>
            <Link disabled={busy} onPress={() => setForgotVisible(true)}>
              Forgot my password
            </Link>
            {error && <ErrorText>{error}</ErrorText>}
          </>
        ) : (
          <>
            <Copy>Sign up as</Copy>
            {[
              { role: "owner" as const, label: "Cafe Owner" },
              { role: "customer" as const, label: "Customer" },
            ].map((account) => (
              <Btn key={account.role} onPress={() => void role(account.role)}>
                {account.label}
              </Btn>
            ))}
            {data.user && <Link onPress={() => void run(logout)}>Log out</Link>}
          </>
        )}
      </Card>
      <ForgotPassword
        visible={forgotVisible}
        initialEmail={email}
        onClose={() => setForgotVisible(false)}
        onSignIn={(address) => {
          setEmail(address);
          setPassword("");
          setError("");
          setForgotVisible(false);
        }}
      />
      {stage === "email" && !adminOnly && (
        <View
          style={{ position: "absolute", bottom: 24, alignItems: "center" }}
        >
          <Link onPress={() => nav("My Local Cafe")}>Browse cafes</Link>
          {data.demo && (
            <Small>Development demo · email delivery is simulated</Small>
          )}
        </View>
      )}
    </KeyboardAvoidingView>
  );
}
