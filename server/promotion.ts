import QRCode from "qrcode";
import type { CafePromotion } from "../src/promotion";
import { PROMOTION_TITLE } from "../src/promotion";

const testWebsite = "https://test.d2kzvdmp17kwpy.amplifyapp.com/";
const platforms = [
  { platform: "ios" as const, label: "iOS", description: "iPhone & iPad" },
  {
    platform: "android" as const,
    label: "Android",
    description: "Android phones & tablets",
  },
];
export function promotionLinks(appUrl: string) {
  let base = new URL(appUrl);
  if (["localhost", "127.0.0.1", "[::1]"].includes(base.hostname))
    base = new URL(testWebsite);
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  )
    throw new Error("Use a public HTTPS app URL for promotion codes.");
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  return platforms.map((platform) => {
    const url = new URL(base);
    url.searchParams.set("source", "my-cafe-test-qr");
    url.searchParams.set("platform", platform.platform);
    return { ...platform, url: url.href };
  });
}
export async function buildCafePromotion(
  storeId: string,
  appUrl: string,
): Promise<CafePromotion> {
  return {
    storeId,
    testMode: true,
    codes: await Promise.all(
      promotionLinks(appUrl).map(async (code) => ({
        platform: code.platform,
        label: code.label,
        url: code.url,
        qrCode: await QRCode.toDataURL(code.url, {
          errorCorrectionLevel: "M",
          margin: 4,
          width: 768,
          color: { dark: "#000000ff", light: "#ffffffff" },
        }),
      })),
    ),
  };
}
export async function buildPromotionFlyer(appUrl: string) {
  const { PDFDocument, StandardFonts, rgb, PDFString } =
    await import("pdf-lib");
  const doc = await PDFDocument.create();
  doc.setTitle(PROMOTION_TITLE);
  doc.setAuthor("My Local Cafe");
  doc.setSubject("Test iOS and Android QR codes - My Local Cafe web preview");
  const width = 595.28,
    height = 841.89;
  const page = doc.addPage([width, height]);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const black = rgb(0, 0, 0),
    muted = rgb(0.38, 0.38, 0.38),
    white = rgb(1, 1, 1);
  const text = (
    value: string,
    x: number,
    y: number,
    size = 12,
    strong = false,
    color = black,
  ) =>
    page.drawText(value, { x, y, size, font: strong ? bold : regular, color });
  const centered = (
    value: string,
    center: number,
    y: number,
    size = 12,
    strong = false,
    color = black,
  ) => {
    const font = strong ? bold : regular;
    text(
      value,
      center - font.widthOfTextAtSize(value, size) / 2,
      y,
      size,
      strong,
      color,
    );
  };
  page.drawRectangle({ x: 0, y: 0, width, height, color: white });
  text("MY LOCAL CAFE", 48, 784, 13, true);
  page.drawLine({
    start: { x: 48, y: 765 },
    end: { x: width - 48, y: 765 },
    thickness: 1,
    color: black,
  });
  text("Download My Local Cafe", 48, 700, 36, true);
  text("app to skip the line", 48, 655, 36, true);
  text("Your next coffee is only a scan away.", 48, 616, 14, false, muted);
  page.drawRectangle({ x: 48, y: 564, width: 207, height: 26, color: black });
  text("TEST QR CODES - WEB PREVIEW", 60, 573, 10, true, white);
  text("Choose your phone, then scan or tap a code.", 48, 541, 12);

  const gap = 20,
    cardWidth = (width - 96 - gap) / 2,
    cardY = 252,
    cardHeight = 273,
    qrSize = 176;
  for (const [index, code] of promotionLinks(appUrl).entries()) {
    const x = 48 + index * (cardWidth + gap),
      center = x + cardWidth / 2;
    page.drawRectangle({
      x,
      y: cardY,
      width: cardWidth,
      height: cardHeight,
      color: rgb(0.965, 0.965, 0.965),
    });
    centered(code.label, center, 494, 19, true);
    centered(code.description, center, 475, 10, false, muted);
    const qrX = center - qrSize / 2,
      qrY = 284;
    const qr = QRCode.create(code.url, { errorCorrectionLevel: "M" });
    const size = qr.modules.size,
      cell = qrSize / (size + 8);
    page.drawRectangle({
      x: qrX,
      y: qrY,
      width: qrSize,
      height: qrSize,
      color: white,
    });
    // Merge horizontal runs to keep a compact vector QR with a four-module quiet zone.
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size;) {
        if (!qr.modules.get(row, col)) {
          col++;
          continue;
        }
        const start = col;
        while (col < size && qr.modules.get(row, col)) col++;
        page.drawRectangle({
          x: qrX + (start + 4) * cell,
          y: qrY + qrSize - (row + 5) * cell,
          width: (col - start) * cell,
          height: cell,
          color: black,
        });
      }
    }
    const link = doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [qrX, qrY, qrX + qrSize, qrY + qrSize],
      Border: [0, 0, 0],
      A: { Type: "Action", S: "URI", URI: PDFString.of(code.url) },
    });
    page.node.addAnnot(doc.context.register(link));
    centered("Scan with your camera", center, 267, 10, false, muted);
  }
  centered(
    "These are test links to the My Local Cafe website.",
    width / 2,
    218,
    11,
  );
  centered(
    "App Store and Google Play downloads are not available yet.",
    width / 2,
    199,
    10,
    false,
    muted,
  );
  const benefits = [
    ["ORDER AHEAD", "Choose, pay and collect."],
    ["GIFT VOUCHERS", "Share a little cafe joy."],
    ["COFFEE REWARDS", "Make every coffee count."],
  ];
  benefits.forEach(([title, copy], index) => {
    const x = 48 + index * ((width - 96) / 3);
    text(title, x, 143, 9, true);
    text(copy, x, 125, 10, false, muted);
  });
  page.drawLine({
    start: { x: 48, y: 88 },
    end: { x: width - 48, y: 88 },
    thickness: 1,
    color: rgb(0.85, 0.85, 0.85),
  });
  centered("Scan. Order. Skip the line.", width / 2, 61, 11, true);
  return {
    fileName: "my-cafe-test-promotion.pdf",
    base64: await doc.saveAsBase64(),
  };
}
