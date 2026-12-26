import { Database } from "../server/db";
import { DynamoDatabase } from "../server/dynamodb";
import { migrateMenuImages } from "../server/menu-assets";
import type { MenuItem } from "../src/types";

async function main() {
  const db = process.env.DYNAMODB_TABLE ? new DynamoDatabase() : new Database();
  try {
    const items = await db.list<MenuItem>("menu");
    console.log(
      JSON.stringify({
        menuItems: items.length,
        inlineImages: items.filter((item) => item.image?.startsWith("data:"))
          .length,
      }),
    );
    if (process.argv.includes("--apply"))
      console.log(JSON.stringify(await migrateMenuImages(db)));
  } finally {
    await db.close();
  }
}
void main().catch(() => {
  console.error(
    "Menu image migration stopped. Check database access and image validity; existing records are preserved until each asset is verified.",
  );
  process.exitCode = 1;
});
