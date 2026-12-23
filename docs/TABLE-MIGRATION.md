# Production table name migration

The active AnchorTag database is `anchortag-cafe-production-data` in Sydney,
account `337221602016`. Its CloudFormation logical ID is `ProductionData` and its
name follows `${AWS::StackName}-data`. Main and Admin share the same API and table.

`TestData` (`nep-anchortag-cafe-production-data`) and the original `Data` table
remain retained, inactive, and managed by the same stack. They are not automatically
kept in sync after cutover. Do not switch back to a stale snapshot after accepting
new orders without reconciling post-cutover writes.

The migration creates the encrypted destination first. During the final copy,
all three writer Lambdas are paused and the worker, monitoring and alarm routes
are disabled. After in-flight invocations drain, an on-demand backup is created
and raw DynamoDB items are copied atomically into the empty destination. Sorted
item fingerprints verify both tables match before switching connections. This
preserves every collection, sessions, password hashes, encrypted payment settings,
vouchers, reservations, orders, provider references and queued jobs unchanged.

The API, worker and monitor environment variables and their IAM policies switch
together while still paused. The final template restores concurrency and all
schedules. `DYNAMODB_TABLE` and `MONITORING_TABLE` must both reference the active
table on all three functions. The secure SSM configuration and payment encryption
key remain unchanged.

Future account restores determine the destination table name from the template's
`Table` output. Older bundles can still resolve the old prefixed table name.
Deployment metadata and exports use the active table output, not an embedded name.

CloudFormation templates must be uploaded through encrypted S3 when their body
exceeds 51,200 bytes. Keep the retained tables and all retention policies intact.
