// Standalone Node 24+ unlock tool. No npm packages or AWS credentials required.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { readFile, writeFile, mkdir, rm, lstat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { resolve, dirname, isAbsolute, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import assert from "node:assert/strict";

const magic = Buffer.from("NEPCAFE1\n");
const derive = (password, salt) => {
  assert(
    typeof password === "string" && password.length >= 32,
    "Use the generated migration key file (at least 32 characters).",
  );
  return scryptSync(password, salt, 32, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
};
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");
export function seal(data, password) {
  const salt = randomBytes(16),
    iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive(password, salt), iv);
  cipher.setAAD(magic);
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([magic, salt, iv, cipher.getAuthTag(), encrypted]);
}
export function unseal(data, password) {
  assert(
    data.length > 52 && data.subarray(0, 9).equals(magic),
    "Unsupported migration archive.",
  );
  const decipher = createDecipheriv(
    "aes-256-gcm",
    derive(password, data.subarray(9, 25)),
    data.subarray(25, 37),
  );
  decipher.setAAD(magic);
  decipher.setAuthTag(data.subarray(37, 53));
  return Buffer.concat([decipher.update(data.subarray(53)), decipher.final()]);
}
export function safeRelative(path) {
  assert(
    typeof path === "string" &&
      path &&
      !isAbsolute(path) &&
      !path.includes("\\") &&
      !path.split("/").includes(".."),
    "Unsafe archive path.",
  );
  return path;
}
export async function verifyManifest(root) {
  const manifest = JSON.parse(
    await readFile(resolve(root, "manifest.json"), "utf8"),
  );
  assert.equal(manifest.format, "nep-cafe-migration-v1");
  for (const [name, hash] of Object.entries(manifest.files)) {
    safeRelative(name);
    const path = resolve(root, name);
    assert(
      path.startsWith(resolve(root) + sep) && (await lstat(path)).isFile(),
      "Missing or unsafe bundle file.",
    );
    assert.equal(
      sha256(await readFile(path)),
      hash,
      `Bundle file checksum mismatch: ${name}`,
    );
  }
  return manifest;
}
async function main() {
  const { values } = parseArgs({
    options: {
      archive: { type: "string" },
      "key-file": { type: "string" },
      output: { type: "string" },
    },
  });
  assert(
    values.archive && values["key-file"] && values.output,
    "Usage: node UNLOCK.mjs --archive FILE.cafe-backup --key-file FILE.migration-key --output NEW_FOLDER",
  );
  const output = resolve(values.output);
  const decrypted = unseal(
    await readFile(values.archive),
    (await readFile(values["key-file"], "utf8")).trim(),
  );
  await mkdir(output, { mode: 0o700 }); // refuses an existing directory
  const temporary = resolve(
    dirname(output),
    `.cafe-unlock-${randomBytes(12).toString("hex")}.tgz`,
  );
  try {
    await writeFile(temporary, decrypted, { mode: 0o600, flag: "wx" });
    for (const name of execFileSync("tar", ["-tzf", temporary], {
      encoding: "utf8",
    })
      .trim()
      .split("\n"))
      safeRelative(name);
    const types = execFileSync("tar", ["-tvzf", temporary], {
      encoding: "utf8",
    })
      .trim()
      .split("\n");
    assert(
      types.every((line) => /^[d-]/.test(line)),
      "Archive links and special files are not allowed.",
    );
    execFileSync("tar", ["-xzf", temporary, "-C", output]);
    const manifest = await verifyManifest(output);
    console.log(
      `Unlocked and verified ${Object.keys(manifest.files).length} files. Read ${resolve(output, "RESTORE.md")}.`,
    );
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  } finally {
    await rm(temporary, { force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error(
      "Unlock failed: check the key, archive integrity, output path and available disk space.",
    );
    process.exitCode = 1;
  });
