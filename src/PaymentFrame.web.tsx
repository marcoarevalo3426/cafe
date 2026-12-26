import React, { useEffect, useRef, useState } from "react";
import { Box, Btn, Small } from "./ui";
export default function PaymentFrame({
  url,
  checkoutId,
  onComplete,
}: {
  url: string;
  checkoutId: string;
  onComplete: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<
    "loading" | "ready" | "retrying" | "error"
  >("loading");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const settled = useRef(false);
  const failed = () => {
    if (settled.current) return;
    settled.current = true;
    clearTimeout(timer.current);
    if (attempt < 2) {
      setPhase("retrying");
      retry.current = setTimeout(
        () => setAttempt((n) => n + 1),
        1000 * 2 ** attempt,
      );
    } else setPhase("error");
  };
  useEffect(() => {
    settled.current = false;
    setPhase("loading");
    timer.current = setTimeout(failed, 15000);
    return () => {
      clearTimeout(timer.current);
      clearTimeout(retry.current);
    };
  }, [url, attempt]);
  const loaded = () => {
    try {
      if (frame.current?.contentDocument?.getElementById("payment-config")) {
        settled.current = true;
        clearTimeout(timer.current);
        clearTimeout(retry.current);
        setPhase("ready");
        return;
      }
    } catch {}
    failed();
  };
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.origin === window.location.origin &&
        event.source === frame.current?.contentWindow &&
        event.data?.type === "cafe-payment" &&
        event.data.checkoutId === checkoutId
      )
        onComplete();
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [checkoutId, onComplete]);
  const source = new URL(url, window.location.origin);
  if (
    source.origin !== window.location.origin ||
    !/\/api\/payments\/form\/[a-f0-9]+$/.test(source.pathname)
  )
    return null;
  if (attempt) source.searchParams.set("loadRetry", String(attempt));
  return (
    <Box>
      {phase !== "ready" && (
        <Small accessibilityLiveRegion="polite">
          {phase === "error"
            ? "Secure payment is temporarily unavailable. Reload the form to continue with this same order."
            : phase === "retrying"
              ? "Reconnecting to secure payment…"
              : "Loading secure payment…"}
        </Small>
      )}
      {phase === "error" && (
        <Btn onPress={() => setAttempt((n) => n + 1)}>
          Reload secure payment
        </Btn>
      )}
      <iframe
        key={`${url}:${attempt}`}
        ref={frame}
        src={source.href}
        title="Secure payment"
        allow="payment"
        onLoad={loaded}
        style={{
          width: "100%",
          height: "min(440px, 55vh)",
          border: 0,
          background: "white",
          display: phase === "error" || phase === "retrying" ? "none" : "block",
        }}
      />
    </Box>
  );
}
