import tzlookup from "@photostructure/tz-lookup";
import { createHash } from "node:crypto";
import type { Storage } from "./storage";
import type { Store } from "../src/types";
import { cafeLocation } from "./cafe-locations";
import { validTimeZone } from "../src/report-timezone";
import { AppError } from "./domain";
export const cafeTimeZoneKey = (address: string) =>
  createHash("sha256").update(address.trim().toLowerCase()).digest("hex");
export async function cachedCafeTimeZone(
  db: Storage,
  store: Store,
): Promise<string | undefined> {
  const cached = await db.get<{
    id: string;
    timeZone: string;
    expires: number;
  }>("cafeTimeZones", cafeTimeZoneKey(store.address));
  if (cached && cached.expires > Date.now() && validTimeZone(cached.timeZone))
    return cached.timeZone;
  const location = await cafeLocation(db, store, fetch, true);
  if (location) {
    try {
      const timeZone = tzlookup(location.latitude, location.longitude);
      if (validTimeZone(timeZone)) return timeZone;
    } catch {}
  }
}
export async function cafeTimeZone(
  db: Storage,
  store: Store,
  request: typeof fetch = fetch,
): Promise<string> {
  const cached = await cachedCafeTimeZone(db, store);
  if (cached) return cached;
  const location = await cafeLocation(db, store, request, false, true);
  if (location) {
    const timeZone = tzlookup(location.latitude, location.longitude);
    if (validTimeZone(timeZone)) {
      await db.put("cafeTimeZones", {
        id: cafeTimeZoneKey(store.address),
        timeZone,
        expires: Date.now() + 30 * 86400000,
      });
      return timeZone;
    }
  }
  throw new AppError(
    "We couldn't determine your cafe's timezone. Check the shop address in Profile and try again.",
    400,
  );
}
