import type { Storage } from "./storage";
import type { Store } from "../src/types";
import { createHash } from "node:crypto";
export interface CafeLocation {
  id: string;
  latitude: number;
  longitude: number;
}
export function cafeLocationKey(store: Pick<Store, "id" | "address">) {
  return createHash("sha256")
    .update(store.id + ":" + store.address)
    .digest("hex");
}
export async function cafeLocation(
  db: Storage,
  store: Store,
  request: typeof fetch = fetch,
  cacheOnly = false,
  retryMissing = false,
): Promise<CafeLocation | undefined> {
  if (store.registrationPending || !store.address.trim()) return;
  const id = cafeLocationKey(store);
  const cached = await db.get<{
    id: string;
    expires: number;
    location?: CafeLocation;
  }>("cafeLocations", id);
  if (
    cached &&
    cached.expires > Date.now() &&
    (cached.location || !retryMissing)
  )
    return cached.location;
  if (cacheOnly) return;
  let location: CafeLocation | undefined;
  try {
    const url = new URL(
      process.env.CAFE_GEOCODER_URL ?? "https://photon.komoot.io/api/",
    );
    url.searchParams.set("q", store.address);
    url.searchParams.set("limit", "1");
    const response = await request(url, { signal: AbortSignal.timeout(4000) });
    if (response.ok) {
      const data = await response.json();
      const [longitude, latitude] =
        data.features?.[0]?.geometry?.coordinates ?? [];
      if (
        Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        Math.abs(latitude) <= 90 &&
        Math.abs(longitude) <= 180
      )
        location = { id: store.id, latitude, longitude };
    }
  } catch {
    /* Keep cafe search available when the geocoder is offline. */
  }
  await db.put("cafeLocations", {
    id,
    expires: Date.now() + (location ? 30 * 86400000 : 3600000),
    ...(location ? { location } : {}),
  });
  return location;
}
let running: Promise<CafeLocation[]> | undefined;
export async function cafeLocations(
  db: Storage,
  request: typeof fetch = fetch,
) {
  if (running) return running;
  const work = async () => {
    const result: CafeLocation[] = [];
    let lookups = 0;
    for (const store of (await db.list<Store>("stores")).slice(0, 100)) {
      if (store.registrationPending || !store.address.trim()) continue;
      const cached = await db.get<{
        id: string;
        expires: number;
        location?: CafeLocation;
      }>("cafeLocations", cafeLocationKey(store));
      if (cached && cached.expires > Date.now()) {
        if (cached.location) result.push(cached.location);
        continue;
      }
      if (lookups++ >= 3) continue;
      const location = await cafeLocation(db, store, request);
      if (location) result.push(location);
      // Cached results prevent repeated lookups across API invocations.
    }
    return result;
  };
  running = work();
  try {
    return await running;
  } finally {
    running = undefined;
  }
}
