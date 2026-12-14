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
  required = true,
): string[] {
  const ids = variationIds(selection);
  if (group.allowMultiple !== true)
    return !required && ids.includes(variationId) ? [] : [variationId];
  return ids.includes(variationId)
    ? ids.filter((id) => id !== variationId)
    : [...ids, variationId];
}

export function hasRequiredVariation(
  item: MenuItem,
  selections: CartLine["selections"],
) {
  const first = item.groups[0];
  return (
    !!first &&
    first.variations.some((variation) =>
      variationIds(selections[first.id]).includes(variation.id),
    )
  );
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
