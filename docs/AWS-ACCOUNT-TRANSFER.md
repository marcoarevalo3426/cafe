# Transfer NEP Cafe to another AWS account

The bundle contains the complete committed application source, Git history, infrastructure templates, the current Lambda and website artifacts, a revision-checked live DynamoDB snapshot, the inactive rollback table, local MySQL schema/data, and private application configuration. Cafe banners and logos are embedded in the database and included. `manifest.json` records the source commit, export time, release, record counts and SHA-256 checksum of every included file.

The `.cafe-backup` archive uses AES-256-GCM with a random key protected by scrypt. Keep the `.migration-key` file private and transfer it separately. The unpacked folder contains personal data, voucher codes, session backups and service credentials: store it privately. No AWS access keys, AWS login sessions, computer credential stores or `node_modules` are included. All backups and private configuration stay out of GitHub.

## 1. Unlock and install

Install Node.js 24+, npm, AWS CLI v2, `tar`, and `zip` on the destination computer. Authenticate a named AWS CLI profile for the **new account**. No target account is created or charged by unpacking or planning.

From the directory containing the supplied archive, key and `UNLOCK.mjs`:

```sh
node UNLOCK.mjs --archive nep-cafe.cafe-backup --key-file nep-cafe.migration-key --output restored-cafe
cd restored-cafe/app
npm ci
```

The unlock tool authenticates the archive, rejects unsafe paths/links, refuses to overwrite an existing folder and verifies the manifest checksums. The Git history can be cloned independently using `git clone ../code-history.bundle cafe-history`; the `app` directory already contains the ready-to-use code.

## 2. Review and plan

Replace `123456789012` and `destination` below with the new account ID and its AWS CLI profile. Use a fresh stack name; the tool refuses existing stacks, tables and configuration parameters, and refuses the source AWS account.

```sh
node scripts/restore-aws-account.mjs --bundle .. --account 123456789012 --profile destination --region ap-southeast-2 --stack cafe-transfer
```

This verifies the bundle, the actual AWS identity, available names, import size, payment state and configuration. It only reads AWS. The target app keeps the existing low-traffic Amplify/Lambda/DynamoDB design and throttles. Provisioning needs permissions for CloudFormation, IAM roles/policies, S3, Amplify, API Gateway, Lambda, DynamoDB, SSM, CloudWatch Logs and EventBridge. Review the two templates in `infra/` and the plan against your destination permissions and quotas before applying. No destination deployment has been tested until you supply and use that account.

The default configuration preserves the original SMTP and payment integration settings, including `PAYMENT_ENCRYPTION_KEY`. To change SMTP or other runtime settings, copy `../configuration/runtime.json` to a private file outside the bundle and pass `--configuration /absolute/path/target-runtime.json` to both plan and apply. Do not edit manifest-protected files. Keep the original payment encryption key so the imported cafe credentials remain readable. AWS login credentials do not belong in this file.

SMTP/mail identities, Square/Stripe merchant accounts, payment cards in those providers, registered domains, DNS records, certificates, webhooks, Apple Pay domain registration, mobile push identities and app-store signing remain with their existing services. The bundle retains the app-side integration configuration; it does not transfer ownership of those external accounts or source AWS Mail Manager infrastructure. Recreate mail service/identities in the new account or retain a working authorized SMTP provider, and update webhooks/domain registrations for the new URL before taking payments. Historic payment/card references remain linked to their original merchant credentials. No raw card numbers or CVCs are stored by this app.

## 3. Restore and publish

Use the same command with `--apply` after reviewing the plan:

```sh
node scripts/restore-aws-account.mjs --bundle .. --account 123456789012 --profile destination --region ap-southeast-2 --stack cafe-transfer --apply
```

It creates a private encrypted artifact bucket, writes runtime configuration to the destination SSM SecureString, and creates the app with both Lambda functions paused and its worker schedule disabled. It imports business records in one conditional transaction into an empty table, verifies every imported value, restores the normal infrastructure settings, publishes Amplify and checks public health. It prints the new website URL and writes non-secret identifiers to ignored `.aws-deployment.json`. CloudFormation's normal pre-deployment validation remains enabled.

The source app and source data are never modified. An import failure leaves the destination paused for inspection. No automatic deletion or replacement is performed. If creation partially fails, inspect its stacks before retrying; choose a fresh stack name or resolve the incomplete restore deliberately. Do not activate a failed import or simply rerun a general deployment command before resolving the data state.

Restored business data includes accounts, ownership, menus, templates, vouchers/balances/expiry, orders, settings, historic checkouts, cafe payment integrations, saved provider card references and any other durable collections. Sessions, OTPs, notification jobs, device tokens, push receipts, temporary payment forms and local test cards are excluded from the active restore. They remain in the complete encrypted backup for reference. Customers sign in again, and old emails/push messages are not replayed. Pending cash voucher orders are retained; pending online provider checkouts block restoration until resolved on the source and a fresh export is taken. This avoids reconciling the same online payment in two apps. The atomic import is limited to the adapter's 99 chunks / 3.5 MB payload; oversized restores stop before provisioning.

The export is a point-in-time copy. Changes after its recorded time are not synchronized. At final cutover, stop accepting orders on the old site and take a fresh export before restoring; do not run two writable shops against the same outstanding payments. Verify balances, ownership, mail delivery and payment-provider configuration on the new site before directing customers there. This bundle does not change DNS or shut down the source.

## Optional: restore the local MySQL database

`database/local-mysql.json` preserves the same local snapshot in structured form. `database/local-mysql.sql` contains the local development schema and data, independent of the live DynamoDB copy. Use MySQL 8.4 and a **new empty database**, then import it:

```sh
mysql --host=127.0.0.1 --user=YOUR_LOCAL_USER --password NEW_EMPTY_DATABASE < ../database/local-mysql.sql
```

The command prompts for the password. Adapt `configuration/local.env` to your own local host/port/socket and copy it to `app/.env`; private `hosting.env` is included separately for reference. These source-machine settings are not copied into the new AWS runtime. Run `npm run build` and `npm start` to start locally. AWS runtime records use `pk`/`sk` with binary collection chunks; its schema is in `infra/aws-test.json` and `server/dynamodb.ts`. MySQL schema creation remains in `server/db.ts`.

## Make another export

After committing all code and selecting the source AWS profile:

```sh
node scripts/export-aws-migration.mjs --output migration-bundles/new-transfer --profile SOURCE_PROFILE
```

It reads `.aws-deployment.json`, the live SSM configuration, `.env`, `.env.hosting` and the configured local database. The live Lambda ZIP must match `build/lambda.zip`; the source checkout must be clean. Build artifacts and Git history are packaged alongside the databases. Source exports use consistent reads plus the app's revision fence, rather than assuming a scan alone provides a database-wide snapshot. See [DynamoDB Scan consistency](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_Scan.html) and [atomic transactions](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html).
