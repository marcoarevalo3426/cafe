import type { MenuItem, Store } from "./types";

export const TIER_IDS = ["basic", "premium", "vip"] as const;
export type TierId = (typeof TIER_IDS)[number];
export interface TierPlan {
  monthlyPrice: number;
  menuItems: number;
  categories: number;
  variations: number;
  menuImages: boolean;
  brandedLogo: boolean;
}
export type TierPlans = Record<TierId, TierPlan>;
export const TIER_LABELS: Record<TierId, string> = {
  basic: "Basic",
  premium: "Premium",
  vip: "VIP",
};
export const DEFAULT_TIER_PLANS: TierPlans = {
  basic: {
    monthlyPrice: 0,
    menuItems: 50,
    categories: 20,
    variations: 10,
    menuImages: false,
    brandedLogo: false,
  },
  premium: {
    monthlyPrice: 799,
    menuItems: 100,
    categories: 25,
    variations: 15,
    menuImages: true,
    brandedLogo: true,
  },
  vip: {
    monthlyPrice: 15999,
    menuItems: 150,
    categories: 30,
    variations: 20,
    menuImages: true,
    brandedLogo: true,
  },
};
export function normalizeTier(value: unknown): TierId {
  if (value === "premium" || value === "paid") return "premium";
  return value === "vip" ? "vip" : "basic";
}
export function tierPlans(value?: Partial<TierPlans>): TierPlans {
  return Object.fromEntries(
    TIER_IDS.map((id) => [id, { ...DEFAULT_TIER_PLANS[id], ...value?.[id] }]),
  ) as TierPlans;
}
export function cafePlan(
  store: Pick<Store, "tier"> | undefined,
  plans?: TierPlans,
) {
  return tierPlans(plans)[normalizeTier(store?.tier)];
}
export function menuUsage(menu: MenuItem[]) {
  return {
    menuItems: menu.length,
    categories: new Set(menu.map((item) => item.category)).size,
  };
}
export const MENU_IMAGE_UPLOAD_BYTES = 8 * 1024 * 1024;
export const MENU_IMAGE_STORED_BYTES = 1024 * 1024;
