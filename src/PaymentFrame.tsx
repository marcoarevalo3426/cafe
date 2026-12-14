import React from "react";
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
  return (
    <Box>
      <Copy>Enter your payment details in the secure payment window.</Copy>
      <Btn onPress={() => void openLink(url)}>Open secure payment</Btn>
      <Btn outline onPress={onComplete}>
        Check payment status
      </Btn>
    </Box>
  );
}
