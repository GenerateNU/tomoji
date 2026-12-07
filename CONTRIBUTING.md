# Contributing to Tomoji

Found a bug? Open an issue. Docs out of date? Update them. Hit a rough edge in the dev
setup? Smooth it out for the next person.

**Take ownership. Make it better. Ship it.**

This doc has two halves:

- **[Part 1 — Day one](#part-1--day-one)**: get the app running on your machine. Do this once.
- **[Part 2 — Working here](#part-2--working-here)**: how we write and ship code, every day.

---

# Part 1 — Day one

## What you need first

| Tool | Why                                 | Install                                                                                                         |
| ---- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Bun  | Runtime and package manager (1.3.9) | [bun.sh](https://bun.sh)                                                                                        |
| Node | v22 or newer — runs CLI tools       | [nodejs.org](https://nodejs.org)                                                                                |
| Just | Command runner                      | mac `brew install just` · win `winget install Casey.Just` · [other](https://github.com/casey/just#installation) |

> [!IMPORTANT]
> **On Windows, run everything from Git Bash**, not PowerShell or cmd. `just` executes
> recipes with `sh`, which Git for Windows provides. Everything below works identically on
> macOS, Linux, and Windows-in-Git-Bash.

## Step 1 — Clone and install

```bash
git clone https://github.com/GenerateNU/tomoji.git
cd tomoji
just setup
```

`just setup` installs dependencies and creates `.env.local` from the template.

## Step 2 — Get the WorkOS values

Ask a TL for these two and paste them into `.env.local`.

```text
WORKOS_API_KEY
WORKOS_CLIENT_ID
```

Then generate your **own** cookie password — this one is not shared:

```bash
bun -e 'console.log(crypto.randomUUID()+crypto.randomUUID())'
```

Paste it as `WORKOS_COOKIE_PASSWORD`. It isn't a WorkOS credential; the SDK uses it to
encrypt your local session cookie, so every developer should have a different one. It must
be at least 32 characters.

Leave the rest of the file alone — the Convex values fill themselves in next.

## Step 3 — Create your Convex deployment

```bash
just bd
```

The very first time, this opens your browser to sign in to Convex — create a free account
there if you don't have one, then come back to the terminal.

It then creates a Convex dev deployment **that is yours alone** and writes
`CONVEX_DEPLOYMENT` and `NEXT_PUBLIC_CONVEX_URL` into your `.env.local`.

It will then fail complaining about a missing environment variable. That's expected —
step 4 fixes it.

Now that your deployment exists, send a TL your webhook URL:

```bash
just webhook-url
```

They'll create the webhook in the WorkOS dashboard and send back a secret. Do this
before step 4, you can't finish setup without it.

The webhook must be subscribed to all ten events `convex/auth.ts` handles. WorkOS
only sends what the endpoint asked for, so a missing one fails silently:

| Event                                                                | What it does                                  |
| -------------------------------------------------------------------- | --------------------------------------------- |
| `user.created`, `user.updated`                                       | Create or refresh the `users` row             |
| `user.deleted`                                                       | Deactivate the account                        |
| `organization_membership.created`, `organization_membership.updated` | Join a company, or change role                |
| `organization_membership.deleted`                                    | End the membership and deactivate the account |
| `invitation.created`                                                 | Record the pending invite                     |
| `invitation.accepted`, `invitation.revoked`                          | Clear the pending invite                      |
| `invitation.resent`                                                  | Push the invite's expiry out                  |

> [!NOTE]
> There is no localhost URL for the backend. Convex runs your `convex/` code in the cloud;
> `just bd` is a file watcher that pushes changes up and streams logs back. Use
> `just dashboard` to browse data and read logs.

## Step 4 — Give Convex the WorkOS and S3 settings

Paste the secret from step 3 into `.env.local` as `WORKOS_WEBHOOK_SECRET`.
Ask a TL for the QA/dev bucket name and region, then fill in `S3_MEDIA_BUCKET`
and `S3_MEDIA_REGION` in `.env.local`, and for `WORKOS_OPERATOR_ORG_ID` — the
WorkOS organization that stands for Tomoji itself. Existing contributors must add
all three entries too. Then run:

```bash
just convex-env
```

Convex reads `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_WEBHOOK_SECRET`, and
`WORKOS_OPERATOR_ORG_ID` from the deployment rather than `.env.local`, and this copies
all four across along with `S3_MEDIA_BUCKET` and `S3_MEDIA_REGION`. If you have the
shared `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in `.env.local`, it copies those
too: Convex signs every upload, so without them uploads fail even on localhost.

The S3 media foundation also requires a bucket and region on **your personal Convex dev
deployment**. This is a one-time setup for new and existing contributors; pulling the PR
does not copy deployment variables to your account. `just convex-env` handles all
five settings in one command.

These are server-side Convex settings. `.env.local` supplies the setup command,
but the backend reads the copied deployment values. Do not prefix them with
`NEXT_PUBLIC_`. See [S3 media foundation](docs/S3.md) for production/preview setup
and the separate credentials and browser-upload prerequisites.

Stripe settings are optional; `just convex-env` copies them only when `STRIPE_SECRET_KEY`
is set. To work on payments, follow the setup in [Stripe creator payouts](docs/STRIPE.md)
first.

Restart `just bd` and it should print `Convex functions ready!`.

## Step 5 — Run the app

Two terminals:

```bash
just bd         # leave running — Convex logs appear here
```

```bash
just fd         # http://localhost:3000
```

## Step 6 — Confirm it works

1. Open http://localhost:3000 and click **Sign in**. You should land on Tomoji's `/login`
   page. Sign up or log in with an email and password, or with Google.
2. After signing in, your email should appear in the header.
3. `just test` — the suite should pass.
4. `just ci` — should exit clean.

If all four work, you're set up.

## If something went wrong

**`WORKOS_CLIENT_ID is not set` or `Missing environment variables: WORKOS_WEBHOOK_SECRET`**
— you skipped step 4, or never got a secret from a TL. Run `just convex-env`; it tells you
which one is missing.

**`Missing environment variables: S3_MEDIA_BUCKET, S3_MEDIA_REGION`** — fill in both in
`.env.local` and run `just convex-env` (step 4).

**Uploads fail with `CredentialsProviderError`** — your deployment has no AWS keys. Add the
shared `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` to `.env.local` and run `just convex-env`.

**Signed in, but the app can't read your identity** — the token's `iss` doesn't match
`convex/auth.config.ts`. Paste the access token into [jwt.io](https://jwt.io) and compare
`iss` against `https://api.workos.com/user_management/<WORKOS_CLIENT_ID>`. Convex fails this
check silently, returning `null` rather than raising.

**Signed in, but you have no `users` row.** Account data arrives by WorkOS webhook, not at
sign-in, so this means the webhook isn't reaching your deployment. Check the WorkOS
dashboard's webhook delivery log first — it shows the response your endpoint gave. A 401
means your `WORKOS_WEBHOOK_SECRET` doesn't match that webhook; nothing at all means the URL
points somewhere else. Your `users` table stays empty either way.

**You're signed in but every operator route returns `forbidden`** — either
`WORKOS_OPERATOR_ORG_ID` isn't set on your deployment (`bunx convex env get
WORKOS_OPERATOR_ORG_ID`), or you aren't in that organization. Without it, joining the
staff org makes you an ordinary company user instead.

**`Could not find public function for 'companyHome:earnings'` (or another query)** —
the browser is calling a backend that does not have the checked-out branch's functions.
For stacked PRs, check out the branch you are reviewing, including its parent commits.
Run `just bd` from that checkout and wait for `Convex functions ready!`; fix any reported
backend errors before retrying. Confirm `NEXT_PUBLIC_CONVEX_URL` in `.env.local` points at
the same personal dev deployment as `CONVEX_DEPLOYMENT`, then restart `just fd` if the URL
changed. The dashboard's **Try again** button retries a read; it cannot deploy missing
functions. Do not deploy to production to fix a local review environment.

**`Module has no exported member` from `convex/_generated`** — generated types are stale.
Make sure `just bd` is running.

**"invalid redirect URI"** — `NEXT_PUBLIC_WORKOS_REDIRECT_URI` must match a Redirect URI in
the WorkOS dashboard character for character, including the port.

**CI passes locally but fails on GitHub** — usually a stale `bun.lock`, since CI installs
with `--frozen-lockfile`. Run `bun install` and commit the lockfile.

---

# Part 2 — Working here

For backend codebase conventions, see [docs/BACKEND.md](docs/BACKEND.md). For frontend
conventions, see [docs/FRONTEND.md](docs/FRONTEND.md).

## Version control

[Conventional Commits](https://www.conventionalcommits.org/):

```text
feat: add creator application form
fix: correct org scoping on campaign list
docs: document convex env workflow
chore: upgrade convex to 1.46
test: cover requireIdentity deny case
```

Branch from `main`, open a PR, get one approval, squash merge. CI must pass before merge.

> [!IMPORTANT]
> Keep PRs small and focused. If a ticket looks like more than one to two weeks of work,
> the scope or the requirements probably need another conversation first.

## Commands

`just` on its own lists all available commands. The five you'll use daily:

```bash
just fd        # frontend — localhost:3000
just bd        # Convex — watches convex/, streams logs
just ci        # typecheck + lint + format + test. Run before you push.
just ci-full   # just ci, then the Playwright browser tests (not run in CI)
just test      # tests once
just format    # format everything in place
```

### Demo data for local development

With `just bd` running, confirm Convex is pointed at your local or personal dev deployment,
then opt that deployment into seeding:

```bash
bunx convex env set TOMOJI_DEV_SEED true
just seed
just seed-more 30 # optional: fill out the opportunity feed for pagination
```

`just seed` populates every application table under the **[Demo] Northstar Studio launch**
campaign. It includes an application offer, an assignment to start, a draft waiting for a
company review, a change request, an approval waiting for a post, and a posted assignment
with example earnings and a dispute. It also adds three more offers for trying the accept flow:
one expiring in about 18 hours (shows the live countdown and a four-item terms and conditions
step), one expiring in about three days with no review policy (accepts in one step), and one
that has already expired. Countdowns are relative to the time you seed, so refresh them with
`just seed-clear && just seed`. Run it on a fresh dev deployment if you want an empty
starting point. Rerunning it reuses the demo campaign, preserves other data, and does not reset
actions you took while testing. Run `just seed-clear` only when you want to delete the seeded
campaigns and activity linked to them, then start over.

Synthetic accounts cannot sign in through WorkOS. For browser testing, finish onboarding on your
dev creator account and pass its email and the email of a dev company admin that has synced to
Convex. Either field can be omitted to use the synthetic account for that role.

```bash
just seed '{"creatorEmail":"creator@example.com","companyAdminEmail":"admin@example.com"}'
```

Use the same arguments on retries. To add pagination data to the signed-in demo, use
`bunx convex run seed:more` with the same JSON fields and `"count": 30`.

Uploads, X credentials, Stripe records, and invitations are inert fixtures. Seeded drafts contain captions and
review history; to test playback or AI transcription, upload a real clip to the **Not started**
assignment using the app and the normal dev S3 configuration. Seeding makes no provider calls
and does not send invites or initiate payments.

#### Company Analytics demo

For populated Analytics backed by your personal dev database, use the email of an
existing company admin who can sign in locally. Keep the same development-only
`TOMOJI_DEV_SEED=true` opt-in above, then run:

```bash
bunx convex run seedAnalytics:run '{"companyAdminEmail":"admin@example.com"}'
```

Open the returned campaign at `http://localhost:3000/campaigns/<campaignId>/analytics`.
The separate **[Demo] Analytics** campaign contains three synthetic creators, three
opportunities (one empty), three current verified posts, and one removed historical
post. Its daily observations span the past six weeks. Initially, 16 successful
payments total **$1,758.40** (**$400 base + $1,358.40 CPM**), including the removed
post's $140. Two disputed pending payments ($25 and $50) stay excluded from spent.
Use these to check the cards, shared-budget bars, chart ranges, metric selectors,
post search/filter/sort, and post/assignment details. The seed returns counts and
totals from the stored data. Rerunning it preserves the existing demo and edits.

These are database fixtures, not live X or Stripe evidence. Links use `.example`,
no media is uploaded, no provider accounts are linked, and seeding schedules no
work. The demo campaign is closed, and every post's earnings
collection window and schedule are complete. The daily collector therefore leaves
the fixtures unchanged and makes no provider requests. The Analytics header shows
the date of the last stored observation and has no manual refresh control.
Pending payouts remain held by open synthetic disputes; keep those holds in place.
Performance shows cumulative recorded totals, remaining flat after collection ends.
Days before a post's first known observation remain unavailable rather than inferred
from today's total. Provider playback/linking/payment behavior is not tested by this seed.

To remove only this demo, supply its returned ID and the same company admin:

```bash
bunx convex run seedAnalytics:clear '{"companyAdminEmail":"admin@example.com","campaignId":"<campaignId>"}'
```

Cleanup validates the campaign's demo marker and company, preserves other campaigns
and your real account, and refuses a demo whose creators were linked to providers,
reused elsewhere, or whose payouts acquired payment attempts or scheduled work.
Clear and rerun to rebuild the dates relative to today.

#### Campaign closing-rule demo

To see the 32-day closing restriction in the local app, keep `TOMOJI_DEV_SEED=true`
on your personal dev deployment and leave `X_METRICS_SYNC_ENABLED` unset or `false`.
With the current backend synced, run:

```bash
bunx convex run seedCampaignClosure:run '{"companyAdminEmail":"admin@example.com"}'
```

Sign in as that company admin, open `http://localhost:3000/campaigns`, and find
**[Demo] 32-day closing rule** under **Live**. Open that campaign, then choose
**⋯ → End Campaign** beside its name in the campaign sidebar.
The dialog shows the earliest closing date and disables **Yes** until 32 elapsed
days after the demo post's first verification.

This separate fixture creates an open campaign, a paused opportunity, and one
synthetic verified post with its supporting assignment/submission records. It
creates no earnings, payouts, provider connections, or scheduled work. Keep X
collection disabled while this synthetic open campaign is present. Rerunning the
seed preserves the original verification time and deadline; it does not reset
the waiting period or change existing campaigns.
