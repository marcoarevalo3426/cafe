import { build } from "esbuild";
import { mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
await rm("build/aws", { recursive: true, force: true });
await mkdir("build/aws", { recursive: true });
await build({
  entryPoints: ["server/lambda.ts"],
  outfile: "build/aws/index.cjs",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  minify: true,
  external: ["sharp", "heic-decode"],
  sourcemap: false,
  logLevel: "info",
});
// Native image processing must match Lambda's Linux ARM64 runtime, rather
// than the developer's machine. Keep these packages out of the JS bundle.
const { dependencies } = JSON.parse(await readFile("package.json", "utf8"));
await writeFile(
  "build/aws/package.json",
  JSON.stringify({
    private: true,
    dependencies: {
      sharp: dependencies.sharp,
      "heic-decode": dependencies["heic-decode"],
    },
  }),
);
execFileSync(
  "npm",
  [
    "install",
    "--os=linux",
    "--cpu=arm64",
    "--libc=glibc",
    "--omit=dev",
    "--include=optional",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
  ],
  { cwd: "build/aws", stdio: "inherit" },
);
await rm("build/lambda.zip", { force: true });
execFileSync(
  "zip",
  ["-q", "-r", "../lambda.zip", "index.cjs", "package.json", "node_modules"],
  { cwd: "build/aws" },
);
