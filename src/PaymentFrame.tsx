import React, { useEffect } from "react";
import { AppState } from "react-native";
import { Box, Btn, Copy } from "./ui";
import { openLink } from "./platform";
export default function PaymentFrame({
  url,
  onComplete,
}: {
  url: string;
  checkoutId: string;
  onComplete: () => void;
}) {
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") onComplete();
    });
    return () => listener.remove();
  }, [onComplete]);
  return (
    <Box>
      <Copy>Enter your payment details in the secure payment window.</Copy>
      <Btn onPress={() => void openLink(url)}>Open secure payment</Btn>
    </Box>
  );
}
