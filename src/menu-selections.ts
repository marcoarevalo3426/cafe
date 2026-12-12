import type { CartLine, MenuGroup, MenuItem } from "./types";

// Strings keep existing carts and order history compatible with single choices.
export function variationIds(
  selection: string | string[] | undefined,
): string[] {
  return typeof selection === "string" ? [selection] : (selection ?? []);
}

export function selectVariation(
  group: MenuGroup,
  selection: string | string[] | undefined,
  variationId: string,
): string[] {
  if (group.allowMultiple !== true) return [variationId];
  const ids = variationIds(selection);
  return ids.includes(variationId)
    ? ids.filter((id) => id !== variationId)
    : [...ids, variationId];
}

export function selectedVariations(
  item: MenuItem,
  selections: CartLine["selections"],
) {
  return item.groups.flatMap((group) => {
    const ids = variationIds(selections[group.id]);
    return group.variations.filter((variation) => ids.includes(variation.id));
  });
}
