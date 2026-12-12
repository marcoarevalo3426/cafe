import type { Storage } from "./storage";
import type { User, Store } from "../src/types";

export function customerCompanyProfile(
  account: User,
  companyName: string,
): User {
  const profile = { ...account } as User & Record<string, unknown>;
  for (const key of [
    "shopName",
    "storeName",
    "address",
    "shopAddress",
    "storeAddress",
  ])
    delete profile[key];
  return { ...profile, companyName };
}

export async function migrateCustomerProfiles(db: Storage) {
  const id = "customer-company-profiles-v1";
  if (await db.get("migrations", id)) return;
  await db.atomic(async () => {
    if (await db.get("migrations", id)) return;
    const stores = await db.list<Store>("stores");
    const activeStores = new Set<string>();
    for (const kind of ["menu", "orders", "vouchers", "checkouts"])
      for (const record of await db.list<{ storeId?: string }>(kind))
        if (record.storeId) activeStores.add(record.storeId);
    for (const account of await db.list<User & Record<string, unknown>>(
      "users",
    )) {
      if (account.role !== "customer") continue;
      const shop = stores.find(
        (store) => store.id === account.storeId && store.ownerId === account.id,
      );
      const legacyName = account.shopName ?? account.storeName ?? shop?.name;
      const companyName =
        typeof account.companyName === "string"
          ? account.companyName
          : typeof legacyName === "string"
            ? legacyName.trim().slice(0, 120)
            : "";
      const profile = customerCompanyProfile(account, companyName);
      // Retire customer-only placeholder shop details without changing active cafes.
      if (shop && !activeStores.has(shop.id)) {
        delete profile.storeId;
        await db.put("stores", { ...shop, address: "" });
      }
      await db.put("users", profile);
    }
    await db.put("migrations", { id, completedAt: Date.now() });
  });
}
