# Separate My Cafe administration

The main Amplify app serves customers and cafe owners. A second Amplify app,
`my-cafe-admin`, serves administrators and starts at the existing email/password
sign-in form. It does not offer guest browsing or customer/owner registration.
Existing admin sessions can reopen management; signed-out visitors must sign in.

Both sites proxy `/api/*` and `/health` to the **same HttpApi**, Lambda functions,
configuration parameter and active DynamoDB table. This change creates no database,
copies no accounts and does not alter stored passwords or business data.

Admin accounts remain in the shared database and are accepted only by the admin
sign-in endpoint. The main sign-in rejects them, and its bootstrap treats legacy
admin sessions as signed out without exposing management data. Customer and owner
accounts cannot obtain an admin session or admin bootstrap data. Every management
mutation retains its server-side role checks. Cookies are HTTPS-only, HttpOnly and
SameSite Strict, scoped independently by each production hostname.

Admin password recovery and admin password-reset emails link to the admin host.
Customer and owner emails continue to link to the main host. Recovery requests sent to the wrong portal return the generic response without generating credentials or email. Admin voucher checkout
and saved-card forms also return to the admin host.

## Build and run

- `npm run build`: main frontend in `dist`.
- `npm run build:admin`: admin frontend in `dist-admin`.
- `node scripts/verify-web-surfaces.mjs`: verify the two entry points and that
  management screens are absent from the main bundle.
- `npm run web`: main development frontend on port 8080.
- `npm run web:admin`: admin development frontend on port 8081.
- `npm run api`: shared local backend on port 4000.

For simultaneous local sessions, use `127.0.0.1:8080` for the main app and
`localhost:8081` for admin; browser cookies do not isolate ports on one hostname.
Local `ADMIN_ORIGIN` defaults to `http://localhost:8081`.

## AWS resources and publication

`infra/aws-test.json` adds `AdminWeb` and `AdminBranch` to the existing stack.
`AdminAppName` defaults to `my-cafe-admin`. The admin branch is `production`;
the existing main branch remains `test`. No database resources are replaced.
Stack outputs expose `AdminAppId` and `AdminWebsite`; `APP_ORIGIN` and
`ADMIN_ORIGIN` define the exact permitted production sites.

Validate with cfn-lint, cfn-guard and a reviewed CloudFormation change set. Preserve
existing parameter values, SSM secrets and data. Publish the main `dist` archive
with `scripts/publish-aws.mjs`; publish `dist-admin` as
`build/admin-website.zip` with `scripts/publish-admin-aws.mjs`. The ignored
`.aws-admin-deployment.json` uses the same account, region, stack, Table and ApiUrl
as `.aws-deployment.json`, with the admin AppId/Website instead. Each publication
records its own Amplify job and verifies the expected AWS account.

## Main custom domain

After both apps are published and verified, set `PublicDomainName` to the main
domain. This creates `PublicDomain` for the main Web app only, using managed TLS
and the existing main branch. `Website` becomes the custom-domain URL;
`DefaultWebsite` retains the original Amplify URL. The latter remains an explicit
alternate API origin for compatibility. Admin retains its separate hostname.

Verify Route 53 delegation, certificate validation and the apex DNS target before
considering the cutover complete. Preserve unrelated DNS records. Never point the
custom main domain at the admin distribution or create a duplicate database.

Current production: main https://mylocalcafe.online; admin https://production.d38naj8x9pabp.amplifyapp.com. The Route 53 zone and managed TLS association belong to the main app.
