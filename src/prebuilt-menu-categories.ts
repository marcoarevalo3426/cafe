export const prebuiltMenuCategories = [
  "Coffee",
  "Tea",
  "Food",
  "Kids menu",
] as const;
export type PrebuiltMenuCategory = (typeof prebuiltMenuCategories)[number];
