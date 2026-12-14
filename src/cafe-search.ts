import type { Store } from "./types";
export interface Coordinates {
  latitude: number;
  longitude: number;
}
export function distanceKm(a: Coordinates, b: Coordinates) {
  const rad = (n: number) => (n * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function searchCafes(
  stores: Store[],
  query: string,
  position?: Coordinates,
  locations: (Coordinates & { id: string })[] = [],
) {
  const term = query.trim().toLocaleLowerCase();
  return stores
    .filter((s) => `${s.name} ${s.address}`.toLocaleLowerCase().includes(term))
    .map((store) => {
      const coordinates = locations.find((p) => p.id === store.id);
      return {
        store,
        distance:
          position && coordinates
            ? distanceKm(position, coordinates)
            : undefined,
      };
    })
    .sort(
      (a, b) =>
        (a.distance ?? Infinity) - (b.distance ?? Infinity) ||
        a.store.name.localeCompare(b.store.name),
    );
}
