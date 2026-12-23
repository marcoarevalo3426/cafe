export type PromotionPlatform = "ios" | "android";
export interface PromotionCode {
  platform: PromotionPlatform;
  label: string;
  url: string;
  qrCode: string;
}
export interface CafePromotion {
  storeId: string;
  testMode: true;
  codes: PromotionCode[];
}
export interface PromotionFlyer {
  fileName: string;
  base64: string;
}
export const PROMOTION_TITLE = "Download My Local Cafe app to skip the line";
