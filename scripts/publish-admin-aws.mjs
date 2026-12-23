import { readFile } from "node:fs/promises";
import { publishWebsite } from "./publish-aws.mjs";

// The admin deployment metadata is produced from the same CloudFormation stack
// as the main app. Neither this file nor the frontend needs database credentials.
const deployment = JSON.parse(
  await readFile(".aws-admin-deployment.json", "utf8"),
);
await publishWebsite(deployment, {
  branch: "production",
  archive: "build/admin-website.zip",
  metadataPath: ".aws-admin-deployment.json",
});
