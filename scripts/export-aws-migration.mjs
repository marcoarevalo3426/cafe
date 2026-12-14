import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  readFile,
  writeFile,
  mkdir,
  rm,
  readdir,
  copyFile,
  chmod,
  lstat,
} from "node:fs/promises";
import { resolve, join } from "node:path";
import { randomBytes } from "node:crypto";
import { parseArgs, parseEnv } from "node:util";
import {
  aws,
  consistentSnapshot,
  decodeSnapshot,
  prepareAccountRestore,
} from "./account-migration.mjs";
import { seal, unseal, sha256 } from "./migration-archive.mjs";
import { exportLocalMySQL } from "./export-local-mysql.mjs";

async function main() {
  process.umask(0o077);
  const { values } = parseArgs({
    options: {
      output: { type: "string" },
      profile: { type: "string" },
    },
  });
  const deployment = JSON.parse(await readFile(".aws-deployment.json", "utf8"));
  const call = (args) =>
    aws(args, { region: deployment.region, profile: values.profile });
  assert.equal(
    call(["sts", "get-caller-identity"]).Account,
    deployment.account,
    "Select the source deployment's AWS account.",
  );
  const git = (args) =>
    execFileSync("git", args, {
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
    });
  assert.equal(
    git(["status", "--porcelain"]).trim(),
    "",
    "Commit all source changes before exporting so the code snapshot is reproducible.",
  );
  const commit = git(["rev-parse", "HEAD"]).trim();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const output = resolve(
    values.output ?? `migration-bundles/nep-cafe-${stamp}`,
  );
  await mkdir(resolve(output, ".."), { recursive: true, mode: 0o700 });
  await mkdir(output, { mode: 0o700 });
  const staging = join(output, ".private-staging");
  await mkdir(staging, { mode: 0o700 });
  const save = async (name, value) => {
    const path = join(staging, name);
    await mkdir(resolve(path, ".."), { recursive: true, mode: 0o700 });
    await writeFile(
      path,
      typeof value === "string" || Buffer.isBuffer(value)
        ? value
        : JSON.stringify(value, null, 2) + "\n",
      { mode: 0o600 },
    );
  };
  try {
    console.log("Exporting revision-checked live database (read-only).");
    const snapshot = await consistentSnapshot(call, deployment.Table);
    const records = decodeSnapshot(snapshot.Items);
    await save("database/live-dynamodb.json", {
      table: deployment.Table,
      region: deployment.region,
      snapshot,
    });
    await save("database/all-records.json", records);
    let restoreReady = true;
    try {
      prepareAccountRestore(records);
    } catch {
      restoreReady = false;
    }
    if (deployment.LegacyTable) {
      await save("database/legacy-dynamodb.json", {
        table: deployment.LegacyTable,
        snapshot: await consistentSnapshot(call, deployment.LegacyTable),
      });
    }
    const config = JSON.parse(
      call([
        "ssm",
        "get-parameter",
        "--name",
        deployment.parameter,
        "--with-decryption",
      ]).Parameter.Value,
    );
    const stack = call([
      "cloudformation",
      "describe-stacks",
      "--stack-name",
      deployment.stack,
    ]).Stacks[0];
    const parameters = Object.fromEntries(
      stack.Parameters.map((p) => [p.ParameterKey, p.ParameterValue]),
    );
    config.TEST_EMAIL_SIGN_IN = parameters.TestEmailSignIn ?? "disabled";
    await save("configuration/runtime.json", config);
    await save("configuration/source-deployment.json", deployment);
    await save("infrastructure/source-stack.json", stack);
    for (const name of [deployment.stack, deployment.artifactStack]) {
      await save(
        `infrastructure/${name}-deployed-template.json`,
        call([
          "cloudformation",
          "get-template",
          "--stack-name",
          name,
          "--template-stage",
          "Original",
        ]).TemplateBody,
      );
    }
    const lambda = await readFile("build/lambda.zip");
    for (const name of [`${deployment.stack}-api`, deployment.Worker]) {
      const functionConfig = call([
        "lambda",
        "get-function-configuration",
        "--function-name",
        name,
      ]);
      assert.equal(
        functionConfig.CodeSha256,
        Buffer.from(sha256(lambda), "hex").toString("base64"),
        "Local Lambda artifact does not match the live release.",
      );
      await save(`infrastructure/${name}-configuration.json`, functionConfig);
    }
    await save("artifacts/lambda.zip", lambda);
    await save("artifacts/website.zip", await readFile("build/website.zip"));
    await save(
      "artifacts/frontend-index.html",
      await readFile("dist/index.html"),
    );

    console.log(
      "Copying committed source, Git history and local configuration.",
    );
    await mkdir(join(staging, "app"), { mode: 0o700 });
    const sourceTar = join(staging, ".source.tar");
    execFileSync("git", [
      "archive",
      "--format=tar",
      "--output",
      sourceTar,
      "HEAD",
    ]);
    execFileSync("tar", ["-xf", sourceTar, "-C", join(staging, "app")]);
    await rm(sourceTar);
    execFileSync(
      "git",
      ["bundle", "create", join(staging, "code-history.bundle"), "--all"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const localEnv = parseEnv(await readFile(".env", "utf8"));
    for (const [source, destination] of [
      [".env", "local.env"],
      [".env.hosting", "hosting.env"],
    ]) {
      const entries = parseEnv(await readFile(source, "utf8"));
      const filtered = Object.entries(entries).filter(
        ([key]) =>
          !/^AWS_(ACCESS_KEY|SECRET|SESSION_TOKEN|SECURITY_TOKEN)/.test(key),
      );
      await save(
        `configuration/${destination}`,
        filtered
          .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
          .join("\n") + "\n",
      );
    }
    const local = await exportLocalMySQL(localEnv);
    await save("database/local-mysql.sql", local.sql);
    await save("database/local-mysql.json", {
      database: local.database,
      tables: local.tables,
    });
    await save(
      "RESTORE.md",
      await readFile("docs/AWS-ACCOUNT-TRANSFER.md", "utf8"),
    );

    const files = {};
    const collect = async (directory, prefix = "") => {
      for (const name of (await readdir(directory)).sort()) {
        const relative = prefix + name,
          path = join(directory, name);
        const stat = await lstat(path);
        if (stat.isDirectory()) await collect(path, `${relative}/`);
        else {
          assert(
            stat.isFile(),
            "Bundle cannot contain symlinks or special files.",
          );
          files[relative] = sha256(await readFile(path));
        }
      }
    };
    await collect(staging);
    const manifest = {
      format: "nep-cafe-migration-v1",
      createdAt: new Date().toISOString(),
      commit,
      source: {
        account: deployment.account,
        region: deployment.region,
        table: deployment.Table,
        website: deployment.Website,
        amplifyJob: deployment.jobId,
      },
      records: Object.fromEntries(
        Object.entries(records).map(([kind, rows]) => [kind, rows.length]),
      ),
      restoreReady,
      localDatabaseIncluded: true,
      files,
    };
    await save("manifest.json", manifest);
    const tar = join(output, ".private.tar.gz");
    execFileSync("tar", ["-czf", tar, "-C", staging, "."]);
    const plain = await readFile(tar),
      password = randomBytes(32).toString("base64url");
    const encrypted = seal(plain, password);
    assert(
      unseal(encrypted, password).equals(plain),
      "Archive encryption verification failed.",
    );
    const archive = join(output, "nep-cafe.cafe-backup"),
      key = join(output, "nep-cafe.migration-key");
    await writeFile(archive, encrypted, { mode: 0o600, flag: "wx" });
    await writeFile(key, password + "\n", { mode: 0o600, flag: "wx" });
    await copyFile("scripts/migration-archive.mjs", join(output, "UNLOCK.mjs"));
    await chmod(join(output, "UNLOCK.mjs"), 0o600);
    await writeFile(
      join(output, "START-HERE.md"),
      `# NEP Cafe transfer\n\nKeep the migration key private and transfer it separately from the archive. No AWS login credentials are included.\n\nRequires Node 24+ and tar to unlock:\n\n\`\`\`sh\nnode UNLOCK.mjs --archive nep-cafe.cafe-backup --key-file nep-cafe.migration-key --output restored-cafe\n\`\`\`\n\nThen follow restored-cafe/RESTORE.md.\n\nArchive SHA-256: ${sha256(encrypted)}\nSource commit: ${commit}\nRestore-ready: ${restoreReady}.\n`,
      { mode: 0o600 },
    );
    await rm(tar, { force: true });
    console.log(
      JSON.stringify({
        output,
        commit,
        archiveSha256: sha256(encrypted),
        records: manifest.records,
        restoreReady,
        localDatabaseIncluded: true,
      }),
    );
  } finally {
    await rm(staging, { recursive: true, force: true });
    await rm(join(output, ".private.tar.gz"), { force: true });
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
