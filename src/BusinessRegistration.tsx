import React, { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useApp } from "./context";
import { openLink } from "./platform";
import { emailValid } from "./types";
import {
  Section,
  Copy,
  Small,
  Field,
  Btn,
  Dialog,
  ErrorText,
  Link,
} from "./ui";

export default function BusinessRegistration() {
  const { nav } = useApp();
  const [shopName, setShopName] = useState("");
  const [address, setAddress] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [registered, setRegistered] = useState<{
    email: string;
    developmentEmail?: { verificationUrl: string; temporaryPassword: string };
  } | null>(null);
  async function register() {
    setError("");
    if (![shopName, address, ownerName].every((value) => value.trim()))
      return setError("Enter your shop name, shop address and owner name.");
    if (!emailValid(email.trim()))
      return setError("Enter a valid email address.");
    setBusy(true);
    try {
      setRegistered(
        await api("/business/register", {
          shopName,
          address,
          ownerName,
          email,
        }),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section>
      <Copy>
        Bring your cafe online. Register your business to manage orders, menus,
        vouchers and coffee rewards.
      </Copy>
      <Field
        label="Shop name"
        value={shopName}
        onChange={setShopName}
        maxLength={120}
      />
      <Field
        label="Shop Address"
        value={address}
        onChange={setAddress}
        maxLength={500}
        multiline
      />
      <Field
        label="Owner name"
        value={ownerName}
        onChange={setOwnerName}
        maxLength={120}
        autoComplete="name"
      />
      <Field
        label="Email address"
        value={email}
        onChange={setEmail}
        maxLength={254}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
      />
      {!!error && <ErrorText>{error}</ErrorText>}
      <Btn disabled={busy || !!registered} onPress={() => void register()}>
        {busy ? "Registering…" : "Register"}
      </Btn>
      <Dialog
        visible={!!registered}
        title="Thank you for registering"
        onClose={() => {
          setRegistered(null);
          nav("My Local Cafe");
        }}
      >
        <Copy>
          Thank you for registering {shopName} with My Local Cafe. We've sent a
          confirmation email to {registered?.email}. Activate your email address
          using the link before signing in. The email includes your business
          details and temporary password.
        </Copy>
        <Small>
          Check your junk or spam folder if the email is not in your inbox.
        </Small>
        {registered?.developmentEmail && (
          <>
            <Small>
              Local email preview — email delivery is simulated on this
              computer.
            </Small>
            <Small selectable>
              Temporary password:{" "}
              {registered.developmentEmail.temporaryPassword}
            </Small>
            <Link
              onPress={() =>
                void openLink(registered.developmentEmail!.verificationUrl)
              }
            >
              Open verification link
            </Link>
          </>
        )}
        <Btn
          onPress={() => {
            setRegistered(null);
            nav("Sign up");
          }}
        >
          Go to Sign in
        </Btn>
      </Dialog>
    </Section>
  );
}

export function BusinessVerification({ token }: { token: string }) {
  const { nav } = useApp();
  const pending = useRef<Promise<{ email: string }> | null>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(10);
  useEffect(() => {
    let active = true;
    pending.current ??= api("/business/verify", { token });
    void pending.current
      .then((result) => {
        if (active) setEmail(result.email);
      })
      .catch((err) => {
        if (active) setError((err as Error).message);
      });
    return () => {
      active = false;
    };
  }, [token]);
  useEffect(() => {
    if (!email) return;
    if (seconds === 0) {
      nav("Sign up");
      return;
    }
    const timer = setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [email, seconds, nav]);
  return (
    <Section>
      {email ? (
        <>
          <Copy style={{ fontSize: 22, fontWeight: "700" }}>
            Your email address has been verified
          </Copy>
          <Copy>
            {email} is verified. You can now sign in using the temporary
            password sent to your email.
          </Copy>
          <Btn onPress={() => nav("Sign up")}>Sign in now</Btn>
          <Small
            accessibilityLiveRegion="polite"
            style={{ textAlign: "center" }}
          >
            Taking you to the Sign in page in {seconds}{" "}
            {seconds === 1 ? "second" : "seconds"}.
          </Small>
        </>
      ) : error ? (
        <>
          <ErrorText>{error}</ErrorText>
          <Copy>
            If you still need to verify your email, ask Admin to reset your
            password and send a new verification link.
          </Copy>
          <Btn onPress={() => nav("Sign up")}>Go to Sign in</Btn>
        </>
      ) : (
        <Copy>Verifying your email address…</Copy>
      )}
    </Section>
  );
}
