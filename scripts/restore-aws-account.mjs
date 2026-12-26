import assert from "node:assert/strict";
import { readFile, writeFile, mkdir, rm, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import {
  aws,
  assetRestoreTransactions,
  decodeSnapshot,
  prepareAccountRestore,
  pausedTemplate,
  restoreTransaction,
  scanTable,
  runtimeTableName,
} from "./account-migration.mjs";
import { verifyManifest } from "./migration-archive.mjs";
import { publishWebsite } from "./publish-aws.mjs";

async function main() {
  process.umask(0o077);
  const { values } = parseArgs({
    options: {
      bundle: { type: "string" },
      account: { type: "string" },
      profile: { type: "string" },
      configuration: { type: "string" },
      region: { type: "string", default: "ap-southeast-2" },
      stack: { type: "string", default: "cafe-test" },
      apply: { type: "boolean", default: false },
    },
  });
  assert(
    values.bundle &&
      /^\d{12}$/.test(values.account ?? "") &&
      /^[A-Za-z][A-Za-z0-9-]{0,100}$/.test(values.stack),
    "Provide --bundle PATH --account TARGET_12_DIGIT_ID [--profile NAME] [--region REGION] [--stack NAME]. Without --apply this is read-only.",
  );
  const root = await realpath(resolve(values.bundle)),
    manifest = await verifyManifest(root);
  assert.equal(
    resolve("."),
    resolve(root, "app"),
    "Run the restore from the verified bundle's app folder.",
  );
  assert.notEqual(
    values.account,
    manifest.source.account,
    "This command only restores into a different AWS account; it cannot overwrite the source.",
  );
  const call = (args) =>
    aws(args, { region: values.region, profile: values.profile });
  assert.equal(
    call(["sts", "get-caller-identity"]).Account,
    values.account,
    "Selected AWS credentials do not match --account.",
  );
  const raw = JSON.parse(
    await readFile(resolve(root, "database/live-dynamodb.json"), "utf8"),
  );
  const rows = prepareAccountRestore(decodeSnapshot(raw.snapshot.Items));
  restoreTransaction("preflight", rows); // check size and schema before provisioning
  assetRestoreTransactions("preflight", raw.snapshot.Items, rows);
  const template = JSON.parse(await readFile("infra/aws-test.json", "utf8"));
  const paused = pausedTemplate(template);
  // list-stacks errors (including AccessDenied) must not be interpreted as an empty account.
  const existing = call(["cloudformation", "list-stacks"]).StackSummaries ?? [];
  assert(
    !existing.some(
      (s) =>
        [values.stack, `${values.stack}-artifacts`].includes(s.StackName) &&
        s.StackStatus !== "DELETE_COMPLETE",
    ),
    "Destination stack names are already in use. Choose fresh names; existing apps are never overwritten.",
  );
  const table = runtimeTableName(template, values.stack);
  const tables = call(["dynamodb", "list-tables"]).TableNames ?? [];
  assert(
    !tables.includes(table),
    "Destination table already exists. Choose a fresh stack name.",
  );
  const parameter = `/${values.stack}/config`;
  const parameters =
    call([
      "ssm",
      "describe-parameters",
      "--parameter-filters",
      JSON.stringify([{ Key: "Name", Option: "Equals", Values: [parameter] }]),
    ]).Parameters ?? [];
  assert.equal(
    parameters.length,
    0,
    "Destination configuration parameter already exists; choose a fresh stack name.",
  );
  const configurationFile = values.configuration
    ? resolve(values.configuration)
    : resolve(root, "configuration/runtime.json");
  const originalConfig = JSON.parse(
    await readFile(resolve(root, "configuration/runtime.json"), "utf8"),
  );
  const config = JSON.parse(await readFile(configurationFile, "utf8"));
  assert(
    config.SMTP_USER && config.SMTP_PASSWORD,
    "Bundle is missing runtime mail configuration.",
  );
  if (
    (rows.paymentIntegrations ?? []).length ||
    (rows.squareConfigurations ?? []).length
  ) {
    assert(
      /^[a-f\d]{64}$/i.test(config.PAYMENT_ENCRYPTION_KEY ?? ""),
      "The original payment encryption key is required to restore cafe integrations.",
    );
    assert.equal(
      config.PAYMENT_ENCRYPTION_KEY,
      originalConfig.PAYMENT_ENCRYPTION_KEY,
      "Preserve the original payment encryption key when overriding configuration.",
    );
  }
  console.log(
    JSON.stringify({
      mode: values.apply ? "apply" : "plan",
      sourceAccount: manifest.source.account,
      targetAccount: values.account,
      region: values.region,
      stack: values.stack,
      table,
      records: Object.fromEntries(
        Object.entries(rows).map(([kind, records]) => [kind, records.length]),
      ),
      excluded:
        "Sessions, OTPs, notification queue, device tokens, temporary payment forms and test cards",
      sourceUnchanged: true,
    }),
  );
  if (!values.apply) return;
  await mkdir("build", { recursive: true });
  const pausedFile = resolve("build/account-restore-paused.json");
  await writeFile(pausedFile, JSON.stringify(paused, null, 2), { mode: 0o600 });
  const env = {
    ...process.env,
    AWS_EXPECTED_ACCOUNT_ID: values.account,
    AWS_REGION: values.region,
    ...(values.profile ? { AWS_PROFILE: values.profile } : {}),
    CAFE_STACK_NAME: values.stack,
    CAFE_CONFIGURATION_FILE: configurationFile,
    CAFE_TEMPLATE_FILE: pausedFile,
    CAFE_SKIP_PUBLISH: "1",
    TEST_EMAIL_SIGN_IN: config.TEST_EMAIL_SIGN_IN ?? "disabled",
  };
  console.log(
    "Creating the destination with API/worker paused and scheduling disabled. No source AWS resource is changed.",
  );
  execFileSync("npm", ["run", "deploy:aws"], { env, stdio: "inherit" });
  const destination = JSON.parse(
    await readFile(".aws-deployment.json", "utf8"),
  );
  assert.equal(destination.account, values.account);
  assert.equal(destination.Table, table);
  for (const name of [`${values.stack}-api`, destination.Worker])
    assert.equal(
      call(["lambda", "get-function-concurrency", "--function-name", name])
        .ReservedConcurrentExecutions,
      0,
      "Destination must remain paused before import.",
    );
  assert.equal(
    (await scanTable(call, table)).length,
    0,
    "Destination contains data; import stopped without overwriting it.",
  );
  const transactionFile = resolve("build/account-restore-transaction.json");
  try {
    for (const transaction of assetRestoreTransactions(
      table,
      raw.snapshot.Items,
      rows,
    )) {
      await writeFile(transactionFile, JSON.stringify(transaction), {
        mode: 0o600,
      });
      call([
        "dynamodb",
        "transact-write-items",
        "--cli-input-json",
        `file://${transactionFile}`,
      ]);
    }
    await writeFile(
      transactionFile,
      JSON.stringify(restoreTransaction(table, rows)),
      { mode: 0o600 },
    );
    call([
      "dynamodb",
      "transact-write-items",
      "--cli-input-json",
      `file://${transactionFile}`,
    ]);
  } finally {
    await rm(transactionFile, { force: true });
  }
  assert.deepEqual(
    decodeSnapshot(await scanTable(call, table)),
    rows,
    "Imported records do not match. Destination remains paused.",
  );
  console.log(
    "All imported records verified. Activating the original infrastructure template.",
  );
  const stack = call([
    "cloudformation",
    "describe-stacks",
    "--stack-name",
    values.stack,
  ]).Stacks[0];
  execFileSync(
    "aws",
    [
      "cloudformation",
      "deploy",
      "--stack-name",
      values.stack,
      "--template-file",
      "infra/aws-test.json",
      "--s3-bucket",
      destination.bucket,
      "--s3-prefix",
      "cloudformation",
      "--capabilities",
      "CAPABILITY_IAM",
      "--no-fail-on-empty-changeset",
      "--parameter-overrides",
      ...stack.Parameters.map((p) => `${p.ParameterKey}=${p.ParameterValue}`),
      "--region",
      values.region,
      ...(values.profile ? ["--profile", values.profile] : []),
    ],
    { env, stdio: "inherit" },
  );
  // publishWebsite's AWS subprocesses use the environment/default profile.
  if (values.profile) process.env.AWS_PROFILE = values.profile;
  await publishWebsite(destination);
  const response = await fetch(destination.Website + "/health", {
    signal: AbortSignal.timeout(30000),
  });
  assert(
    response.ok && (await response.json()).ok,
    "Deployment finished but the public health check failed.",
  );
  console.log(
    `Restore complete: ${destination.Website}. Source app and source data were not modified.`,
  );
}
main().catch((error) => {
  console.error(error.message);
  console.error(
    "If destination creation already started, inspect its stack before retrying. Import failures leave the API/worker paused; no automatic teardown or source changes are performed.",
  );
  process.exitCode = 1;
});
