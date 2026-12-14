import type { Storage } from "./storage";
import type { Store } from "../src/types";
import { createHash } from "node:crypto";
export interface CafeLocation {
  id: string;
  latitude: number;
  longitude: number;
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
      if (!store.address.trim()) continue;
      const id = createHash("sha256")
        .update(store.id + ":" + store.address)
        .digest("hex");
      const cached = await db.get<{
        id: string;
        expires: number;
        location?: CafeLocation;
      }>("cafeLocations", id);
      if (cached && cached.expires > Date.now()) {
        if (cached.location) result.push(cached.location);
        continue;
      }
      if (lookups++ >= 3) continue;
      // Only public cafe addresses are geocoded. Visitor coordinates stay on the device.
      let location: CafeLocation | undefined;
      try {
        const url = new URL(
          process.env.CAFE_GEOCODER_URL ?? "https://photon.komoot.io/api/",
        );
        url.searchParams.set("q", store.address);
        url.searchParams.set("limit", "1");
        const response = await request(url, {
          signal: AbortSignal.timeout(4000),
        });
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
        /* Search continues to work when geocoding is unavailable. */
      }
      await db.put("cafeLocations", {
        id,
        expires: Date.now() + (location ? 30 * 86400000 : 3600000),
        ...(location ? { location } : {}),
      });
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
