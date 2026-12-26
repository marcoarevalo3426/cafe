import { createHash } from "node:crypto";
import type { Storage } from "./storage";

export const menuAssetPath = (hash: string) => `/api/menu-assets/${hash}`;
export function menuAssetHash(value: string) {
  return /^\/api\/menu-assets\/([a-f0-9]{64})$/.exec(value)?.[1];
}
export function imageContentType(bytes: Buffer) {
  if (
    bytes.subarray(0, 4).toString() === "RIFF" &&
    bytes.subarray(8, 12).toString() === "WEBP"
  )
    return "image/webp";
  if (
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return "image/jpeg";
  throw new Error("Invalid menu image format.");
}
export async function storeMenuImage(db: Storage, image: string) {
  if (menuAssetHash(image)) return image;
  const match =
    /^data:image\/(?:webp|png|jpe?g);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      image,
    );
  if (!match) throw new Error("Invalid menu image.");
  const bytes = Buffer.from(match[1], "base64");
  if (bytes.length > 1_048_576 || bytes.toString("base64") !== match[1])
    throw new Error("Invalid menu image size.");
  imageContentType(bytes);
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (db.putAsset) await db.putAsset(hash, bytes);
  else await db.put("menuAssets", { id: hash, data: bytes.toString("base64") });
  return menuAssetPath(hash);
}
export async function readMenuImage(db: Storage, hash: string) {
  const bytes = db.getAsset
    ? await db.getAsset(hash)
    : await db
        .get<{ data: string }>("menuAssets", hash)
        .then((row) => (row ? Buffer.from(row.data, "base64") : undefined));
  if (bytes && createHash("sha256").update(bytes).digest("hex") === hash)
    return bytes;
}

// Explicit, resumable migration. Assets are verified before removing inline data;
// only unchanged menu records are updated inside the normal serializable transaction.
export async function migrateMenuImages(db: Storage) {
  const menu = await db.list<{ id: string; image?: string }>("menu");
  let migrated = 0;
  for (const item of menu) {
    if (!item.image?.startsWith("data:")) continue;
    const url = await storeMenuImage(db, item.image);
    const hash = menuAssetHash(url)!;
    if (!(await readMenuImage(db, hash)))
      throw new Error("Menu asset verification failed.");
    await db.atomic(async () => {
      const current = await db.get<typeof item>("menu", item.id);
      if (current && current.image === item.image) {
        await db.put<typeof item>("menu", { ...current, image: url });
        migrated++;
      }
    });
  }
  return { migrated };
}
