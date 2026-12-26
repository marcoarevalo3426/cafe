# Startup, menus and checkout performance

The main app requests `/api/bootstrap?menus=deferred`. It loads cafe discovery, the account and wallet without menu records or menu images. Cafe menus and customer coffee-reward progress are fetched from `/api/cafes/:id/menu` when needed. Legacy bootstrap callers remain supported for rolling releases and the Admin app.

DynamoDB reads query only the requested collection. A request-scoped cache shares repeated reads and is cleared around writes; existing serializable write transactions and payment idempotency remain in place. Background refresh runs every 60 seconds for customers and every 15 seconds on Owner Orders. Hidden pages do not poll, general polling stops in the cart, and pending checkout status uses a serialized 12-second poll plus immediate payment-completion messages.

Menu images use content-addressed `/api/menu-assets/:sha256` URLs with a one-year public immutable cache policy and ETags. Binary image chunks live outside the business-data partition so menu and order transactions do not reread them. Visible images load first, with at most two requests in flight; the remaining images prefetch only after the visible images settle. New image content gets a new URL. Owner image upload limits and tier restrictions continue to apply.

API reserved concurrency is 10, with API Gateway limited to 20 requests/second and a burst of 40. This provides bounded checkout headroom alongside menu image requests. Payment-form GET failures retry the same form up to twice and then provide a reload button. Charges and order-creation POSTs are not automatically replayed.

## Validation and measurements

A controlled comparison used the adapter from commit `a65853f`, the current adapter, the same disposable DynamoDB fixture and Node process, 22 real menu images and synthetic unrelated history. Three sequential samples were taken per operation. Median server-side results:

| Operation | Before | After | Improvement | Database calls before → after |
| --- | ---: | ---: | ---: | ---: |
| Homepage data | 1,766 ms | 221 ms | 87.5% | 20 → 9 |
| Secure payment-form data | 2,424 ms | 367 ms | 84.9% | 28 → 15 |

This comparison excludes JavaScript download/rendering and Square's own authorization time. It is a controlled server-side benchmark, not a guarantee for every device or network. Separate pre-release live probes measured homepage bootstrap at 4.5 seconds warmed and 11.7 seconds on the first request. Post-deployment measurements are recorded in the release report.

Browser verification used the real Square Sandbox SDK and Payments API. A deliberately injected first payment-form HTTP 503 recovered on the same form, followed by one successful test payment, one confirmation and one Owner order. Four initially visible images completed before the remaining 18 began prefetching; all 22 asset requests succeeded. The production payment environment was not switched for this test.

## Existing image migration

Deploy the backend before migrating existing inline images and publishing the new frontend. With the intended database environment selected, run `npm run migrate:menu-images` for counts, then `npm run migrate:menu-images -- --apply` to migrate. The migration stores and checksum-verifies each image before replacing only the image field of the unchanged menu record. It is resumable. Take an access-controlled database backup before a production migration.

Account migration bundles retain the binary assets in their raw snapshot. Restore validates every referenced asset and its checksum before provisioning and restores those assets while the destination app is paused.
