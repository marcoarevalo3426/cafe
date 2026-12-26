import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

async function sources(directory) {
  const files = await readdir(`${directory}/assets`);
  const maps = files.filter((name) => name.endsWith(".js.map"));
  assert(maps.length, `Missing source map for ${directory}.`);
  return (
    await Promise.all(
      maps.map(
        async (name) =>
          JSON.parse(await readFile(`${directory}/assets/${name}`, "utf8"))
            .sources,
      ),
    )
  ).flat();
}
const main = await sources("dist"),
  admin = await sources("dist-admin");
for (const filename of [
  "Admin.tsx",
  "AdminReports.tsx",
  "AdminMonitoring.tsx",
  "AdminPayments.tsx",
  "AdminSquareSettings.tsx",
  "AdminApp.tsx",
  "index.admin.web.tsx",
])
  assert(
    !main.some((source) => source.endsWith(`/src/${filename}`)),
    `${filename} leaked into the main app.`,
  );
assert(
  admin.some((source) => source.endsWith("/src/Admin.tsx")),
  "Admin management is missing.",
);
assert(
  !admin.some((source) => source.endsWith("/src/App.tsx")),
  "Main app shell leaked into the admin app.",
);
assert(
  (await readFile("dist/index.html", "utf8")).includes(
    "<title>My Local Cafe</title>",
  ),
);
assert(
  (await readFile("dist-admin/index.html", "utf8")).includes(
    "<title>My Local Cafe Admin</title>",
  ),
);
console.log(
  "Main/admin entry points, management bundle separation and page titles verified.",
);
