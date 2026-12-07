# Database migrations

Migrations are defined in dated files under [convex/migrations/](../convex/migrations/)
and registered in [runner.ts](../convex/migrations/runner.ts), which also exports
the shared `migrations` instance. Each dated file contains its migration-specific
transformation logic, helpers, and types.
The runner processes records in batches and tracks progress; deploying the code
alone does not run a migration.

## Before running

Use your personal development deployment configured in `.env.local`
(`CONVEX_DEPLOYMENT=dev:...`), without a deployment-key override.

The user-name migration is finished. `users.name` is gone, and `firstName` and
`lastName` are required in both the schema and the profile response validators,
so the schema no longer accepts an unmigrated user row. User sync writes both
parts, using the account email for a missing or blank first name and `""` for a
missing last name.

A deployment that still holds legacy rows will have its schema push rejected, and
the backfill that fixed those rows has been removed. See
[Recovering an unmigrated deployment](#recovering-an-unmigrated-deployment).

The creator profile rework no longer uses `username`, `xId`, and `phoneNumber` on
`creators`. The schema temporarily accepts these optional legacy fields so older
deployments can sync without losing data. There is no cleanup migration yet. See
[Dropping the legacy creator columns](#dropping-the-legacy-creator-columns).

Schema validation remains enabled throughout; no record deletion is needed.

The identity-recovery procedures below assume only users and creators are
populated and workflow tables are empty. Populated legacy workflow tables need
a separate conversion plan; the earnings-schedule backfill supports existing
earnings agreements as described in its own section. Preserve a snapshot before
migrating data you need to keep.

Progress is keyed by the full exported function path, so renaming a dated file
or its export starts fresh progress and rescans every record.

## Run migrations

Install dependencies, then deploy the compatible backend and wait for a successful
deployment before running the registered migrations:

```bash
bunx convex dev --once
bunx convex run --deployment dev migrations/runner:runAll
```

Alternatively, use `just bd` to deploy and watch the backend, and run the migration
command in a second terminal after deployment succeeds.

`runAll` removes legacy user profile-picture URLs (see the compatibility rollout
below), scores open opportunities, then initializes earnings schedules. It skips
completed migrations and resumes interrupted ones.

Available migrations:

- [2026_10_07_remove_user_profile_pictures.ts](../convex/migrations/2026_10_07_remove_user_profile_pictures.ts)
  exports `removeUserProfilePictures`. It drops the legacy `profilePicture` URL
  from each user, preserving `profilePictureMediaId` and every other field.
- [2026_11_14_score_open_opportunities.ts](../convex/migrations/2026_11_14_score_open_opportunities.ts)
  exports `scoreOpenOpportunities`. It schedules scoring for open opportunities.
- [2026_11_11_backfill_earnings_schedules.ts](../convex/migrations/2026_11_11_backfill_earnings_schedules.ts)
  exports `backfillEarningsSchedules`. It creates scheduling metadata for existing
  earnings agreements in batches of 25, preserving existing schedules and all
  earning obligations. See [Backfill earnings schedules](#backfill-earnings-schedules).

These preserve document IDs and relationships. To select one migration, use `run`
with its full function path:

```bash
bunx convex run --deployment dev migrations/runner:run \
  '{"fn":"migrations/2026_10_07_remove_user_profile_pictures:removeUserProfilePictures"}'
```

Add `"reset": true` to deliberately rescan from the beginning, including records
added after an earlier completed run:

```bash
bunx convex run --deployment dev migrations/runner:run \
  '{"fn":"migrations/2026_10_07_remove_user_profile_pictures:removeUserProfilePictures","reset":true}'
```

Passing `{"reset":true}` to `runAll` resets the entire registered sequence.

Add `"dryRun": true` to preview one batch without saving changes. The intentional
`DRY RUN` result rolls the batch back. Preview each migration separately, since a
dry run does not execute the full sequence. For example, preview the first batch
of the profile-picture migration even if it has already completed:

```bash
bunx convex run --deployment dev migrations/runner:run \
  '{"fn":"migrations/2026_10_07_remove_user_profile_pictures:removeUserProfilePictures","dryRun":true,"reset":true}'
```

## Check completion and resume

The runner can return before scheduled batches finish. Check status:

```bash
bunx convex run --deployment dev --component migrations lib:getStatus \
  '{"names":["migrations/2026_10_07_remove_user_profile_pictures:removeUserProfilePictures"]}'
```

Wait until each entry reports `isDone: true` and `state: "success"`. If a batch
fails, fix the reported cause and rerun the same command without `reset` to resume
from saved progress.

Verify that IDs, record counts, and creator-to-user links are preserved. Users
should have no legacy `profilePicture`, and scanned creator profiles should have
no legacy `niches` array.

Repeat deployment, migration, and verification for each teammate's personal
development database.

## Backfill earnings schedules

After deploying the scheduling schema to the selected personal development
deployment, run only this backfill:

```bash
bunx convex run --deployment dev migrations/runner:run \
  '{"fn":"migrations/2026_11_11_backfill_earnings_schedules:backfillEarningsSchedules"}'
bunx convex run --deployment dev --component migrations lib:getStatus \
  '{"names":["migrations/2026_11_11_backfill_earnings_schedules:backfillEarningsSchedules"]}'
```

Wait for `isDone: true` and `state: "success"`. An interrupted run resumes through
the same command; `reset: true` safely rescans agreements without overwriting
existing schedule progress, retry metadata, or errors. Previewing with `dryRun:
true` rolls back the batch, including new schedule rows.

Each existing `deliverableEarnings` row gets one `earningsSchedules` row. New
schedules use the original stored verification window and any cancellation or
removal cutoff. Invalid timing or missing assignment context is recorded as
`needsAttention`, allowing other agreements to proceed. No agreement or clock is
inferred for legacy posts lacking verified timing.

Verify schedule coverage and inspect `needsAttention` reasons. The backfill itself
preserves agreements, calculation records, and payouts. Existing calculation
records remain authoritative: an already-settled agreement can be initialized at
its first due date for the runner to reconcile idempotently. Once the earnings
cron is deployed, newly backfilled due schedules become eligible immediately and
can create obligations for review. Neither the backfill nor the runner sends
payments. See [scheduled execution](EARNINGS.md#scheduled-execution-and-recovery)
for retry behavior and recovery.

## Troubleshooting deployment

- A missing `migrations` export from `runner.ts` is a code-version mismatch,
  separate from schema validation. Use a consistent checkout: `runner.ts` must
  export the shared `migrations` instance, and dated filenames and imports must
  match the checked-in version. Changing the users schema does not fix this
  import error.
- A validation error for legacy `users.name`, or for a missing
  `firstName`/`lastName`, means the deployment still holds unmigrated user rows.
  The schema is strict now, so there is no compatible backend to deploy first. See
  [Recovering an unmigrated deployment](#recovering-an-unmigrated-deployment).

## Remove legacy user profile-picture URLs

The strict users schema no longer accepts `profilePicture`. If a deployment has
legacy URLs, first temporarily retain `profilePicture: v.optional(v.string())`
in `convex/schemas/users.schema.ts` while deploying this backend. The updated
WorkOS handlers no longer write URLs, so they cannot reintroduce them during cleanup.
Run only this migration on the selected development deployment:

```bash
bunx convex run --deployment dev migrations/runner:run \
  '{"fn":"migrations/2026_10_07_remove_user_profile_pictures:removeUserProfilePictures"}'
bunx convex run --deployment dev --component migrations lib:getStatus \
  '{"names":["migrations/2026_10_07_remove_user_profile_pictures:removeUserProfilePictures"]}'
```

Wait for `isDone: true` and `state: "success"`, verify user IDs and counts are
unchanged and URLs are gone, then restore and deploy the checked-in strict schema.
The cleanup preserves `profilePictureMediaId`, all other user fields, and company
logos. Repeat for each populated deployment. Production cleanup requires an
explicitly approved production rollout, not these development commands.

## Removed migrations

A migration is removed once every deployment has run it and the schema it
prepared for has landed. Removing one also removes the only supported way to fix
a deployment that never ran it, so each removal is recorded here.

- `2026_09_26_backfill_user_names.ts` exported `backfillUserNames`. It moved
  legacy `users.name` onto `firstName` and `lastName`, preferring name parts
  cached from WorkOS and keeping a whole legacy name as `firstName` when no parts
  were available, since a legacy name cannot be split reliably. It used the
  account email for a missing or blank first name and `""` for a missing last
  name. Removed with `users.name` itself, in the change that made `firstName` and
  `lastName` required.
- `2026_09_26_backfill_creator_usernames.ts` exported `backfillCreatorUsernames`.
  It filled a creator's missing username and replaced a generated
  `creator_<userId>` value with `creator_` plus a random suffix. Removed with
  `creators.username` and its `by_username` index, which the creator profile
  rework deleted.
- `posts:backfillCreators` was a one-off internal mutation, never registered in
  `runAll`. It filled `posts.creatorId` on posts written before that field
  existed, deriving it from the post's submission and assignment, and skipped a
  post whose submission or assignment was missing. Removed with the change that
  added the field. `creatorId` is `v.optional` for now, so a deployment holding
  older posts still pushes; those posts are simply absent from the
  `by_creatorId_and_isActive_and_postedAt` index until they are backfilled. The
  field is to be made required after the showcase, and that change needs a
  resumable backfill first — see
  [Recovering an unmigrated deployment](#recovering-an-unmigrated-deployment)
  for the shape of restoring a removed backfill.
- `2026_10_25_backfill_opportunity_niches.ts` and
  `2026_10_25_backfill_creator_niches.ts` exported `backfillOpportunityNiches`
  and `backfillCreatorNiches`. Each moved a legacy `niches` array into
  association rows, through `updateOpportunityNiches` and `updateCreatorNiches`,
  which also removed the legacy field. Removed with the two `niches` columns
  themselves. `creators.isPrivate` was dropped in the same change and never had
  a migration.

### Recovering an unmigrated deployment

For a development deployment, wiping and reseeding is quicker than migrating. To
keep the data, restore the deleted file from git history, register it first in
the `runAll` list, widen `convex/schemas/users.schema.ts` to accept the legacy
shape, deploy, run it, then restore the checked-in schema:

```bash
git log --diff-filter=D --oneline -- convex/migrations/2026_09_26_backfill_user_names.ts
git show <commit>^:convex/migrations/2026_09_26_backfill_user_names.ts \
  > convex/migrations/2026_09_26_backfill_user_names.ts
```

The legacy shape is `name: v.optional(v.string())` plus `firstName` and
`lastName` as `v.optional(v.string())`. The profile response validators in
`convex/users.ts`, `convex/models/creators.ts`, and
`convex/models/companyUsers.ts` need the same widening to serve those rows.

### Dropping the legacy creator columns

The schema temporarily retains `username`, `xId`, and `phoneNumber` as optional
strings so existing creator records remain valid during deployment. Profile routes
do not accept or return these legacy values; verified X identity comes from
`xAccounts`. Deploying this compatibility schema does not remove any stored values.

Before removing these schema fields, preserve a snapshot and add a dated cleanup
migration that `ctx.db.replace`s each creator row without the three fields,
preserving document IDs and all other fields. Follow [Add a migration](#add-a-migration),
run it with the compatibility schema deployed, and verify completion before
dropping the optional validators. No creator cleanup is currently registered in
`runAll`.

## Add a migration

1. Add a `YYYY_MM_DD_migration_title.ts` file in `convex/migrations/`. Use
   underscores because Convex module paths do not allow hyphens. Import the
   shared `migrations` instance from `./runner` and export a
   `migrations.define(...)` definition. Keep its transformation logic, helpers,
   and types in the same dated file. Reuse model helpers for shared domain rules.
2. Register its generated `internal` function reference in the `runAll` list in
   `runner.ts`, after any migrations it depends on. The list defines execution
   order; filenames alone do not register or order migrations.
3. Test the transformation and runner, document any schema compatibility steps,
   deploy the code, and run `runAll`. Deploying alone does not start it.

Keep registered filenames and export names stable once deployed, since renaming
them creates a new progress entry and causes a rescan.

To remove a migration, delete its file and test, unregister it from `runAll`, and
add it to [Removed migrations](#removed-migrations) with what it did.
