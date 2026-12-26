import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";

export function assetRestoreTransactions(table, items, rows) {
  const groups = new Map();
  for (const item of items) {
    const match = /^cafe:menu-asset:([a-f0-9]{64})$/.exec(item.pk?.S ?? "");
    if (!match) continue;
    assert(
      /^\d{6}$/.test(item.sk?.S ?? "") && typeof item.payload?.B === "string",
      "Invalid menu asset chunk.",
    );
    const parts = groups.get(match[1]) ?? [];
    parts.push(item);
    groups.set(match[1], parts);
  }
  const needed = new Set(
    (rows.menu ?? [])
      .map(
        (item) =>
          /^\/api\/menu-assets\/([a-f0-9]{64})$/.exec(item.image ?? "")?.[1],
      )
      .filter(Boolean),
  );
  return [...needed].map((hash) => {
    const parts = groups.get(hash);
    assert(parts?.length, "Bundle is missing a referenced menu image.");
    parts.sort((a, b) => a.sk.S.localeCompare(b.sk.S));
    parts.forEach((part, index) =>
      assert.equal(
        part.sk.S,
        String(index).padStart(6, "0"),
        "Missing menu image chunk.",
      ),
    );
    const bytes = Buffer.concat(
      parts.map((part) => Buffer.from(part.payload.B, "base64")),
    );
    assert(
      bytes.length <= 1048576 &&
        createHash("sha256").update(bytes).digest("hex") === hash,
      "Invalid menu asset checksum.",
    );
    return {
      TransactItems: parts.map((Item) => ({
        Put: {
          TableName: table,
          Item,
          ConditionExpression: "attribute_not_exists(pk)",
        },
      })),
      ClientRequestToken: randomUUID(),
    };
  });
}
import { execFileSync } from "node:child_process";

export function aws(args, { region, profile } = {}) {
  try {
    return JSON.parse(
      execFileSync(
        "aws",
        [
          ...args,
          "--output",
          "json",
          "--no-cli-pager",
          "--cli-binary-format",
          "base64",
          ...(region ? ["--region", region] : []),
          ...(profile ? ["--profile", profile] : []),
        ],
        {
          encoding: "utf8",
          maxBuffer: 128 * 1024 * 1024,
          stdio: ["ignore", "pipe", "pipe"],
        },
      ) || "{}",
    );
  } catch (error) {
    const code = String(error.stderr ?? "").match(
      /An error occurred \(([^)]+)\)/,
    )?.[1];
    throw new Error(
      `AWS ${args[0]} ${args[1]} failed${code ? ` (${code})` : ""}. Check the selected profile and permissions.`,
    );
  }
}

export function decodeSnapshot(items) {
  const chunks = new Map();
  for (const item of items) {
    if (item.pk?.S !== "cafe" || item.sk?.S === "meta") continue;
    const match = /^data#([A-Za-z0-9_-]{1,40})#(\d{6})$/.exec(item.sk?.S ?? "");
    assert(
      match && typeof item.payload?.B === "string",
      "Unsupported database item; keep the raw backup and review its schema.",
    );
    const [, kind, index] = match;
    const parts = chunks.get(kind) ?? [];
    parts.push({
      index: Number(index),
      data: Buffer.from(item.payload.B, "base64"),
    });
    chunks.set(kind, parts);
  }
  const rows = {};
  for (const [kind, pieces] of chunks) {
    pieces.sort((a, b) => a.index - b.index);
    pieces.forEach((part, index) =>
      assert.equal(part.index, index, "Missing or duplicated database chunk."),
    );
    rows[kind] = JSON.parse(
      Buffer.concat(pieces.map((part) => part.data)).toString("utf8"),
    );
    assert(Array.isArray(rows[kind]), "Invalid database collection.");
  }
  return rows;
}

export const excludedRestoreKinds = [
  "sessions",
  "otp",
  "jobs",
  "devices",
  "pushReceipts",
  "paymentForms",
  "testingCards",
];

export function prepareAccountRestore(source) {
  assert(
    !(source.checkouts ?? []).some(
      (c) => c.status === "pending" && (c.stripeId || c.square),
    ),
    "Pending online payments exist. Resolve them on the source app and create a fresh bundle before restoring.",
  );
  const rows = structuredClone(
    Object.fromEntries(
      Object.entries(source).filter(
        ([kind]) => !excludedRestoreKinds.includes(kind),
      ),
    ),
  );
  for (const [kind, records] of Object.entries(rows)) {
    assert(
      /^[A-Za-z0-9_-]{1,40}$/.test(kind) && Array.isArray(records),
      "Invalid collection.",
    );
    const ids = new Set();
    for (const record of records) {
      assert(
        typeof record.id === "string" && record.id && !ids.has(record.id),
        "Missing or duplicate record ID.",
      );
      ids.add(record.id);
    }
  }
  return rows;
}

// Same chunks and atomic limits as server/dynamodb.ts. Conditional writes refuse
// to overwrite a target item, even if another process writes after preflight.
export function restoreTransaction(table, rows) {
  const items = [];
  let bytes = 0;
  for (const [kind, records] of Object.entries(rows)) {
    if (!records.length) continue;
    const data = Buffer.from(JSON.stringify(records));
    for (
      let offset = 0, index = 0;
      offset < data.length;
      offset += 300000, index++
    ) {
      const payload = data.subarray(offset, offset + 300000);
      items.push({
        Put: {
          TableName: table,
          Item: {
            pk: { S: "cafe" },
            sk: { S: `data#${kind}#${String(index).padStart(6, "0")}` },
            payload: { B: payload.toString("base64") },
          },
          ConditionExpression: "attribute_not_exists(pk)",
        },
      });
      bytes += payload.length + 256;
    }
  }
  assert(
    items.length <= 99 && bytes <= 3500000,
    "Restore exceeds this small app's atomic import limit (99 chunks / 3.5 MB). No import was attempted.",
  );
  items.push({
    Put: {
      TableName: table,
      Item: {
        pk: { S: "cafe" },
        sk: { S: "meta" },
        revision: { S: randomUUID() },
      },
      ConditionExpression: "attribute_not_exists(pk)",
    },
  });
  return { TransactItems: items, ClientRequestToken: randomUUID() };
}

export function pausedTemplate(template) {
  const copy = structuredClone(template);
  for (const name of [
    "ApiFunction",
    "WorkerFunction",
    ...(copy.Resources.MonitorFunction ? ["MonitorFunction"] : []),
  ]) {
    assert.equal(copy.Resources[name].Type, "AWS::Lambda::Function");
    copy.Resources[name].Properties.ReservedConcurrentExecutions = 0;
    copy.Resources[name].Metadata ??= {};
    copy.Resources[name].Metadata["com.aws.cloudformation.Context"] = {
      why: "Temporary cross-account restore: prevent API and worker execution until imported data has been verified",
      must: [
        "Reactivate using the original template only after verification; do not replay sessions, OTPs or queued notifications",
      ],
    };
  }
  assert.equal(copy.Resources.WorkerSchedule.Type, "AWS::Events::Rule");
  copy.Resources.WorkerSchedule.Properties.State = "DISABLED";
  for (const name of ["MonitorSchedule", "MonitorAlarmRule"])
    if (copy.Resources[name])
      copy.Resources[name].Properties.State = "DISABLED";
  copy.Metadata ??= {};
  copy.Metadata.AWSToolsMetrics ??= {};
  copy.Metadata.AWSToolsMetrics.AWSAgentToolkit = "aws-cloudformation@3";
  return copy;
}

export function runtimeTableName(template, stack) {
  const logicalId = template.Outputs?.Table?.Value?.Ref;
  const resource = template.Resources?.[logicalId];
  assert.equal(
    resource?.Type,
    "AWS::DynamoDB::Table",
    "Missing active database output.",
  );
  const name = resource.Properties?.TableName;
  const resolved =
    typeof name === "string"
      ? name
      : typeof name?.["Fn::Sub"] === "string"
        ? name["Fn::Sub"].replaceAll("${AWS::StackName}", stack)
        : "";
  assert(
    /^[A-Za-z0-9_.-]{3,255}$/.test(resolved),
    "Unsupported active table name.",
  );
  return resolved;
}

export async function scanTable(call, table) {
  const items = [];
  let cursor;
  do {
    const page = await call([
      "dynamodb",
      "scan",
      "--table-name",
      table,
      "--consistent-read",
      "--no-paginate",
      ...(cursor ? ["--exclusive-start-key", JSON.stringify(cursor)] : []),
    ]);
    items.push(...(page.Items ?? []));
    cursor = page.LastEvaluatedKey;
  } while (cursor && Object.keys(cursor).length);
  return items;
}

export async function consistentSnapshot(call, table) {
  const revision = async () =>
    (
      await call([
        "dynamodb",
        "get-item",
        "--table-name",
        table,
        "--consistent-read",
        "--key",
        JSON.stringify({ pk: { S: "cafe" }, sk: { S: "meta" } }),
      ])
    ).Item?.revision?.S ?? "";
  for (let attempt = 0; attempt < 12; attempt++) {
    const before = await revision();
    const items = await scanTable(call, table);
    if (before === (await revision()))
      return { revision: before, Items: items };
  }
  throw new Error(
    "Source database kept changing; retry the export during a quiet period. No source data was changed.",
  );
}
