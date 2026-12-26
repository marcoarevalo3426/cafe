import test from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  decodeSnapshot,
  prepareAccountRestore,
  restoreTransaction,
  pausedTemplate,
  consistentSnapshot,
  runtimeTableName,
} from "../scripts/account-migration.mjs";
import {
  seal,
  unseal,
  safeRelative,
  sha256,
  verifyManifest,
} from "../scripts/migration-archive.mjs";

test("restore follows the active table output for current and older templates", async () => {
  const template = JSON.parse(await readFile("infra/aws-test.json", "utf8"));
  assert.equal(
    runtimeTableName(template, "anchortag-cafe-production"),
    "anchortag-cafe-production-data",
  );
  template.Outputs.Table.Value.Ref = "TestData";
  assert.equal(runtimeTableName(template, "old-stack"), "nep-old-stack-data");
  template.Resources.TestData.Properties.TableName = {
    "Fn::Sub": "${Unknown}-data",
  };
  assert.throws(() => runtimeTableName(template, "fresh-stack"));
});

test("all production writers and roles use the active shared table while rollback tables stay retained", async () => {
  const template = JSON.parse(await readFile("infra/aws-test.json", "utf8"));
  for (const name of ["ApiFunction", "WorkerFunction", "MonitorFunction"]) {
    const env = template.Resources[name].Properties.Environment.Variables;
    assert.deepEqual(env.DYNAMODB_TABLE, { Ref: "ProductionData" });
    assert.deepEqual(env.MONITORING_TABLE, { Ref: "ProductionData" });
  }
  for (const name of ["RuntimeRole", "WorkerRole", "MonitorRole"]) {
    const statements =
      template.Resources[name].Properties.Policies[0].PolicyDocument.Statement;
    assert.deepEqual(
      statements.find((s: any) => s.Sid === "TestDatabase").Resource,
      { "Fn::GetAtt": ["ProductionData", "Arn"] },
    );
  }
  for (const name of ["Data", "TestData", "ProductionData"]) {
    assert.equal(template.Resources[name].DeletionPolicy, "Retain");
    assert.equal(template.Resources[name].UpdateReplacePolicy, "Retain");
    assert.equal(
      template.Resources[name].Properties.SSESpecification.SSEEnabled,
      true,
    );
  }
});

test("migration archive authenticates data and rejects wrong keys and tampering", () => {
  const key = "a".repeat(43),
    plain = Buffer.from("private customer data and configuration");
  const encrypted = seal(plain, key);
  assert(!encrypted.includes(plain));
  assert.deepEqual(unseal(encrypted, key), plain);
  assert.throws(() => unseal(encrypted, "b".repeat(43)));
  const corrupt = Buffer.from(encrypted);
  corrupt[corrupt.length - 1] ^= 1;
  assert.throws(() => unseal(corrupt, key));
  assert.throws(() => seal(plain, "short"));
});

test("restore preserves business data, cafe images and encrypted payment config without replaying notifications or sessions", () => {
  const data = {
    users: [{ id: "u", email: "customer@example.invalid" }],
    stores: [{ id: "s", ownerId: "u", banner: "data:image/webp;base64,test" }],
    vouchers: [{ id: "v", code: "123456", balance: 1500 }],
    paymentIntegrations: [{ id: "s", encryptedToken: "encrypted-value" }],
    savedCards: [{ id: "card", provider: "square" }],
    checkouts: [
      { id: "cash", status: "pending", payload: { cashPending: true } },
    ],
    sessions: [{ id: "session" }],
    otp: [{ id: "otp" }],
    jobs: [{ id: "job" }],
    devices: [{ id: "push" }],
    paymentForms: [{ id: "form" }],
    testingCards: [{ id: "test" }],
  };
  const restored = prepareAccountRestore(data);
  for (const kind of [
    "users",
    "stores",
    "vouchers",
    "paymentIntegrations",
    "savedCards",
    "checkouts",
  ])
    assert.deepEqual(restored[kind], data[kind as keyof typeof data]);
  for (const kind of [
    "sessions",
    "otp",
    "jobs",
    "devices",
    "paymentForms",
    "testingCards",
  ])
    assert(!(kind in restored));
  assert.equal(data.sessions.length, 1);
  assert.throws(
    () =>
      prepareAccountRestore({
        checkouts: [{ id: "online", status: "pending", square: {} }],
      }),
    /Pending online/,
  );
  assert.throws(
    () =>
      prepareAccountRestore({
        checkouts: [{ id: "online", status: "pending", stripeId: "pay" }],
      }),
    /Pending online/,
  );
});

test("database restore round-trips split UTF-8 chunks and uses atomic no-overwrite conditions", () => {
  const rows = {
    stores: [{ id: "s", name: "é".repeat(300003) }],
    vouchers: [{ id: "v", balance: 2350 }],
  };
  const transaction = restoreTransaction("new-table", rows);
  for (const action of transaction.TransactItems) {
    assert.equal(action.Put.TableName, "new-table");
    assert.equal(action.Put.ConditionExpression, "attribute_not_exists(pk)");
  }
  assert.deepEqual(
    decodeSnapshot(
      transaction.TransactItems.map((action: any) => action.Put.Item),
    ),
    rows,
  );
  assert.throws(
    () =>
      restoreTransaction("new-table", {
        stores: [{ id: "big", name: "a".repeat(3500001) }],
      }),
    /atomic import limit/,
  );
  assert.throws(
    () => decodeSnapshot([{ pk: { S: "cafe" }, sk: { S: "unknown" } }]),
    /Unsupported/,
  );
});

test("source export follows pagination and retries a changing revision without writing source data", async () => {
  let revisionReads = 0,
    scans = 0;
  const calls: string[][] = [];
  const snapshot = await consistentSnapshot(async (args: string[]) => {
    calls.push(args);
    if (args[1] === "get-item") {
      revisionReads++;
      return { Item: { revision: { S: revisionReads === 1 ? "old" : "new" } } };
    }
    scans++;
    return args.includes("--exclusive-start-key")
      ? { Items: [{ id: 2 }] }
      : { Items: [{ id: 1 }], LastEvaluatedKey: { pk: { S: "next" } } };
  }, "source-table");
  assert.equal(scans, 4);
  assert.equal(snapshot.revision, "new");
  assert.deepEqual(snapshot.Items, [{ id: 1 }, { id: 2 }]);
  assert(
    calls.every(
      (args) =>
        ["scan", "get-item"].includes(args[1]) &&
        args.includes("--consistent-read"),
    ),
  );
});

test("paused restore changes only execution controls and retains database protection", async () => {
  const template = JSON.parse(await readFile("infra/aws-test.json", "utf8"));
  const paused = pausedTemplate(template);
  assert.equal(
    paused.Resources.ApiFunction.Properties.ReservedConcurrentExecutions,
    0,
  );
  assert.equal(
    paused.Resources.WorkerFunction.Properties.ReservedConcurrentExecutions,
    0,
  );
  assert.equal(paused.Resources.WorkerSchedule.Properties.State, "DISABLED");
  assert.equal(
    paused.Resources.MonitorFunction.Properties.ReservedConcurrentExecutions,
    0,
  );
  assert.equal(paused.Resources.MonitorSchedule.Properties.State, "DISABLED");
  assert.equal(paused.Resources.MonitorAlarmRule.Properties.State, "DISABLED");
  assert.deepEqual(paused.Resources.TestData, template.Resources.TestData);
  assert.deepEqual(
    paused.Resources.RuntimeRole,
    template.Resources.RuntimeRole,
  );
  assert.equal(
    template.Resources.ApiFunction.Properties.ReservedConcurrentExecutions,
    10,
  );
  assert.equal(template.Resources.WorkerSchedule.Properties.State, "ENABLED");
});

test("bundle verification detects missing or changed files and unsafe paths", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cafe-manifest-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "app"));
  await writeFile(join(root, "app/file.txt"), "known source");
  await writeFile(
    join(root, "manifest.json"),
    JSON.stringify({
      format: "nep-cafe-migration-v1",
      files: { "app/file.txt": sha256(Buffer.from("known source")) },
    }),
  );
  await verifyManifest(root);
  await writeFile(join(root, "app/file.txt"), "changed");
  await assert.rejects(verifyManifest(root), /checksum/);
  for (const name of [
    "../private",
    "/etc/passwd",
    "app/../../private",
    "app\\private",
  ])
    assert.throws(() => safeRelative(name));
});

test("restore CLI plan is read-only and refuses the source account, wrong credentials and existing destination stacks", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cafe-restore-plan-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const folder of ["app/infra", "database", "configuration", "bin"])
    await mkdir(join(root, folder), { recursive: true });
  const sourceFiles: Record<string, string> = {
    "app/infra/aws-test.json": await readFile("infra/aws-test.json", "utf8"),
    "database/live-dynamodb.json": JSON.stringify({
      snapshot: {
        Items: restoreTransaction("source", {
          users: [{ id: "u", email: "test@example.invalid" }],
        }).TransactItems.map((action: any) => action.Put.Item),
      },
    }),
    "configuration/runtime.json": JSON.stringify({
      SMTP_USER: "fixture-user",
      SMTP_PASSWORD: "fixture-password",
      TEST_EMAIL_SIGN_IN: "disabled",
    }),
  };
  for (const [name, value] of Object.entries(sourceFiles))
    await writeFile(join(root, name), value);
  await writeFile(
    join(root, "manifest.json"),
    JSON.stringify({
      format: "nep-cafe-migration-v1",
      source: { account: "111111111111" },
      files: Object.fromEntries(
        Object.entries(sourceFiles).map(([name, value]) => [
          name,
          sha256(value),
        ]),
      ),
    }),
  );
  const log = join(root, "calls.jsonl");
  await writeFile(
    join(root, "bin/aws"),
    `#!/usr/bin/env node
const fs=require('node:fs'); const args=process.argv.slice(2); fs.appendFileSync(process.env.CAFE_TEST_CALLS, JSON.stringify(args)+'\\n');
const action=args[0]+' '+args[1];
const results={'sts get-caller-identity':{Account:process.env.CAFE_TEST_ACCOUNT},'cloudformation list-stacks':{StackSummaries:process.env.CAFE_TEST_EXISTING==='1'?[{StackName:'fresh-cafe',StackStatus:'CREATE_COMPLETE'}]:[]},'dynamodb list-tables':{TableNames:[]},'ssm describe-parameters':{Parameters:[]}};
if(!results[action]){process.stderr.write('Unexpected AWS mutation');process.exit(1)}
process.stdout.write(JSON.stringify(results[action]));
`,
    { mode: 0o700 },
  );
  const script = join(process.cwd(), "scripts/restore-aws-account.mjs");
  const run = (account: string, extra: Record<string, string> = {}) =>
    spawnSync(
      process.execPath,
      [script, "--bundle", root, "--account", account, "--stack", "fresh-cafe"],
      {
        cwd: join(root, "app"),
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: join(root, "bin") + ":" + process.env.PATH,
          CAFE_TEST_CALLS: log,
          CAFE_TEST_ACCOUNT: "222222222222",
          ...extra,
        },
      },
    );
  assert.notEqual(run("111111111111").status, 0);
  assert.notEqual(run("333333333333").status, 0);
  assert.notEqual(run("222222222222", { CAFE_TEST_EXISTING: "1" }).status, 0);
  const plan = run("222222222222");
  assert.equal(plan.status, 0, plan.stderr);
  assert.equal(JSON.parse(plan.stdout).mode, "plan");
  const calls = (await readFile(log, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert(
    calls.length > 0 &&
      calls.every((args) =>
        [
          "get-caller-identity",
          "list-stacks",
          "list-tables",
          "describe-parameters",
        ].includes(args[1]),
      ),
  );
});
