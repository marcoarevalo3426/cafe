import React, { useState } from "react";
import { Box, Row, Copy, Small, Btn, Field, Check } from "./ui";
import { useApp } from "./context";
import { api } from "./api";
import { money } from "./types";
import {
  TIER_IDS,
  TIER_LABELS,
  tierPlans,
  type TierId,
  type TierPlan,
} from "./tiers";

export default function TierManagement() {
  const { data, run, refresh } = useApp();
  const plans = tierPlans(data.tierPlans);
  const [selected, setSelected] = useState<TierId>("basic");
  return (
    <Box>
      <Row role="tablist" aria-label="Tier plans" style={{ flexWrap: "wrap" }}>
        {TIER_IDS.map((id) => (
          <Btn
            key={id}
            role="tab"
            small
            outline={selected !== id}
            selected={selected === id}
            onPress={() => setSelected(id)}
          >
            {TIER_LABELS[id]}
          </Btn>
        ))}
      </Row>
      <TierEditor
        key={selected}
        tier={selected}
        plan={plans[selected]}
        onSave={(plan) =>
          run(async () => {
            await api("/admin", { action: "tier-plan", tier: selected, plan });
            await refresh();
          }, `${TIER_LABELS[selected]} tier updated.`)
        }
      />
    </Box>
  );
}
function TierEditor({
  tier,
  plan,
  onSave,
}: {
  tier: TierId;
  plan: TierPlan;
  onSave: (plan: TierPlan) => Promise<unknown>;
}) {
  const [price, setPrice] = useState((plan.monthlyPrice / 100).toFixed(2));
  const [items, setItems] = useState(String(plan.menuItems));
  const [categories, setCategories] = useState(String(plan.categories));
  const [variations, setVariations] = useState(String(plan.variations));
  const [images, setImages] = useState(plan.menuImages);
  const [logo, setLogo] = useState(plan.brandedLogo);
  const [error, setError] = useState("");
  const save = async () => {
    if (
      !/^\d+(?:\.\d{1,2})?$/.test(price) ||
      Number(price) > 10000 ||
      ![items, categories, variations].every((n) => /^[1-9]\d*$/.test(n)) ||
      Number(items) > 1000 ||
      Number(categories) > 1000 ||
      Number(variations) > 100
    ) {
      setError(
        "Enter a monthly price from $0 to $10,000, item/category limits from 1 to 1,000, and a variation limit from 1 to 100.",
      );
      return;
    }
    setError("");
    await onSave({
      monthlyPrice: Math.round(Number(price) * 100),
      menuItems: Number(items),
      categories: Number(categories),
      variations: Number(variations),
      menuImages: images,
      brandedLogo: logo,
    });
  };
  return (
    <Box>
      <Copy style={{ fontWeight: "700" }}>
        {TIER_LABELS[tier]} · {money(plan.monthlyPrice)} / month
      </Copy>
      <Field
        label="Monthly price (AUD)"
        value={price}
        onChange={setPrice}
        keyboardType="decimal-pad"
      />
      <Field
        label="Maximum menu items"
        value={items}
        onChange={setItems}
        keyboardType="number-pad"
      />
      <Field
        label="Maximum menu categories"
        value={categories}
        onChange={setCategories}
        keyboardType="number-pad"
      />
      <Field
        label="Maximum variations per item group"
        value={variations}
        onChange={setVariations}
        keyboardType="number-pad"
      />
      <Check
        label="Allow menu images"
        checked={images}
        onPress={() => setImages(!images)}
      />
      <Check
        label="Allow branded cafe logo"
        checked={logo}
        onPress={() => setLogo(!logo)}
      />
      <Small>
        Menu images are converted to WebP and stored at no more than 1 MB each.
        Cafes without branded logos use the Admin default logo. Existing content
        is kept when a limit is reduced; additions must fit the new limits.
      </Small>
      <Small>
        Tier assignment and monthly prices are managed manually. Saving a plan
        does not charge an account.
      </Small>
      {!!error && (
        <Copy accessibilityLiveRegion="polite" style={{ color: "#b3261e" }}>
          {error}
        </Copy>
      )}
      <Btn onPress={() => void save()}>Save {TIER_LABELS[tier]} tier</Btn>
    </Box>
  );
}
