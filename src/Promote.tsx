import React, { useEffect, useState } from "react";
import { Image } from "react-native";
import { useApp } from "./context";
import { api } from "./api";
import { exportPDF, externalLink } from "./platform";
import { Box, Row, Copy, Small, Btn, ErrorText } from "./ui";
import type { Store } from "./types";
import {
  PROMOTION_TITLE,
  type CafePromotion,
  type PromotionFlyer,
  type PromotionPlatform,
} from "./promotion";

export default function Promote({
  store,
  active,
}: {
  store: Store;
  active: boolean;
}) {
  const { run } = useApp();
  const [platform, setPlatform] = useState<PromotionPlatform>("ios");
  const [promotion, setPromotion] = useState<CafePromotion | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [downloading, setDownloading] = useState(false);
  useEffect(() => {
    if (!active || promotion) return;
    let cancelled = false;
    setError("");
    void api<CafePromotion>(`/cafes/${encodeURIComponent(store.id)}/promotion`)
      .then((result) => {
        if (!cancelled && result.storeId === store.id) setPromotion(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [active, promotion, store.id, retry]);
  const code = promotion?.codes.find((code) => code.platform === platform);
  async function download() {
    setDownloading(true);
    try {
      await run(async () => {
        const pdf = await api<PromotionFlyer>(
          `/cafes/${encodeURIComponent(store.id)}/promotion/flyer`,
          {},
        );
        await exportPDF(pdf.base64, pdf.fileName);
      });
    } finally {
      setDownloading(false);
    }
  }
  return (
    <Box style={{ gap: 24 }}>
      <Box style={{ gap: 12 }}>
        <Copy style={{ fontSize: 20, fontWeight: "700" }}>
          Promote My Local Cafe
        </Copy>
        <Copy>
          Help customers order ahead. Share a QR code or download a flyer to
          print or attach to an email.
        </Copy>
      </Box>
      <Box
        style={{
          gap: 20,
          padding: 20,
          borderWidth: 1,
          borderColor: "#ddd",
          borderRadius: 12,
        }}
      >
        <Copy style={{ fontWeight: "700" }}>App QR code</Copy>
        <Row style={{ flexWrap: "wrap" }}>
          {(
            [
              ["ios", "iOS"],
              ["android", "Android"],
            ] as const
          ).map(([value, label]) => (
            <Btn
              key={value}
              selected={platform === value}
              outline={platform !== value}
              onPress={() => setPlatform(value)}
            >
              {label}
            </Btn>
          ))}
        </Row>
        {!!error && (
          <>
            <ErrorText>{error}</ErrorText>
            <Btn outline onPress={() => setRetry(retry + 1)}>
              Retry QR codes
            </Btn>
          </>
        )}
        {!promotion && !error && <Small>Creating test QR codes…</Small>}
        {code && (
          <Box style={{ gap: 12, alignItems: "center" }}>
            <Copy style={{ fontSize: 18, fontWeight: "700" }}>
              {code.label} test QR code
            </Copy>
            <Image
              source={{ uri: code.qrCode }}
              accessibilityLabel={`${code.label} test QR code for My Local Cafe`}
              resizeMode="contain"
              style={{
                width: 240,
                height: 240,
                maxWidth: "100%",
                backgroundColor: "#fff",
              }}
            />
            <Small style={{ textAlign: "center" }}>
              Scan with your phone's camera to open My Local Cafe online.
            </Small>
            <Btn outline onPress={() => void run(() => externalLink(code.url))}>
              Open test link
            </Btn>
          </Box>
        )}
        <Box
          style={{
            padding: 14,
            borderRadius: 8,
            backgroundColor: "#f3f3f3",
            gap: 6,
          }}
        >
          <Copy style={{ fontWeight: "700", fontSize: 14 }}>Test QR codes</Copy>
          <Small>
            Both codes open the My Local Cafe website for now. App Store and
            Google Play downloads are not available yet.
          </Small>
        </Box>
      </Box>
      <Box
        style={{
          gap: 14,
          padding: 20,
          borderWidth: 1,
          borderColor: "#ddd",
          borderRadius: 12,
        }}
      >
        <Copy style={{ fontSize: 18, fontWeight: "700" }}>Share a flyer</Copy>
        <Copy>{PROMOTION_TITLE}</Copy>
        <Small>
          A one-page A4 PDF with both iOS and Android QR codes. Download it and
          attach it to an email, or print it for your counter.
        </Small>
        <Btn
          disabled={!promotion || downloading}
          onPress={() => void download()}
        >
          {downloading ? "Preparing PDF…" : "Download flyer (PDF)"}
        </Btn>
      </Box>
    </Box>
  );
}
