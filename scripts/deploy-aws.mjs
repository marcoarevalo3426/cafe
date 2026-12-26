import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

const account = process.env.AWS_EXPECTED_ACCOUNT_ID ?? "375033595717";
const region = process.env.AWS_REGION ?? "ap-southeast-2";
const stack = process.env.CAFE_STACK_NAME ?? "cafe-test";
const parameter = `/${stack}/config`;
if (!/^\d{12}$/.test(account) || !/^[A-Za-z][A-Za-z0-9-]{0,100}$/.test(stack))
  throw new Error("Choose a valid expected AWS account ID and stack name.");
const run = (args, options = {}) =>
  execFileSync("aws", [...args, "--region", region, "--output", "json"], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    ...options,
  });
const json = (args) => JSON.parse(run(args));
const deploy = (name, file, params = [], templateBucket) =>
  run(
    [
      "cloudformation",
      "deploy",
      "--stack-name",
      name,
      "--template-file",
      file,
      "--capabilities",
      "CAPABILITY_IAM",
      "--no-fail-on-empty-changeset",
      ...(templateBucket
        ? ["--s3-bucket", templateBucket, "--s3-prefix", "cloudformation"]
        : []),
      "--tags",
      `Project=${stack}`,
      ...(params.length ? ["--parameter-overrides", ...params] : []),
    ],
    { stdio: "inherit" },
  );
const outputs = (name) =>
  Object.fromEntries(
    json([
      "cloudformation",
      "describe-stacks",
      "--stack-name",
      name,
    ]).Stacks[0].Outputs.map((x) => [x.OutputKey, x.OutputValue]),
  );

if (json(["sts", "get-caller-identity"]).Account !== account)
  throw new Error(`Refusing deployment outside expected account ${account}.`);
let env = {};
if (process.env.CAFE_CONFIGURATION_FILE) {
  env = JSON.parse(await readFile(process.env.CAFE_CONFIGURATION_FILE, "utf8"));
} else {
  for (const line of (await readFile(".env.hosting", "utf8")).split(/\r?\n/)) {
    const match = line.match(/^([A-Z_0-9]+)=(.*)$/);
    if (match) env[match[1]] = match[2];
  }
}
const config = Object.fromEntries(
  [
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USER",
    "SMTP_PASSWORD",
    "SMTP_FORCE_IPV4",
    "EMAIL_TRANSPORT",
    "EMAIL_FROM",
    "PAYMENT_ENCRYPTION_KEY",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "SQUARE_WEBHOOK_SIGNATURE_KEY",
    "SQUARE_WEBHOOK_URL",
    "EXPO_ACCESS_TOKEN",
  ].map((key) => [key, env[key]]),
);
if (!config.SMTP_PASSWORD || !config.SMTP_USER)
  throw new Error(
    "SMTP configuration is required in the ignored .env.hosting file.",
  );
// Preserve the existing encryption key on code-only redeploys. Replacing it
// would make saved per-cafe Square credentials unreadable.
if (!config.PAYMENT_ENCRYPTION_KEY) {
  try {
    const previous = json([
      "ssm",
      "get-parameter",
      "--name",
      parameter,
      "--with-decryption",
    ]);
    config.PAYMENT_ENCRYPTION_KEY = JSON.parse(
      previous.Parameter.Value,
    ).PAYMENT_ENCRYPTION_KEY;
  } catch (error) {
    if (!String(error.stderr ?? "").includes("ParameterNotFound")) throw error;
  }
}
// Preserve webhook validation on ordinary releases when hosting settings omit it.
if (!config.SQUARE_WEBHOOK_SIGNATURE_KEY) {
  try {
    const previous = JSON.parse(
      json(["ssm", "get-parameter", "--name", parameter, "--with-decryption"])
        .Parameter.Value,
    );
    config.SQUARE_WEBHOOK_SIGNATURE_KEY = previous.SQUARE_WEBHOOK_SIGNATURE_KEY;
    config.SQUARE_WEBHOOK_URL ??= previous.SQUARE_WEBHOOK_URL;
  } catch (error) {
    if (!String(error.stderr ?? "").includes("ParameterNotFound")) throw error;
  }
}
// First-time Square deployments need a stable, server-only encryption key.
// Later releases reuse the existing SecureString value above.
config.PAYMENT_ENCRYPTION_KEY ??= randomBytes(32).toString("hex");
if (!/^[a-fA-F0-9]{64}$/.test(config.PAYMENT_ENCRYPTION_KEY))
  throw new Error(
    "PAYMENT_ENCRYPTION_KEY must contain 64 hexadecimal characters.",
  );
// A private, ignored temporary file keeps credentials out of process arguments and logs.
await mkdir("build", { recursive: true });
const secretFile = "build/.aws-secret-input.json";
try {
  await writeFile(
    secretFile,
    JSON.stringify({
      Name: parameter,
      Type: "SecureString",
      Value: JSON.stringify(config),
      Overwrite: true,
      Tier: "Standard",
      Description: "Cafe test SMTP configuration",
    }),
    { mode: 0o600 },
  );
  run(["ssm", "put-parameter", "--cli-input-json", `file://${secretFile}`]);
} finally {
  await rm(secretFile, { force: true });
}
console.log(
  "Secure SMTP configuration saved; deploying private artifact storage.",
);
deploy(`${stack}-artifacts`, "infra/artifacts.json");
const bucket = outputs(`${stack}-artifacts`).Bucket;
const code = await readFile("build/lambda.zip");
const key = `lambda/${createHash("sha256").update(code).digest("hex")}.zip`;
run([
  "s3api",
  "put-object",
  "--bucket",
  bucket,
  "--key",
  key,
  "--body",
  "build/lambda.zip",
  "--server-side-encryption",
  "AES256",
]);
console.log(
  "Deploying Amplify website, Lambda API and DynamoDB test database.",
);
deploy(
  stack,
  process.env.CAFE_TEMPLATE_FILE ?? "infra/aws-test.json",
  [
    `ArtifactBucket=${bucket}`,
    `ArtifactKey=${key}`,
    `ConfigurationParameter=${parameter}`,
    `TestEmailSignIn=${process.env.TEST_EMAIL_SIGN_IN ?? env.TEST_EMAIL_SIGN_IN ?? "disabled"}`,
  ],
  bucket,
);
const result = {
  account,
  region,
  stack,
  artifactStack: `${stack}-artifacts`,
  bucket,
  parameter,
  emailSignIn:
    process.env.TEST_EMAIL_SIGN_IN ?? env.TEST_EMAIL_SIGN_IN ?? "disabled",
  ...outputs(stack),
};
await writeFile(".aws-deployment.json", JSON.stringify(result, null, 2) + "\n");
execFileSync("npm", ["run", "build"], {
  stdio: "inherit",
  env: { ...process.env, APP_BASE_PATH: "" },
});
await mkdir("build", { recursive: true });
await rm("build/website.zip", { force: true });
execFileSync("zip", ["-q", "-r", "../build/website.zip", "."], { cwd: "dist" });
const { publishWebsite } = await import("./publish-aws.mjs");
if (process.env.CAFE_SKIP_PUBLISH !== "1") await publishWebsite(result);
