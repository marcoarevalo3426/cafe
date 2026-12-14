import React from "react";
import { Box, Row, Copy, Btn } from "./ui";
import { money, type MenuGroup } from "./types";
import { selectVariation, variationIds } from "./menu-selections";

export function MenuVariations({
  group,
  selection,
  onChange,
  currency,
  disabled = false,
  required = true,
}: {
  group: MenuGroup;
  selection: string | string[] | undefined;
  onChange: (ids: string[]) => void;
  currency?: string;
  disabled?: boolean;
  required?: boolean;
}) {
  const ids = variationIds(selection);
  const selected = group.variations.filter((variation) =>
    ids.includes(variation.id),
  );
  const total = selected.reduce((sum, variation) => sum + variation.amount, 0);
  return (
    <Box style={{ backgroundColor: "#e8e8e8", padding: 16 }}>
      <Row>
        <Box style={{ flex: 1, gap: 0 }}>
          <Copy style={{ fontWeight: "600" }}>{group.name.toUpperCase()}</Copy>
        </Box>
        {selected.length > 0 && (
          <Copy style={{ fontWeight: "600" }}>{money(total, currency)}</Copy>
        )}
      </Row>
      <Row style={{ flexWrap: "wrap", gap: 12 }}>
        {group.variations.map((variation) => (
          <Btn
            key={variation.id}
            label={variation.name}
            selected={ids.includes(variation.id)}
            outline={!ids.includes(variation.id)}
            disabled={disabled}
            onPress={() =>
              onChange(
                selectVariation(group, selection, variation.id, required),
              )
            }
          >
            {variation.name}
          </Btn>
        ))}
      </Row>
    </Box>
  );
}
