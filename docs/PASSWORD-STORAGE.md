# Password storage

The main site and admin portal use the same backend password implementation and
the same encrypted DynamoDB table. Frontends submit credentials over HTTPS;
passwords are verified on the server. Browser sessions use Secure, HttpOnly,
SameSite Strict cookies scoped to each hostname. Sign-in and password recovery
retain their existing request limits and account-role checks.

New passwords, password changes, administrator resets and temporary recovery
credentials use Node.js `crypto.scrypt` with a fresh random 16-byte salt and a
64-byte derived key. Version 2 explicitly selects `N=32768`, `r=8`, `p=3`, with
a 64 MiB memory limit. The database stores the salt, hash, algorithm and version;
it does not store the permanent password. Hash comparison uses `timingSafeEqual`.

This profile is one of the configurations listed in the
[OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt).
The implementation uses the established
[Node.js scrypt API](https://nodejs.org/docs/latest-v22.x/api/crypto.html#cryptoscryptpassword-salt-keylen-options-callback).

Existing unversioned hashes remain valid using their original scrypt parameters.
After a successful sign-in, the backend replaces a legacy hash with a freshly
salted version 2 hash inside the sign-in transaction. Failed sign-ins do not
upgrade or replace permanent credentials. Accounts, passwords, permissions and
temporary-password expiry stay intact. No bulk password reset is required.
Malformed hashes and unrecognized algorithm/version identifiers are rejected.

Temporary recovery hashes retain their expiry and attempt limits when promoted
to the active credential. The existing email flow sends temporary credentials;
those queued access emails are marked sensitive and invalidated after use.
Permanent user-selected passwords are excluded from API responses and emails.

Production table encryption is enabled through `SSESpecification.SSEEnabled` in
CloudFormation. Deployment verification checks the active table's encryption
status and reports aggregate password-record format counts without printing
passwords, salts, hashes or account emails. Source code and frontend artifacts
contain no production account-password records or database credentials.
