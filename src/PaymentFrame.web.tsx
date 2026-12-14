import React, { useEffect, useRef } from "react";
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
  const parsed = new URL(url, window.location.origin);
  if (
    parsed.origin !== window.location.origin ||
    !parsed.pathname.includes("/api/payments/form/")
  )
    return null;
  return (
    <iframe
      ref={frame}
      src={url}
      title="Secure card payment"
      allow="payment *"
      style={{
        width: "100%",
        height: "min(440px, 55vh)",
        border: 0,
        background: "white",
      }}
    />
  );
}
