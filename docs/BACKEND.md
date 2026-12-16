# Backend

This document covers how we structure and write Convex code. Setup instructions and common commands live in `CONTRIBUTING.md`.

Shared S3 media configuration and upload guarantees are documented in [S3 media foundation](S3.md).

Linked X account storage and credential handling are documented in [X accounts](X_ACCOUNTS.md).

## Layout

Convex maps the **file path directly to the API path**. For example, a function exported from `convex/creators.ts` is called as `api.creators.<name>`. There is no separate router because the filename itself defines the namespace.

```text
convex/
  schema.ts            assembles the tables
  schemas/             one file per table: fields + indexes
  <domain>.ts          route layer: args, returns, calls models/
  models/<domain>.ts   data layer: db reads/writes, business rules
  migrations/          dated migration definitions + ordered runner
  lib/                 shared utilities: errors, auth helpers, function builders
  tests/               unit/integration tests, file structure mirrors the source tree
  auth.ts              WorkOS webhook handlers
  http.ts              HTTP routes, currently only used for webhooks
```

**Keep route files thin.** They should validate arguments and delegate the actual work to the model layer. Database access and business rules for application routes belong in `models/`. This makes the logic easier to test directly and allows it to be reused by other routes without creating circular imports. One-time migration logic lives in `migrations/` instead.

**Keep dependencies flowing in one direction:** `<domain>.ts` → `models/`. Models should never import from route files or call routes through `ctx.runQuery(api.…)`. If a model seems to need something from a route, that usually means the logic belongs lower in the stack and should be moved into the model layer. Models can depend on other models when needed, such as the creators model reading from users, as long as those dependencies stay acyclic.

Each dated migration file contains its transformation logic, helpers, and types,
using the shared `migrations` instance in `migrations/runner.ts`. Migrations can
reuse model helpers for shared domain rules. Register dated migration functions
in `migrations/runner.ts` in execution order. See [Database migrations](MIGRATIONS.md)
for running, checking, and adding migrations.

## Queries, mutations, and actions

Choose the function type based on what it needs to do:

| Function   | Reads DB           | Writes DB             | External HTTP | Transactional |
| ---------- | ------------------ | --------------------- | ------------- | ------------- |
| `query`    | yes                | no                    | no            | yes           |
| `mutation` | yes                | yes                   | no            | yes           |
| `action`   | through `runQuery` | through `runMutation` | yes           | **no**        |

Anything that calls an external API should be an action. Actions do not have access to `ctx.db` directly. They interact with the database through `ctx.runQuery` and `ctx.runMutation`.

**Actions are not transactions.** If an action calls an API and then writes to the database, it can fail somewhere between those steps. The API call may succeed while the write never happens, or the write may succeed before something later fails.

Keep the database work in a single mutation near the end whenever possible so that the write either fully commits or does not happen at all. Actions should also be safe to retry. Running the same action twice should not send a second invitation or create a duplicate row.

**Authorize inside the action itself, not only inside a mutation it calls.** An action may perform external side effects before that mutation runs. If authorization happens afterward, it is already too late to stop something like an email from being sent.

## Public vs. internal

`query`, `mutation`, and `action` create **publicly callable functions**. Any client with access to the application can attempt to invoke them with their own arguments.

`internalQuery`, `internalMutation`, and `internalAction` are only callable by other server-side Convex functions.

Default to internal for anything that is not intentionally part of the public API. This includes webhook helpers, functions called by actions, and scheduled jobs. A function should be public because we intentionally chose to expose it, not simply because we forgot to make it internal.

`bunx convex function-spec` shows what is actually deployed and whether each function is public or internal. It is worth checking before opening a PR.

## Authorization

`lib/functions.ts` exports function builders that verify the caller's account type before the handler runs:

| Builder                                        | Caller must be                                      | Extra context                                                          |
| ---------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------- |
| `authedQuery` / `authedMutation`               | any signed-in user                                  | `ctx.user`                                                             |
| `creatorQuery` / `creatorMutation`             | a creator                                           | `ctx.user`                                                             |
| `companyQuery` / `companyMutation`             | a company user                                      | `ctx.user`, `ctx.orgId`, `ctx.membership`                              |
| `companyAdminQuery` / `companyAdminMutation`   | a company **admin**                                 | same as `companyQuery`                                                 |
| `companyScopedQuery` / `companyScopedMutation` | a company user, or an operator naming a `companyId` | `ctx.user`, `ctx.companyId`, `ctx.membership` (`null` for an operator) |
| `operatorQuery` / `operatorMutation`           | a Tomoji operator                                   | `ctx.user`                                                             |
| `authedAction`                                 | any signed-in user                                  | `ctx.user`                                                             |
| `operatorAction`                               | a Tomoji operator                                   | `ctx.user`                                                             |
| `companyAction`                                | a company user                                      | `ctx.user`, `ctx.membership`, `ctx.orgId`                              |
| `creatorAction`                                | a creator                                           | `ctx.user`, `ctx.creatorId`                                            |
| `companyAdminAction`                           | a company **admin**                                 | `ctx.user`, `ctx.membership`, `ctx.orgId`                              |

Actions have no `ctx.db`, so the action builders run the same check through an
internal query in `convex/authorize.ts` first. That keeps an action from being looser
than the query or mutation it mirrors.

Use these instead of the raw `query` and `mutation` functions. It proves the caller is signed in, synced, active, and of the right account type. Note that additional access checks may be necessary to ensure that sensitive company/creator data is not leaked beyond role checks.

Authorization should always happen on the server. Never accept a `userId` from the client to determine what someone is allowed to do. Derive the caller's identity from `ctx` instead.

For application, assignment, submission, and payout reads, `requireCallerViewer` in
`lib/functions.ts` resolves the caller to the shared `ResourceViewer` ownership scope.
`canViewResource` checks creator/company ownership; domain `require…` helpers still
own missing-row errors and resource-specific rules. Do not apply that ownership policy
to opportunity discovery or private media reads, which have different visibility rules.

Two variants narrow who the scope is resolved for. `requireCallerAdminViewer` makes a
company caller an admin of their company. `requireCallerReviewerViewer` refuses
creators outright, for routes where someone signs off on another party's work, such
as `posts.verify`.

## Accounts, invites, and the operator org

Nobody signs themselves up. An operator sends a WorkOS invitation, and the account
appears when it is accepted. Which WorkOS organization the invitation names decides
what the person becomes:

| Organization on the invite                  | Account                       |
| ------------------------------------------- | ----------------------------- |
| none                                        | creator                       |
| `WORKOS_OPERATOR_ORG_ID`                    | Tomoji operator               |
| any other org we have a `companies` row for | company user, admin or member |
| an org we have never seen                   | ignored                       |

That last row matters: the `companies` row has to exist before the invitation is sent,
which is why `invites.inviteCompany` creates the organization and the company row before
calling WorkOS. That ordering makes it the one route here that is not safe to retry — a
second call makes a second organization. When the invite is what failed, the error carries
the `companyId` it already created so the caller can finish with `invites.inviteCompanyUser`
instead of starting over.

Sending and revoking invitations only call WorkOS. The `invites` rows are created and
cleared by the `invitation.*` webhook handlers in `convex/auth.ts`, so the table reflects
what WorkOS actually did rather than what we asked it to do. Revoking leaves the row alone
and waits for `invitation.revoked`. The exceptions write through: `invites.resendMine`
stores the new expiry WorkOS returns, or replaces an expired invite with a fresh one (see
below), and a revoke WorkOS refuses because the invite is no longer pending (expired,
accepted, already revoked), or answers with a 404, closes the row directly, since no
webhook will come. Expired invites never fire one. A refused revoke of a still-pending
invite is an `upstream_failure`.

`WORKOS_OPERATOR_ORG_ID` is a deployment setting, not a hardcoded id, because staging
and production are separate WorkOS environments with different organizations. When it
is unset, no org is the staff org and `isOperatorOrg` is always false, so a staff
invite quietly creates an ordinary company instead.

### Managing a company's team

Company admins manage their own team through actions that change WorkOS first and then
write what WorkOS returned.

| Route                                         | Caller        | Does                                                                         |
| --------------------------------------------- | ------------- | ---------------------------------------------------------------------------- |
| `users.updateMe({ name })`                    | any signed in | Renames the caller. First word is the first name, the rest the last name.    |
| `users.removeMe()`                            | company user  | Deletes the caller's WorkOS user, then deactivates the account (`deleted`).  |
| `companyUsers.update({ membershipId, role })` | company admin | Changes a teammate's role. The same role is a no-op with no WorkOS call.     |
| `companyUsers.remove({ membershipId })`       | company admin | Ends a teammate's WorkOS membership and deactivates their account.           |
| `invites.resendMine({ inviteId })`            | company admin | Re-sends an invite; an expired one is replaced. Returns `resent`/`reissued`. |
| `invites.inviteTeammates({ emails, role })`   | company admin | Invites up to 20 addresses; returns one result per address, in input order.  |

**Write-through.** After WorkOS succeeds, the action applies WorkOS's _response_ with the
same model function the webhook uses (`upsertUser`, `syncMembership`, `removeMembership`,
`refreshInvite`, `deactivateUser`), so the UI updates without waiting for the webhook. Invite
_sending_ stays webhook-only, except that `resendMine` reissues an expired invite (same email,
organization, and role; WorkOS cannot resend it) and swaps the row with `replaceInvite`
without waiting for `invitation.created`, which then finds the id already recorded. The
one-email-one-account check from `inviteTeammate` applies to a reissue, and it returns
`"resent"` or `"reissued"`.

**Membership ordering.** Each `companyUsers` row records the WorkOS membership it mirrors:
`workosMembershipId`, `workosUpdatedAt` (WorkOS's `updatedAt`, in ms), and
`workosMembershipDeleted` once that id has been deleted. A membership write, whether from a
webhook or an action's response, is skipped when its `updatedAt` is older than the stored one,
or when it would keep or reopen a deleted membership id (WorkOS never revives one). A delete
of a different membership than the row holds is skipped when it is older than the stored version,
or when it carries no timestamp (as a write-through delete does) and the row has one; otherwise
it is applied and that id is marked deleted. A removal that finds no active WorkOS
membership ends the row without marking the id deleted. An equal `updatedAt` is the same
version and is re-applied. A rejoin is a new membership id with a newer `updatedAt`, so it
reopens the row and undoes `left_company`. A membership WorkOS reactivates from `inactive` or
`pending` keeps its id and is accepted when newer.

What this guarantees: for one user in one company, the row only moves forward in WorkOS's
`updatedAt` order, and a removal is never undone by a response or webhook from before it. What
it does not: rows written before these fields existed, and seed data, accept whatever event
comes first. Ordering trusts WorkOS's clock, so two writes in the same millisecond are not
ordered. Staff-org membership has no row and is not ordered.

**Membership lookup.** The stored `workosMembershipId` is for ordering only. Role changes and
removals still look up the current id with `listOrganizationMemberships({ organizationId,
userId, statuses: ["active"] })`. A role change for someone WorkOS has no active membership for
is `not_found`; removal treats that, and a WorkOS 404, as already done.

**Self and last-admin rules.** Admins cannot change their own role or remove themselves
(`invalid_state`: `cannot_change_own_role`, `cannot_remove_self`). Demoting an admin, removing
an admin, and an admin's `users.removeMe` each drop an admin. Each one first runs a mutation
that checks the company keeps another active admin and reserves the target
(`adminDropClaimedAt`, `adminDropClaimedBy`), before WorkOS is called. A reserved admin does
not count as remaining, so when two admins drop each other, or both delete themselves, Convex
runs the two mutations one after the other and the second is refused with `last_admin`.
Dropping an admin another admin has already reserved is `change_in_progress`; the same caller
retrying reuses its reservation. Removing or promoting a member reserves nothing.
`removeMeStatus` reports the same reasons.

A reservation ends when the action applies WorkOS's result, when the call fails before WorkOS
was asked to change anything, or when WorkOS refuses the change with a 4xx other than 408. After a 408, a 5xx, or a
network error the reservation is held, because WorkOS may have made the change and the webhook
will finish it. Every reservation expires after 10 minutes, the longest an action can run, so
it never lapses under a live call and an interrupted call is recovered.

**Limits.** Changes made in the WorkOS dashboard or API outside these routes skip reservations
and can still leave a company without an admin; an operator recovers it with
`invites.inviteCompanyUser`. A member promoted while their removal is in flight ends up
removed, and a removal whose lookup finds no active WorkOS membership ends the row even if the
person rejoins in that moment.

**Deleting an account.** Deactivates rather than erases, so campaigns and payments stay
with the company. Retrying after success fails with `account_deactivated`, which clients
treat as done.

**Batch invites.** `inviteTeammates` trims, lowercases, and de-duplicates addresses, then
sends one at a time. Each result is `sent`, `invite_already_pending`, `already_in_company`,
`already_registered`, `invalid_email` (no WorkOS call), or `failed`.

**One email, one account.** `inviteTeammate` and `inviteTeammates` refuse an address that
already belongs to any account (a creator, an operator, or a member of any company,
including this one), before calling WorkOS: someone active in this company is
`already_in_company`, anyone else (a creator, an operator, another company's user, a former
teammate) is `already_registered`. WorkOS would otherwise
invite an existing user into a second organization. The check is `getEmailOwner`, so a
deleted account's email can be invited again, but a former teammate who left the company
cannot. A missing WorkOS API key (`misconfigured`)
aborts the whole call. Zero addresses is `no_invites`; more than 20 is `too_many_invites`.

### Counting for the operator dashboard

Convex has no count API, so a total costs one read per row. `models/operators.ts`
stops every count at `COUNT_CAP` and returns `{ value, capped }`; the dashboard renders
a capped count as `1,000+`. Add counts there rather than scanning a table in a route,
and keep each one behind an index.

`operators.signups` buckets new users into twelve fixed seven-day weeks from a `from`
the caller passes, reading creators and company users separately off `by_role`.
`operators.companiesByActivity` ranks companies by active assignments. Both stop at a
cap and report `isCapped`, because neither can be counted without reading every row.

`campaigns.counts` does the same per campaign status, capped at 100.
`opportunities.counts` counts one campaign's opportunities per status, and
`opportunities.applicantCount` counts one opportunity's `pending` applications (those
waiting for the company to decide), both capped at 100.
`opportunities.applicationCount` counts the same opportunity's applications in every
status, also capped at 100, for the modal's Applications tab.

`applications.list` (one opportunity's applications, for the modal) returns each stored
application plus `creator: { name, handle } | null`: the creator's name and X handle,
or null once they are no longer visible, the same rule as `creators.get`
(missing, deactivated, or not a creator).

`campaigns.metrics` totals one campaign's views from the daily X sync (`posts.views` on
verified, active posts) and its spend (USD payouts with `paymentStatus: "transferred"`).
Posts not synced yet are reported as `postsWithoutMetrics`, not counted as 0 views.

`companyHome.overview` reports lifetime views alongside a week-long `history` for the
sparkline. The two count different things. `views` is every verified post's lifetime
total; `history` follows only the posts already measured when the period opened, and
reports the rest as `historyExcludedPosts`. A post is read about once a week, so a post
first read mid-period has no comparable earlier figure: summing it from its first
reading would draw its whole back catalogue as a jump, and withholding the total until
every post is read leaves most of the week blank.

### Searching a directory

`users.list` and `companies.list` take an optional `search`. Without it they paginate
the index directly, so the cursor and `isDone` mean what they do anywhere else. With
it they filter while paginating under `withRowsReadCap`, which bounds the scan but
makes pages short — so a page is never proof that the next one is empty. There is no
search index on either table yet; one would need a denormalized field to cover a name
and an email together.

## Errors

Throw `apiError(code, detail)` from `lib/errors.ts` instead of using `new Error()`.

Convex redacts normal error messages in production, so the client would only receive `"Server Error"` and the useful message would be lost.

Only add a new error code when the caller would actually respond to it differently. For example, `not_found` intentionally covers both "this doesn't exist" and "this isn't yours." The client should not be able to distinguish between those cases.

## Naming routes

- **Do not repeat the domain name.** Use `campaigns.create`, not `campaigns.createCampaign`. The namespace already tells us it is a campaign.
- **Use standard CRUD names:** `get`, `list`, `create`, `update`, and `remove`. It has to be `remove` rather than `delete`, which is a reserved word and cannot be an export name.
- Use **`me` when the row represents the current caller**, such as `creators.me`.
- Use **an optional ID when the caller owns the resource but may access others they own**. For example, `companies.get` takes an optional `companyId` and omitting it means "my own."

A route should only get its own name when it returns or does something meaningfully different. If two routes only differ based on who is calling them, they should usually be one route because the builder already captures the caller type.

## Naming model functions

Model functions are imported directly, so their names should make sense on their own at the import site. This is different from routes, where the filename already provides the domain. For example, a `create` route in `campaigns.ts` would call a model function named `createCampaign`.

| Prefix                            | Returns                 | Use when                                                                              |
| --------------------------------- | ----------------------- | ------------------------------------------------------------------------------------- |
| `get…`                            | the row, or `null`      | it is normal for the row not to exist and the caller can handle that                  |
| `list…`                           | an array or page        | reading multiple rows                                                                 |
| `require…`                        | the row, or throws      | the row must exist for the operation to continue (e.x. auth)                          |
| `create…` / `update…` / `remove…` | the result of the write | creating, updating, or removing a row                                                 |
| `upsert…`                         | the result of the write | creating or updating a row in one operation, such as provider sync or account linking |

Use the table name as the subject of the function instead of introducing a different term for the same thing. This keeps naming consistent from the schema to the model and route layers. Only add `By<Field>` when the table supports multiple lookups and the function name would otherwise be unclear. In most cases, the arguments already make it obvious what field is being matched.

## Opportunity deadlines

Opportunity deadlines are Unix milliseconds on exact UTC half-hour boundaries
(`:00` or `:30`, with zero seconds/milliseconds). Create, update, publish, and resume
reject off-grid deadlines rather than rounding them. Deadline closure runs at those
same boundaries through the internal cron, in bounded batches; drafts do not auto-close.

Opportunity deadlines and offer expiries share `isHalfHourTimestamp` and `HALF_HOUR_MS`
from `lib/validation.ts`. Callers retain their own optionality, future-time checks,
and error reasons.

## Niche, skill, and language selections

Creators and opportunities each pick up to 20 niches (`MAX_NICHES`) and 20 skills
(`MAX_SKILLS`); more is `invalid_state` `too_many_niches` / `too_many_skills`. Languages
cap at 5 (`MAX_LANGUAGES`, `too_many_languages`). Repeats are dropped before counting.

## Opportunity discovery

`opportunities.discover` lists open briefs creators can see, in deadline order. Filters
combine with AND; within `niches` or `skills` a brief needs any one. `isGated` picks
briefs that need an application (true) or have spots to claim (false), and `applied`
keeps only briefs the caller applied to. Each item carries the caller's `isStarred`,
`application`, `assignment`, and `match`.

`match` (`models/opportunityMatch.ts`) describes the fit in terms a creator can act on:
`isGreatMatch` (eligible and a weighted score of at least 90%, kept rare on purpose), the
skills and niches that match, missing skills, and whether they meet the follower minimum. A creator
is `isEligible` when they meet the minimum and have every skill; `eligible: true` keeps
only those briefs. Applying never checks eligibility; `assignments.claim` rejects an
ineligible creator (`invalid_state` `not_eligible`), since a claim skips company review.

`search` matches title words through the `search_title` index, best match first. Search
results can't be streamed, so it reads the top 200 matches, filters them, and pages by
position; its cursor is a count, not a stream cursor.

## Creator statistics

`getCreatorStats` sums up what a creator has published: verified, still-active
posts, read through `posts.by_creatorId_and_isActive_and_postedAt`, plus the
average likes across them.

A post the X sync hasn't measured yet has no `likes`. It counts in `posts` but
stays out of the average, so an unmeasured post can't drag the average down. With
nothing measured, `averageLikes` is `null`, not `0`: the two mean different
things and the UI shows them differently.

`creators.myStats` serves the signed-in creator their own figures.
`creators.stats` serves a company someone else's, through
`getVisibleCreatorStats`, which applies the same visibility rule as
`creators.get` first — otherwise a post count would reveal a deactivated creator
that `get` hides. Stats are their own route rather than part of `creators.get`,
so listing profiles doesn't read every creator's posts.

### View activity

`getCreatorViewActivity` returns the creator's daily view accrual: for each
calendar day, how many new views their posts gained and how many of those posts
were read. Both come back raw: the profile grid shades the average of the two,
but the query keeps them separate so a caller can total, average or weigh them
as it needs. Accrual is the rise between consecutive `postViewSnapshots` readings
of the same post, so a day's figure follows when the sync actually ran rather
than a fixed hour. A reading that goes backwards contributes nothing instead of
a negative, matching the `metric_count_regressed` hold in earnings.

Only days with a reading come back. A day missing from the result had no reading
at all, which is not the same as a day that brought no new views, and the grid
draws the two differently.

The caller supplies `from`, `to` and an IANA `timeZone`, because a reading lands
at whatever instant the sync happened and only the reader's browser knows which
calendar day that is for them. The window may be up to a day longer than the 168
the grid draws, since aligning it to local midnights crosses daylight-saving
shifts. Reads are capped by the same post and snapshot budgets the company
dashboard uses; `isPartial` says the totals are a lower bound.

`creators.myViewActivity` is creator-only. A company browsing a creator sees the
summary figures above, not the day-by-day history.

## Opportunity recommendations

`opportunityScores` stores how well an open opportunity fits a creator, from 0 to 1.
`scoreOpportunityMatch` weighs the opportunity's minimum follower range (0.45), skills
(0.35), and niches (0.20) against the creator's profile. Signals the opportunity
doesn't ask for are left out and the rest re-normalized.

Follower ranges are self-reported (`creators.followerRange`,
`opportunities.minFollowerRange`; `null` clears them). They're uneven, so
`followerRangeFit` measures the shortfall on a log scale: the score drops by 1 for
every 10x a creator falls short. A minimum ranks a brief lower but never hides it.

Only matches are stored; no row means a score of 0. The internal mutations
`opportunityScores.scoreOpportunity` and `scoreCreator` rebuild scores in bounded,
self-scheduling batches: first rescoring existing rows, then one stage per shared
niche or skill (named, not numbered, so edits between batches don't misdirect them).
Both read candidates through the `by_name_and_*Id` selection indexes, so cost grows
with matches, not with every creator or opportunity; a brief that only sets a
follower minimum has no selections to look up and isn't scored. Both skip users who
aren't active creators. Open and paused briefs keep their scores, so pausing and
resuming a brief or campaign needs no rescoring; drafts and closed briefs have none.

Routes schedule the jobs after the write commits:

- `opportunities.create` (open, with niches or skills), `publish`, and `update` of
  niches, skills, or `minFollowerRange` rescore the opportunity.
- `opportunities.close` and the deadline cron clear a closed brief's scores, when it
  has any.
- `creators.update` of niches, skills, or `followerRange` rescores the creator.

Briefs published before scoring existed are scored by the
`2026_11_14_score_open_opportunities` migration.

`opportunities.discover` lists the caller's matches first, best first, then every
other open brief by deadline. Its cursor is a JSON `[section, cursor]` pair that
names which list it continues. Visibility (paused briefs or campaigns, inactive
companies) is checked as the feed is read, so stale scores never show.

## Opportunity deliverables

A deliverable is one piece of content an opportunity asks every assigned creator
to make (title and description). They are rows in `deliverables`, listed in the
order they were added, at most 20 per opportunity.

- An opportunity can go live with none; the company adds them afterward with
  `deliverables.create`. Until then its assignments have nothing to submit (queue
  `notStarted`, `next: null`).
- A deliverable's description is its guidelines: AI review snapshots it as the
  attempt's `contentRequirements`, falling back to the opportunity's when blank.
- Opening an opportunity also needs a valid saved company card, since creators can
  then apply for paid work: `opportunities.create` with `status: "open"`, `publish`,
  and `resume` return `invalid_state` with reason `payment_method_required` without
  one, or when the card has expired. Drafts need no card. Only company admins can
  add a card (`stripeCustomers.setupPaymentMethod`), so a member sees the same error
  until an admin adds one. Resuming a paused campaign doesn't recheck the card.
- Once the opportunity has an assignment, in any status, its deliverables can't be
  edited or removed, so the work a creator agreed to never changes under them and
  their drafts keep pointing at real rows. New deliverables can still be added.
  There is no copy on the assignment.
- Creators see them for opportunities they can discover, and for ones they're
  assigned to even after those pause or close.

`models/deliverableDrafts.ts` holds the row rules that `models/opportunities.ts`
also needs; `models/deliverables.ts` holds the route rules and depends on
opportunities, which keeps the imports acyclic.

### Submissions and posts per deliverable

Every submission names the deliverable it's a draft for (`deliverableId`,
required), which must belong to the assignment's opportunity; any other is
`not_found` with resource `deliverable`. The submission rules apply to each
deliverable separately:

- One pending draft and one approved draft per deliverable. Approval is final for
  that deliverable while the creator keeps submitting the others.
- `submissions.list` always takes a `deliverableId` and returns that
  deliverable's drafts newest first. There is no assignment-wide list; read
  drafts through `by_assignmentId_and_deliverableId`.
- Each approved deliverable has at most one active post. `posts.list` by
  assignment returns every active post on it in one page, newest first, which
  the 20-deliverable cap keeps bounded.

`deliverables.submissionCounts` backs the opportunity modal's Assignments tab. For each
deliverable, in `deliverables.list` order, it counts the opportunity's creators who have
submitted: resubmission rounds don't add. It applies the same filter as the Submissions
tab (`isReviewableQueueRow` in `models/submissionQueue.ts`: a pending latest draft on a
non-active assignment, or an assignment whose creator row is gone, is skipped), so the
counts add up to `submissions.listOpportunityQueue` rows. It walks the
`by_deliverableId_and_assignmentId` index, taking each assignment's newest draft with one
`.first()` read, on a shared budget of 1,000 drafts; a deliverable the budget cut short
reports `isCapped: true` and the UI shows `N+`. `hasAssignments` rides along, because the
modal needs it to lock edits and listing every assignment just for that is wasteful.
Queue rows also carry `creatorId` and `creatorHandle` (the creator's `xAccounts.username`,
or null with no X account).

Public post reads and mutation responses use the explicit `postView` projection.
They include verification/removal times and caption-check status, but omit earnings
tracking markers, removal evidence keys, and the in-flight caption reservation.
Internal operations retain the full stored post for reconciliation.

`deliverableId` is required with no migration, since nothing is deployed yet. A
dev deployment holding submissions from before it won't accept the schema:
clear its `submissions`, `posts`, and `disputes` tables, then push again.

## Creator applications table

`applications.searchMine` feeds the creator's Applications page: one page of rows plus a
count for each tab. It is a creator-only query; the creator always comes from the caller.

- **Tabs.** `APPLICATION_TAB_STATUSES` maps every status to one tab. Applications lists
  `pending`, `rejected`, and `opportunityFull`; Offers lists `offered`, `offerExpired`, and
  `declined` (declined offers stay in Offers); Accepted lists `accepted`. The `tab` argument
  accepts `applications`, `offers`, or `accepted`. The result echoes `tab` so the client can
  tell which tab's rows it holds. "Hide rejected" hides `rejected` and `opportunityFull` (applications
  closed because the opportunity filled) and does nothing on Offers or Accepted. The status
  sort groups those two together, then falls back to newest submitted, then `_id`.
- **Read budget.** Each count reads at most `MAX_APPLICATIONS_READ` (300) applications,
  newest first within each status, and the applications tab's statuses share that budget.
  Search, filters, sorting, and paging then run in memory over those rows. A count that
  reaches its limit reports `isCapped: true`, and the UI shows "300+". Counts ignore the
  search and filters; `totalCount` is the filtered total. The requested tab's count is its
  joined rows (applications whose opportunity was deleted are skipped); the other tabs count the
  raw rows read, so they can include rows that would be skipped.
- **Arguments.** `page` is an integer from 1 and a page past the end is clamped to the last.
  `pageSize` is an integer from 1 to 50 and the search is trimmed to at most 100
  characters. Violations are `invalid_state` with reason `invalid_page`,
  `invalid_page_size`, or `search_too_long`. Each tab has its own default sort: Applications
  newest submitted first, Offers by `expires` ascending, Accepted by `accepted` descending
  (most recently accepted first). Ties always fall back to newest first.
- **Offer expiry.** Offer rows carry `offerExpiresAt` (absent when unset). The `expires`
  sort keeps a fixed group order whatever the direction (`offered`, then `offerExpired`,
  then `declined`) and sorts by `offerExpiresAt` within a group in the requested direction;
  offers without an expiry come last in their group.
- **Offer acceptance.** Accepted rows carry `offerAcceptedAt` (absent when unset). The
  `accepted` sort orders by it in the requested direction; a row without it comes last in
  both directions, and ties fall back to newest submitted, then application id.
- **Rows keep their details after an opportunity closes.** A row reads the opportunity and
  company directly rather than through `requireOpportunity`, so a closed, paused, or
  inactive-company opportunity still shows its title, company, and pay. `canStar` says
  whether creators can still see it, because starring a hidden opportunity is refused
  (`not_found`) while unstarring always works. A row whose opportunity was deleted is
  skipped, and a missing company shows an empty `companyName`.
- `submittedAt` is the application's creation time. Company logos are private media, so the
  row returns `companyLogoMediaId` and the client loads it with `media.getCompanyMedia`.

### Offer details (`applications.getMineDetail`)

`applications.getMineDetail({ applicationId })` is a creator-only query returning one of
the caller's applications with its opportunity brief (`creatorOpportunity`, including
`companyName`, with niches, skills and languages as names), `offerExpiresAt`,
`offerAcceptedAt`, `companyLogoMediaId`, `minFollowerRange`, and `termsRequired`.

- **Ownership.** Another creator's application, a missing one, and one whose opportunity was
  deleted are all `not_found`. A missing company gives an empty `companyName`.
- **Reads closed offers.** Like table rows, it reads the opportunity directly, so a closed,
  paused, or inactive-company opportunity still shows its brief to its applicant. It works
  for any application status.
- **Flags leave out the clock.** `canAccept` is true when the status is `offered` and the
  opportunity is `open` or `paused` with a free slot; `canDecline` is true whenever the status
  is `offered`. `acceptBlockedReason` (`opportunity_closed` or `opportunity_full`) is set only
  on an offered application that can't be accepted, and matches the `invalid_state` reason
  `acceptApplication` throws. Queries must not call `Date.now()`, so an offer past its expiry
  that the cron has not yet marked `offerExpired` still reports `canAccept: true`; the client
  compares `offerExpiresAt` to its own clock and `accept` refuses with `offer_expired`.
- **Follower range.** `minFollowerRange` is the stored enum value; the client labels it.
- **Terms.** `termsRequired` is true when the opportunity's `reviewPolicy` is not blank
  after trimming (`hasReviewPolicy`), for any application status. The terms text shown to
  the creator is `opportunity.reviewPolicy`.

### Accepting an offer (`applications.accept`)

`applications.accept({ applicationId, acceptedTerms? })` returns
`{ application, assignmentId, deliverableCount }`. `deliverableCount` is the number of the
opportunity's deliverables (bounded by `MAX_DELIVERABLES`) and stays stable once an assignment
exists; the client uses it for the "You have N new assignments" confirmation. When the opportunity has a review policy, `acceptedTerms`
must be `true`, otherwise it fails with `invalid_state` and reason `terms_not_accepted`; the
argument is ignored when the policy is blank. Checks run in this order: `not_found`,
`application_not_offered`, `offer_expired`, `opportunity_closed` or `opportunity_full`, then
`terms_not_accepted`. `createAssignmentFromOffer` re-checks and can still throw `conflict`
(`already_assigned`).

In one transaction the call marks the application accepted, takes a slot, and creates the
assignment already `active`, and sends a
single `applicationAccepted` notice (no `assignmentTermsAccepted`). Only claimed (ungated)
assignments start `termsPending`, so `assignments.acceptTerms`, `declineTerms` and `cancel`
apply only to those; on an accepted offer's assignment they fail with
`assignment_not_pending`. Declining an offer is `applications.decline`.

## Campaign lifecycle

Campaigns have no scheduled start or end dates and never close automatically.
Publishing opens a campaign; pausing stops recruitment without stopping metric
collection. Create and update accept no `startsAt` or `endsAt`. Those optional
columns remain in the storage schema solely so existing deployments can retain
old documents safely; they are ignored by all lifecycle, opportunity, and Analytics
rules. Opportunity application deadlines and offer expiries still apply normally.

`campaigns.close` checks ownership and closes immediately, recording server time in
`closedAt`. Repeating a close returns the existing record without changing its
timestamp. Recent posts or unknown historical verification times do not block
closure. Closing preserves accepted assignments and does not prevent their posts
from being verified afterward. Each post keeps its own collection and earnings
clock; campaign closure does not cancel earned obligations or wait for payment
approval or transfer. There is no close-eligibility query or waiting-period warning.

## Campaign analytics

`campaignAnalytics` exposes company-only queries. Each checks the campaign's owner
before reading its indexed data, and returns only the presentation fields needed by
the company UI. The public functions are:

| Query                | Inputs beyond `campaignId`                                            | Result                                                                                                                                                                                                                        |
| -------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `overview`           | None                                                                  | Campaign budget, paid spend/components, current performance, opportunity summaries, creator filter options, freshness and completeness                                                                                        |
| `spendHistory`       | UTC day-boundary `from`/`to` (exclusive end; up to 84 days)           | Successful payments grouped into UTC Monday weeks                                                                                                                                                                             |
| `performanceHistory` | Same date range                                                       | Last recorded cumulative totals per UTC day, with null for unavailable historical counters                                                                                                                                    |
| `listPosts`          | `paginationOpts`, optional `search`, `creatorId`, `sort`, `direction` | Current verified active post rows and matching count, each with the approved draft's `mediaId` so a row can show a frame (null when the submission is gone or out of scope); joins/filtering/sorting happen before pagination |
| `getPost`            | `postId`, same date range                                             | Saved submission content/media, current counters, historical readings, earnings terms, campaign tracking status, and allowed UI actions                                                                                       |

The overview also returns `trackingStopped` and `trackingEndsAt` from its current
posts. For a complete post set, `trackingEndsAt` is the latest known 32-day deadline
among posts eligible for collection; `trackingStopped` is true when no eligible
post has a known window. The client compares the deadline with its clock so the
label changes as time advances without a database write. A truncated post set
returns no campaign-wide deadline and cannot claim that all tracking has stopped.
Campaign status, `closedAt`, and legacy scheduled dates do not determine tracking.

Analytics exposes no manual metric-refresh action or cooldown/status query. The
header displays the saved observation timestamp. While posts remain eligible for
collection it uses relative time; after their windows end it uses the fixed
last-observed date. A closed campaign can still have posts collecting metrics.
Scheduled collection remains responsible for provider reads; viewing Analytics
never calls X.

**Money semantics.** Spent sums `payouts.amount` only where
`paymentStatus === "transferred"`, grouped by `transferredAt` for history. It does
not sum payment attempts or pending/approved payouts, subtract Stripe fees, or infer
refunds. This follows the existing company Home gross-spend convention. Payments
for replaced or removed posts remain included. Base/CPM components use the linked
recorded earning calculation's incremental amounts only when they reconcile to the
payout; legacy or unmatched components are null while the successful total remains
visible. Values are USD minor units; unsupported currency rows are excluded and
flag the result as partial. Opportunity budget use is opportunity paid spend divided
by the shared campaign budget, not a separate opportunity allocation.

When campaign payment reads are incomplete, overview, opportunity, and post-list
spend and component amounts are null rather than a possibly omitted or partial total. An indexed per-post
existence check still proves zero for posts with no successful transfers. Unknown
spend sorts last in either direction and displays as unavailable; opening a post
uses its separate bounded payment query, which also returns null amounts when its
own payment read is incomplete. Unrelated post, catalog, or metric-history limits
do not invalidate complete payment totals. Complete reads keep exact amounts,
including real zeros. Spend history returns null weekly amounts when successful
transfers are omitted, invalid, or undated: those transfers cannot safely be
assigned to a week, so neither a partial subtotal nor zero establishes weekly spend.

**Performance and history.** Current verified active posts contribute their last
stored counters even when their collection window has ended. No query initializes
earnings, fetches X, or moves a collection cutoff. `postMetricSnapshots` stores the
five optional counters with `observedAt`, `receivedAt`, and a stable per-post
`sourceKey`. A retry reuses the original observation without reapplying its counters;
changed payloads with the same key conflict. This prevents an old delivery from
overwriting a distinct observation with the same timestamp. Missing counters remain absent. Internal `posts.engagementUpdatedAt` timestamps track
each engagement counter independently, so a newer views-only reading cannot block a
delayed but newer likes observation. Existing `postViewSnapshots` continue
to serve as immutable earnings evidence and can supply legacy views history; there
is no invented likes/comments/reposts/quotes backfill. Campaign performance history
adds each current post's last recorded cumulative counter as of that UTC day's end;
it does not subtract consecutive readings or sum daily totals. Each known counter
carries forward independently across missing readings and after collection ends.
A flat line means the stored total is unchanged, not that activity on X stopped.
Days entirely before a known publication contribute zero; after publication, a
counter stays null until its first observation. If any contributing post's counter
is unknown, that campaign counter is null for the day. Newer current counters are
never copied into earlier history.

A lower views observation remains untouched in provider and earnings evidence.
Campaign and post-detail view charts leave it unavailable until an observation
recovers to the prior known total; they do not replace it with an invented maximum.
History reads include pre-range evidence within the shared observation budget so
changing the date range does not forget an unresolved regression. When that bounded
read cannot establish the earlier views baseline, views remain unavailable and the
result is partial rather than accepting a potentially lower total. Each in-range
stream also checks its first omitted timestamp; views are unknown from that point
onward, including days that would otherwise carry a stale total forward. Earlier
fully observed points remain usable. Overview and post summaries
still show the latest stored provider counters, so they can differ from a chart
with an unavailable corrected reading. Engagement counters use the latest observed
values, including corrections. The earnings regression hold and payment rules are
unchanged. Changes in which posts are currently active can also change campaign
totals across requests.

**Collection lifetime.** Each post collects for 32 elapsed days from its original
`firstVerifiedAt`, including the exact 32-day boundary. This is the unchanged
30-day earnings window plus a two-day collection margin, not 32 days of earnings.
Campaign status does not shorten or extend that window: older posts stop updating
even in open campaigns, and posts first verified after closure get their own full
window. Reverification and replacement retain the original clock. Removed,
inactive, or unverified posts and cancelled assignments do not collect. Missing or
invalid original verification timing never starts an invented window. Stored
counters remain visible after regular collection ends.

Daily selection uses the indexed verification cutoff. Scheduled reads and saving
provider responses also enforce the post's eligibility and window, so a response
arriving after its window expires cannot refresh Analytics totals. Reads near the
30-day earnings cutoff remain scheduled independently of campaign closure.
Stored financial evidence and earned obligations remain available. Analytics
history excludes observations beyond each post's known collection cutoff,
including legacy views and the baseline used for a selected range. Legacy financial
views before the original `firstVerifiedAt` are also excluded. For posts with
unknown original verification timing, it retains existing Analytics snapshots
without importing ambiguous financial views. Tracking details return
`trackingStopped` for persisted ineligibility separately from the nullable
`trackingEndsAt`; the client handles elapsed time. Earnings agreements, settlement
cutoffs, and their 30-day calculation window are unchanged.

Video caption checks retain the provider counters and their original observation
time on the verification record while content matching is pending. A successful
match can promote them into current totals if the post is still eligible and no
newer counter is stored. Failed or repeated completion cannot promote them again.
These pre-verification counts are not fabricated into Analytics history or an
earnings baseline at completion time; a later scheduled observation supplies
in-window evidence. This does not fetch X again or restart the 32-day clock. Older
pending records without retained counts rely on the normal scheduled collection.

**Bounded reads.** The initial read model caps current posts at 200, successful
payouts at 1,000, opportunities at 200, assignments at 500, and history
observations at 6,000 across a request. It reports `isPartial` on truncation or
unsupported/inconsistent financial data; the UI must keep that warning visible.
Overview joins only the parent and creator-name fields it needs. At the full payout
and post caps, those joins consume at most 4,000 index ranges plus bounded catalog
and authorization reads, below Convex's 4,096-range transaction limit. Freshness
comes from the per-counter clocks written atomically with new metric observations;
clockless legacy posts remain unknown because this table has no historical backfill.
Post filtering/sorting applies to the bounded campaign dataset before page slicing,
not just the browser's loaded rows. Search is trimmed and lowercased before enforcing
its 200-character limit. Cursors retain the remaining ordered IDs and bind company, campaign, filters, and
sort. Later pages recheck current visibility, skipping removals without skipping the
next surviving row. New posts enter on a return to the first page.
These are deliberate initial scale limits; larger campaigns need persisted
aggregates/search projections rather than raising caps or summing a page. Summary
queries must never use the currently visible post page as their input.

Opening a post provides `canViewAssignment` and `canOpenDispute`; only company
admins get the dispute action. The existing `assignments.get`, `deliverables.list`,
`opportunities.get`, and `disputes.create` operations independently enforce access.
Analytics never returns provider tokens, payout source keys, or payment credentials.

## Company-wide analytics

`companyAnalytics` reuses the campaign money, identity, and historical-counter
helpers. Its four company-only read queries derive the company from the caller's
active membership; no caller-supplied company ID is accepted. An optional
`campaignId` is ownership-checked before any campaign-indexed read. Company
members and admins can read; creator, inactive, and unauthenticated callers cannot.

| Query                | Inputs                                                                                  | Result                                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `overview`           | Optional `campaignId`, `from` (nullable), `to`                                          | USD spend/components, shared campaign budgets, current-post metrics, campaign breakdown, creator and campaign filters, freshness/completeness |
| `spendHistory`       | Optional `campaignId`; UTC day-boundary `from`/`to`, up to 84 days                      | Successful transfers grouped into UTC Monday weeks                                                                                            |
| `performanceHistory` | Same range; optional nullable `postedFrom`                                              | Daily recorded cumulative totals for the chosen publication cohort                                                                            |
| `listPosts`          | Overview period/scope plus `paginationOpts`, `search`, `creatorId`, `sort`, `direction` | Current verified posts with campaign identity, filtered and globally sorted before paging                                                     |

**Period semantics.** Omitted/null `from` means all earlier retained history; omitted
`to` means no upper bound. Explicit timestamps define a half-open `[from, to)`
interval. The frontend supplies UTC week/month boundaries. Performance and Posts
select current verified active posts by `postedAt`, then show their latest stored
counters. This is a publication cohort, not engagement gained during the period.
Successful payment totals and post-row Spent instead select by `transferredAt`.
A historical post may contribute spend without contributing current performance.
The post detail remains the existing lifetime campaign detail, so its successful
payment total can differ from a period-filtered list row.

The Spend chart's range is independent of the page Period filter. Performance
history takes `postedFrom` for that filter and `from`/`to` for its chart window;
it adds the selected posts' last recorded totals as of each UTC day's end.
The campaign selector lists the company's non-draft campaigns independently of
the selected period/campaign. Budget totals and accepted creator counts are
campaign-level values, not period allocations. Each campaign's Budget used is its
period's successful payments divided by that campaign's own shared budget.
A deleted or otherwise unavailable historical campaign retains its successful
company-scoped payments under “Unavailable campaign”, with unknown budget.

**Bounds and incomplete data.** The company endpoints share caps of 100 non-draft
campaigns, 200 current posts, 1,000 successful transfers, 500 assignments, and 6,000
history observations per request; these limits are not multiplied by campaign
count. Transfers use the company/payment-status/transfer-time index (or the
existing campaign counterpart), applying selected dates before the cap. An
indexed sentinel catches undated or negative-dated transfers that cannot be
assigned to a period. Current-post date filtering follows the shared bounded
post read because posts are indexed by campaign/active/verified, not publication
time. Matching rows beyond that read remain partial rather than exact zeros.

Truncated or invalid payment reads return null overview, breakdown, and post money
amounts; an indexed existence check can still prove zero for a post that has never
received a successful transfer. Missing recorded components remain null while a
known successful gross amount stays available. Incomplete post/catalog reads
return unknown aggregate counters/freshness, and incomplete campaign budgets are
null. A missing publication date cannot silently certify a period's metrics as
zero. `isPartial` remains visible for bounded results, and retained row/count
values are only the visible subset. Pagination binds the company, campaign,
period, search, creator, sort, and direction; cursor IDs only intersect already
authorized records and never authorize additional database reads.

No company-wide query fetches X, creates financial obligations, or changes lifecycle
rules. The unchanged 32-day per-post collection window, 30-day earnings window,
post-close verification, passive timestamp, and cumulative history behavior are
shared with Campaign analytics. Tests cover cross-company denial, period and
campaign filtering, deleted historical parents, incremental payment components,
unknown/capped totals, pagination, shared history limits, and full-cap transactions
with distinct post parents and unavailable historical campaigns.

## Campaign creators

`assignments.listCampaignCreators` returns one row per creator on a campaign for the
company's Creators tab (model in `convex/models/campaignCreators.ts`).

- Each row carries `profilePictureMediaId` when the creator has a picture, read from the same
  user row the name comes from, so the table shows a face rather than initials.
- Each row has an `opportunities` breakdown (never empty, one entry per assignment with its own
  `posts` and `earnings`), ordered by earnings descending, then newest assignment first. Row
  `posts` and `earnings` are the sums of that breakdown. Rows are ordered by total earnings, then
  by their newest assignment.
- `avgLikes` is the unrounded mean of synced `likes` over the creator's active, non-removed posts
  on the campaign, from the same capped post read; it is `null` when no post has synced likes.
- The row carries no email or profile fields. The UI reads those from `creators.get` when a
  company member opens the profile or copies the email.

- Included statuses are `active`, `completed`, and `cancelled`; `termsPending` assignments are
  excluded.
- Per-opportunity `posts` counts posts that are active and not removed, whether or not they are verified.
- Per-opportunity `earnings` is the sum of the assignment's payout amounts in cents, in any status. It assumes
  every payout is USD.
- Reads are capped at 200 assignments, 500 posts, and 1000 payouts. `isCapped` is true when any
  cap was hit, so the totals may be partial.
- The assignment cap counts assignments, not creators: the newest 200 are kept, so a creator's
  `opportunities` breakdown, totals, and `avgLikes` can be truncated. `isCapped` flags it.
- A missing campaign, or one owned by another company, fails with `not_found`.

## Payout records

The [earnings rules and payment contract](EARNINGS.md) defines the calculator's
verification clock, fixed/variable earnings, cutoffs, and handoff to Stripe
collection. Its [internal operations](EARNINGS.md#internal-operations) record
measurement evidence and settle one due period.
Its [scheduling state](EARNINGS.md#scheduling-state) tracks due work through
verification and cutoffs. A cron every 15 minutes discovers due work in pages of 25;
isolated workers settle missed periods, retry missing evidence, and park failures
for attention. See [execution and recovery](EARNINGS.md#scheduled-execution-and-recovery).
This section describes the payout operations those settlements use.

Public [`earnings.get` and `earnings.listCalculations`](EARNINGS.md#earnings-detail-and-calculation-history-reads)
read a deliverable's agreement and calculation history. Their model is in
`models/earningsHistory.ts`, separate from settlement writes. Access comes from
the agreement's stored ownership, so history survives deleted parents. Calculation
increments are not payment confirmations; unresolved and covered rows add no
payable amount. The existing payout reads provide review and payment status.

`payouts` records individual finalized earning obligations. Every payout identifies
one post and its assignment; both an assignment and a post can have several payouts.
An earning period is optional. Ownership is stored on the payout so historical reads
do not depend on an assignment, campaign, or post remaining active or present.

- `payouts.get({ payoutId })` returns one authorized payout. Missing and inaccessible
  payouts both return `not_found`.
- `payouts.list({ paginationOpts, assignmentId?, campaignId?, approvalStatus? })`
  returns a page ordered by `reviewRequestedAt` descending, then creation time
  descending for ties. Filters combine and only narrow the caller's scope.
  For company callers, filters naming an existing campaign or assignment owned by
  another company return `not_found` before scanning payouts. Missing parents fall
  back to the payout's stored ownership so historical payouts remain readable.
  Creator and operator access is unchanged by parent existence or company ownership.
  Other filters with no visible matching payouts return an empty page. Parent-filtered
  queries cap rows scanned per page, so a short or empty page with `isDone: false`
  must be continued using `continueCursor` and the same filters.
- Creators see their own payouts, company members and admins see their company's,
  and operators can read all payouts. Company scope comes from verified membership;
  callers cannot supply a creator or company ID to override it.
- Both endpoints return an explicit public view, excluding `sourceKey` and
  `approvedBy`. The source key is for internal earning-event deduplication and the
  approver ID is audit metadata.
- `deliverableId` is returned when stored on the payout, including after related
  records are deleted. It remains absent on legacy payouts without a stored ID;
  reads neither infer it from a live post nor backfill historical records.
- Each view includes `review: { hasOpenDispute, canApprove }`. `hasOpenDispute`
  reflects any current open assignment dispute, including one about a different
  post on the assignment. It remains true if a dispute opens after approval;
  that does not revoke the stored approval. `canApprove` is true only for the
  owning company's current admin when the payout is pending and undisputed.
  Creators, company members, and operators receive false. Company scope and
  role come from the caller's verified, active membership, never request input.
- Review enrichment happens after ownership filtering and preserves every row,
  sort order, and native pagination metadata. List reads check disputes once per
  distinct assignment in the returned page. These reads do not write records or
  change deadlines. An overdue payout stays pending until an approval operation
  runs; clients can display the stored `approvalDueAt` without treating elapsed
  time as proof of approval.

Approval and payment status are separate. `transferred` means money reached the
creator's payment-provider balance, not their bank. Times are Unix milliseconds;
`amount` is stored in integer currency minor units (cents for USD, yen for JPY),
alongside `currency`. Renaming the field does not rescale existing monetary values.

### Creator earnings summaries

The Earnings page reads two creator-only routes (`creatorQuery`; companies and
operators get `forbidden`). Both read the caller's own payouts through
`by_creatorId_and_reviewRequestedAt`; the logic is in `models/payoutSummaries.ts`.

- `payouts.summary({ from, previousFrom })` totals what the creator earned since
  `from`, by when each payout was finalized (`reviewRequestedAt`). It returns each
  payout's `{ at, amount }` oldest first for the chart, and the six posts that earned
  the most, each with the approved draft's `mediaId` for its thumbnail (`url` and
  `mediaId` are null once a post is deleted; `mediaId` alone when the draft carried
  no video). `from: null` is all time. With
  `previousFrom`, it also totals `[previousFrom, from)` for the percentage change;
  `previousFrom` without `from`, or not before it, is `invalid_state` /
  `summary_range_invalid`. Clients pass start times in the creator's timezone, since
  "this month" depends on it. Reads at most 2,000 payouts; `isPartial` says more exist.
- `payouts.periods({})` groups the creator's payouts by earning period, newest
  first. A payout without a period, such as a fixed fee, is its own row. Each row
  has the gross `amount`, `cleared` (transferred to the creator's Stripe balance),
  `approvedAt` (the last approval, once every payout in the row is approved), and
  Stripe's fee and the creator's net per settlement currency, from succeeded charges
  whose fee Stripe has reported. Reads at most 500 payouts; `isPartial` says more exist.

Amounts add up without conversion because every payout is in USD for now.

### Creator posts

The Posts page reads three creator-only routes (`creatorQuery`; companies and operators
get `forbidden`). The logic is in `models/creatorPosts.ts`.

- `posts.listMine({})` returns the caller's active posts, newest by `postedAt` (or the
  link's save time before verification), each with the deliverable title, opportunity,
  company, approved caption and video, current X counts, and `earnings`. Posts aren't
  indexed by creator, so it walks the 50 most recent assignments per posting status
  (`active`, `completed`, `cancelled`) and their approved submissions; `isPartial` says
  something was left out. `metricsUpdatedAt` is the latest `viewsUpdatedAt`.
- Earnings follow the deliverable: a payout with a `deliverableId` counts for that
  assignment's current post on the deliverable, so a replacement keeps what the
  replaced post earned. A legacy payout without one counts for its own `postId`.
- `posts.getMine({ postId })` adds the assignment's agreed terms and each payout, oldest
  first. A replaced post, a missing one, and another creator's are all `not_found`.
- `posts.viewHistory({ from, postId?, metric? })` returns each observed change in one
  count (`views` by default, or `likes`, `comments`, `reposts`, `quotes`) since `from`
  (null for all time), from `postViewSnapshots`, measured from the post's last count
  before `from`. Changes can be negative. It reads at most 4,000 snapshots, newest first,
  and the total stays exact when history is capped. Each X refresh saves the post's
  engagement on the same snapshot as its views, so engagement history starts when that
  shipped; older snapshots have views only.

### Recording finalized earnings

`internal.payouts.create({ assignmentId, sourceKey, amount, currency, postId,
earningPeriod? })` records a finalized earning and returns the stored payout.
Only trusted backend functions call it; creators, companies, and operators do not
have a public payout-creation endpoint. The caller is responsible for calculating
the earned amount and deciding when it is final.

- Ownership comes from the assignment. The required post must exist and link to
  that assignment through its submission. Parent activity and assignment status
  do not determine whether historical earnings can be recorded.
- `amount` must be a positive safe integer in the currency's minor units.
  Currency is trimmed, lowercased, and checked for three ASCII letters. This is
  format validation; provider-supported currencies and currency-specific payout
  limits belong to the later payment integration.
- An optional earning period must use nonnegative integer Unix milliseconds,
  with `startsAt < endsAt <= reviewRequestedAt`.
- Creation sets `reviewRequestedAt` from server time, `approvalDueAt` exactly
  72 hours later, `approvalStatus: "pending"`, and `paymentStatus: "notStarted"`.
  The deadline is not rounded to the opportunity half-hour schedule.
- `sourceKey` is a trimmed, nonblank earning-event identifier supplied by the
  trusted earnings caller; `createPayout` does not generate it. The caller must
  reuse the key for every retry of the same earning, including a recalculation
  that changes the amount (which returns a conflict rather than another payout).
  Different earnings on one assignment use different keys. The same key may be
  used on another assignment.
- A single mutation reads the `(assignmentId, sourceKey)` index and inserts the
  payout. This enforces uniqueness transactionally; the index alone is not unique.
  Retrying with the same amount, currency, post, and period returns the existing
  payout without changing its deadline or approval/payment progress. Changed
  details return `conflict` with reason `payout_source_conflict`. Identical retries
  still reconcile after related records have been deleted.

The earnings-calculation workflow generates stable source keys from the stored
earnings agreement, period index, and settlement component. The
[earnings handoff](EARNINGS.md#earnings-to-payment-handoff) defines identity at the
assignment/deliverable level so a replacement post cannot reset the fixed fee or
cap. Keys identify the earning itself, not the attempt: a fresh random key on
each retry would allow duplicate payouts.

This operation records obligations; it does not calculate fixed fees or view-based
earnings, approve payouts, or schedule payments.

### Approval and dispute holds

`payouts.approve({ payoutId })` lets a company admin approve their company's payout.
The route uses `companyAdminMutation`; creators, ordinary members, and operators
cannot approve on a company's behalf. Missing and foreign payouts return
`not_found`. Successful approval returns the same public view as `get` and `list`.
The returned review context reflects the new approved state. A previous read's
`canApprove` value is only a UI hint: the mutation rechecks current membership,
ownership, and open disputes before approving a pending payout. Cancellation or
missing parent records do not independently block review of an existing obligation.

- Manual approval records `approvalStatus: "approved"`, server-time `approvedAt`,
  `approvalSource: "company"`, and the authenticated user's ID in `approvedBy`.
- A cron calls `internal.payouts.autoApprove({})` every 15 minutes. It scans pending
  payouts with `approvalDueAt <= server time`, approving eligible rows with
  `approvalSource: "automatic"` and no `approvedBy`. The original 72-hour deadline
  is exact; the stored approval happens on the next run, up to 15 minutes later.
- Each transaction scans at most 50 payouts. Cursor continuations keep the initial
  cutoff and advance past held payouts, so a page of disputes cannot starve later
  eligible payouts. A new cron sweep revisits any remaining pending payouts.
- Any open dispute on the assignment blocks a new approval, including a dispute
  about a particular post. Manual approval returns `invalid_state` with reason
  `payout_disputed`; automatic approval skips the payout. The indexed dispute read
  and approval write happen in the same transaction.
- All assignment disputes must be resolved before approval can proceed. Resolution
  never changes `reviewRequestedAt` or `approvalDueAt`; an overdue payout becomes
  eligible on the next sweep, while a future deadline still has to be reached for
  automatic approval. Resolution does not recalculate the payout amount.
- Already-approved payouts are unchanged on repeated calls, preserving the first
  approval's source, time, and actor even if another dispute is opened later.
  Manual approval and the automatic sweep can safely race; the first approval wins.
- Manual approval needs a card the company can be charged to. Companies need one to
  open an opportunity at all, so this guards a card that expired since. Without a saved card,
  or with an expired one, `payouts.approve` and `payouts.approveMany` return
  `invalid_state` with reason `payment_method_required` and nothing is approved.
  This is checked after disputes, so a disputed payout still reports
  `payout_disputed`. Automatic approval does not check the card; collection marks
  those payouts `needsAttention` (`company_card_missing`) and retries them once a
  card is saved.
- `payouts.approveMany({ payoutIds })` is Pay All: up to 50 ids in one transaction
  (`too_many_payouts` past that), company admins only. It approves each pending,
  undisputed payout of the caller's company like `approve` does, and returns
  `{ approved, skipped }`. Skipped payouts carry a reason: `payout_disputed`,
  `not_pending`, or `not_found` (missing or another company's). Duplicate ids are
  handled once.

### Company Pay out page

Company members and admins read the Pay out page through two `companyQuery` routes;
the logic is in `models/companyPayouts.ts`.

- `payouts.listForCompany({ tab, paginationOpts })` pages the company's payouts.
  `tab: "pending"` (the All tab) is newest `reviewRequestedAt` first; `tab: "approved"`
  (Past Payments) is newest `approvedAt` first. Each row is the public payout view
  plus `campaignTitle`, `creatorName` (for sorting; empty without a name on file), the
  assignment's `cpmRateCents` and `fixedFeeCents` (null
  once the parent is deleted), and `earnings: { variableCents, fixedCents }`, summed
  from the recorded calculations linked to the payout. `earnings` is null when no
  calculation records the payout. `paymentIssue` is the latest attempt's `failureCode` while
  the payout needs attention (a charge block such as `payout_disputed`, or a Stripe
  decline code), else null. `openDisputeId` is the open dispute on the
  assignment holding the payout, or null.
- `payouts.companyTotals({})` returns `paidOut` (transferred) and `owed` (everything
  not yet transferred, pending or approved) per currency. It reads at most 2,000
  payouts per payment status; `isPartial` says more exist.

Dispute holds are derived from current dispute rows, not copied to each payout.
Approval preserves the amount, deadline, and payment status; it does not send money.
Stripe execution and bank-payout reconciliation remain separate integration work.
That future payment operation must check current disputes again before transferring
funds, including disputes opened after approval.

### Company disputes page

The company Disputes page reads the shared dispute routes plus two `companyQuery`
routes; the logic is in `models/disputes.ts` and `models/assignments.ts`.

- `disputes.list` and `disputes.get` add `creatorName` and `creatorPictureId` for every side
  (the modal's Opened by), `creatorEmail` for company users and operators, `reviewerEmail` (the claiming Tomoji admin's) for every side
  once a dispute is claimed, and `actionNeeded` for the caller (see below). Creators
  never get user IDs.
- `disputes.counts({})` returns the company's `open` and `resolved` counts for the
  Active and Past tabs. Each reads at most 101 rows and reports `{ value, capped }`
  with `value` stopping at 100.
- `assignments.searchForCompany({ creatorName? })` finds the company's assignments in
  any status by creator name (substring, ignoring case; blank lists all), newest
  first: up to 20 from the newest 200. Each option carries `creatorId`,
  `creatorName`, and `opportunityTitle` so the create form can pick a creator and,
  when they have more than one assignment, which one.

### Dispute review

Companies (admins) and creators open disputes; Tomoji operators review them. The two
sides settle a dispute over email, and only the reviewer records the result.

- `disputes.claim({ disputeId })` (operators) makes the caller the reviewer of an open
  dispute, replacing any earlier one, which is also how a dispute changes hands.
  Claiming one you already review is a no-op; otherwise both sides get a
  `disputeClaimed` notification.
- `disputes.resolve({ disputeId, outcome, note? })` (operators) ends it as `approved`
  (the opener's favor), `denied`, or `closed` (settled with no ruling). Only the
  reviewer can (`forbidden`, reason `not_reviewer`); a resolved dispute is
  `invalid_state` `already_resolved`. The reviewer is stored as `resolvedBy`.
- Operators can't open disputes (`forbidden`, reason `operator_cannot_open`).
- `actionNeeded` is false until a dispute is claimed. Then it is true for the company
  (it always starts the email to the creator and the reviewer), for the creator only
  when the company opened it, and for the operator who reviews it.

There is no migration, since production had no disputes. A dev deployment holding
disputes from before this design (`withdrawn`, `resolvedByRole`,
`overriddenResolution`) won't accept the schema: clear its `disputes` table, and
delete any `notifications` rows with type `disputeOverridden` (left by the old
override flow), then push again.

## Tests

`convex/tests/` should mirror the source tree. For example:

```text
models/users.ts
tests/models/users.test.ts
```

Shared fixtures and testing utilities should stay in `tests/helpers.ts`.

Use `campaignArgs` and `submissionArgs` for shared input fixtures, with explicit
scenario overrides. Expected submission views remain independent of production
serializers. `expectApiError` can assert both code and reason without invoking an
operation twice. Preserve raw inserts for invalid/legacy data and public-route calls
when testing route behavior.

Prefer testing model functions directly with `t.run()`. Use the `api.*` route path when the behavior you are testing specifically involves authorization, argument validation, or route behavior.
