# Seed the demo marketplace

Use this workflow on a personal Convex deployment or a dedicated demo environment.
It builds 25 companies, 31 creators, campaigns, applications, drafts, published posts,
metrics, payouts and disputes. The catalogue lives in [seed/world.ts](../seed/world.ts).

## Run and reset

Check the selected Convex deployment in `.env.local` and let `just bd` sync the
backend first. Use a fresh deployment if you still have data from a previous seed
implementation. The new reset only recognizes its own receipts. To reuse an older
deployment, run the matching cleanup from the revision that created those rows
before switching to the new backend. There is no automatic data migration.

Enable the seed on the selected deployment, run it, inspect the result and turn it off.

```bash
bunx convex env set TOMOJI_SEED true
just seed
just seed-status
bunx convex env remove TOMOJI_SEED
```

Keep the flag enabled while clearing, rebuilding or attaching media. Remove it when
finished, including after an error. All Convex seed functions are internal and
require the flag to be exactly `true`.

| Command            | What it does                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| `just seed`        | Builds the demo using synthetic accounts unless you specify emails                                       |
| `just seed-status` | Counts recorded rows by table. When `isPartial` is true the counts cover only the newest 12,000 receipts |
| `just seed-clear`  | Deletes rows recorded for this seed in Convex. Uploaded S3 objects remain in the bucket                  |
| `just seed-assets` | Downloads media to the ignored local directory `assets/seed/`                                            |
| `just seed-media`  | Uploads reviewed files to S3 and attaches them to the seeded data                                        |

A second run can conflict with existing accounts. To rebuild, run `just seed-clear`,
check that `isDone` is true and `just seed-status` reports zero rows, then run
`just seed` again. The [seed action](../convex/seed.ts) runs in batches, so a
failure can leave a partial dataset. Use the same reset sequence to recover.
Avoid running seed, media and clear operations concurrently.

The [registry](../convex/models/seed/registry.ts) stores a `seedReceipts` row with
the run ID, table and document ID for each tracked insert. Later phases use these
receipts to [rebuild their inputs](../convex/models/seed/rebuild.ts).
Cleanup checks a table allowlist and only deletes users and companies with a
synthetic `seed_` WorkOS ID. If it reports `keptAccounts` or unexpected receipts,
inspect them before retrying.

## Sign in with demo accounts

With no arguments, the seed creates stand-ins without WorkOS logins. To sign in,
create dedicated accounts through signup or invitation, then wait for the
WorkOS webhook to sync them. Each email is optional.

```bash
just seed '{"creatorEmail":"creator@example.com","companyAdminEmail":"admin@example.com","operatorEmail":"operator@example.com"}'
```

- The creator needs a Stripe Connect account. Complete test-mode onboarding first.
- The company admin needs an active company with a saved test payment method.
- The operator must already have the operator role. Their name appears on resolved disputes.

Use accounts reserved for demos. Seeding fills in profiles, onboarding state and
creator preferences. Clearing does not restore previous profile values.
Missing payment setup produces `seed_payment_method_required` or
`seed_stripe_account_required`. Resolve the missing setup, clear the partial run
and retry. Only synthetic accounts receive fabricated Stripe identifiers.

## Media

```bash
just seed-assets --images-only
PIXABAY_API_KEY=... just seed-assets
just seed-media
```

The [fetcher](../scripts/fetch-seed-assets.ts) downloads logos and banners from
company sites and generates lettermarks for invented companies or missing
images. Videos require a [Pixabay API key](https://pixabay.com/api/docs/).
You can also supply MP4 files in `assets/seed/video/`. Existing files are kept.
Move any locally reviewed files from the previous asset directory into
`assets/seed/` to reuse them.

Inspect the files before upload. The [uploader](../scripts/upload-seed-media.ts)
needs AWS credentials for the deployment's media bucket. It writes permanent
objects directly to S3, then calls `seed:attachMedia`. If attachment fails,
check the uploaded keys before retrying. Uploading again creates new objects.

## What to expect

The demo covers campaign, brief, assignment and application states, human and
automated review, verified posts with metric history, multiple payment states
and a dispute queue. It omits provider failures such as declined cards and
failed transcriptions. The [seed tests](../convex/tests/seed.test.ts) and
[catalogue tests](../convex/tests/seedWorld.test.ts) check the dataset.

- Open briefs and pending offers have future deadlines aligned to half-hour UTC boundaries.
- Pending payouts have future approval deadlines. No approved payout starts in
  `notStarted`, and seeded earnings schedules are complete.
- Synthetic X post IDs are non-numeric, so they cannot be collected as live posts.
- AI review attempts are recorded without calling the reviewer.

These dates eventually pass. Clear the dataset when you finish using it.
Review [scheduled jobs](../convex/crons.ts) before using a shared deployment.

## Production

Only run against production for an approved demo. Confirm the target, verify
Stripe test mode, prepare dedicated accounts and take a snapshot first.
[Code rollback](../DEPLOYMENT.md) does not restore database contents.
Rehearse on dev with the same account roles and inspect the company, creator and
operator views.

The recipes default to your selected development deployment. For an approved
production run, use explicit targets for every operation and remove the flag
afterwards, even if a step fails.

```bash
bunx convex export --prod --path before-seed.zip
bunx convex env set TOMOJI_SEED true --prod
bunx convex run --prod seed:run '{"creatorEmail":"creator@example.com","companyAdminEmail":"admin@example.com"}'
bunx convex run --prod seed:status
just seed-media --prod
bunx convex env remove TOMOJI_SEED --prod
```
