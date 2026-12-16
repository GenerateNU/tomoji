# Showcase seed

Builds a marketplace deep enough to demo: 25 companies, 21 creators, 70-odd
briefs, a full applicant pipeline, published posts with metric history, settled
payouts and a worked dispute queue. Unlike `convex/seed.ts` it is built to run
where real data lives.

The demo company carries most of that weight on purpose — around twenty briefs
across every status, eighty applications, fifty assignments, forty drafts and
thirty payouts, a third of them still waiting on approval. The demo creator has
something on every tab they can open and enough posting history to fill the
24-week activity grid.

Run it on your own dev deployment first. Production runs once, before showcase.

## Commands

```bash
just seed-showcase
```

```bash
just seed-showcase-status
```

```bash
just seed-showcase-clear
```

Re-seeding is `clear` then `run`. `run` refuses to build a second world on top
of the first.

Both are actions that drive a sequence of small mutations. A Convex mutation
gets a second of compute and a few thousand writes; this world is far more of
both, so no part of it can be one transaction. Each phase takes an offset, does
a slice, and reports whether more is left. Phases hand nothing to each other in
memory — every row leaves a receipt, so the next phase reads its input back out
of the database (`convex/models/showcase/rebuild.ts`).

The practical consequence: a run that fails part-way leaves a partial world
rather than nothing. Run `just seed-showcase-clear` and start again.

## How the reset is safe

Every insert also writes a `showcaseSeeds` receipt: `{ runId, table, docId }`.
`clear` reads those receipts and deletes exactly those rows. Nothing is matched
by title, nothing is inferred, and a row with no receipt cannot be deleted.

Three further guards:

- A receipt naming a table outside `SEEDED_TABLES` stops the whole teardown
  rather than deleting anything.
- A `users` or `companies` row is only deleted if it still looks synthetic — its
  `workosId` starts with `showcase_`. A real person's row cannot pass that test,
  so a wrong receipt deletes nobody.
- The flag is `TOMOJI_SHOWCASE_SEED`, separate from `TOMOJI_DEV_SEED`. Turning
  this one on must not also arm `seed:clearDemo`.

## What the seed will not do

**Create a login.** Auth resolves the caller by their WorkOS id, so a fabricated
one is inert in a browser. Both demo accounts must be real invitations, accepted
once. Pass their emails and the seed attaches its world to them:

```bash
just seed-showcase '{"creatorEmail":"...","companyAdminEmail":"...","operatorEmail":"..."}'
```

Leave an email out on a dev deployment and a stand-in nobody can sign in as is
created instead.

**Fabricate Stripe rows on a real account.** A fake `stripeCustomerId` gets
reused by that company's next Checkout, which then fails. The seed refuses with
`showcase_payment_method_required` (company) or `showcase_stripe_account_required`
(creator) until the real objects exist. Synthetic accounts get fabricated rows,
which is safe because nobody will ever run Checkout as them.

**Call X, or the AI reviewer.** Seeded posts carry a non-numeric `xPostId`; a
metric batch with no valid id never calls X at all. Some briefs do use AI
review, because the company's review screen is built around it — but the flag is
held off while the draft is submitted and the attempt is written by hand
afterwards, so a production run never spends a review credit however
`AI_REVIEW_ENABLED` is set.

## Staying out of the crons' way

Six crons would otherwise eat the demo. The builders enforce these, and
`convex/tests/seedShowcase.test.ts` asserts each one:

| Cron                               | Rule the seed follows                                             |
| ---------------------------------- | ----------------------------------------------------------------- |
| Opportunity expiry, every 30 min   | Deadlines a month out, on exact `:00`/`:30` UTC                   |
| Offer expiry, every 30 min         | `offerExpiresAt` a month out, on the same boundary                |
| Payout auto-approval, every minute | Pending payouts get an `approvalDueAt` a month out                |
| Payout charging, every minute      | No payout is left `approved` + `notStarted`                       |
| Earnings settlement, every minute  | Every `earningsSchedules` row is `complete` with no `nextCheckAt` |
| X metric sync, daily               | Non-numeric `xPostId`, so no batch ever reaches X                 |

Paused and closed campaigns and briefs are written in that status, never left to
expire into it.

## States the seed covers

Every lifecycle status of campaigns, opportunities and assignments; applications
pending, offered, accepted, declined and rejected; submissions pending, approved
and changes-requested, reviewed by both a company user and the AI path — with a
real `aiReviewAttempts` row behind each automated verdict, including ones the
reviewer could not decide and left for a person; posts
verified with matching caption and video checks; payouts across `notStarted`,
`queued`, `processing` and `transferred`; disputes open, in review, and resolved
with each of the three outcomes, opened by both sides.

The automated verdicts are written last, so they are the newest drafts on every
list that shows them and a visitor meets one without scrolling.

Failure states are left out on purpose — declined cards, failed transcription,
reconnect-required X accounts, payouts needing attention. A showcase should not
be a tour of errors.

## Media

```bash
just seed-showcase-assets        # into assets/showcase/, gitignored
just seed-showcase-media         # uploads and attaches
```

The fetcher takes logos and banners from each real company's own site. Invented
companies get a drawn lettermark and are never fetched for: an invented name can
share a domain with a real business, whose imagery is not ours to take. Any slot
it cannot fill gets a lettermark too, so no screen shows a gap.

Videos come from Pixabay, which needs a free key (sign in, then the key is shown
on <https://pixabay.com/api/docs/>):

```bash
PIXABAY_API_KEY=... just seed-showcase-assets
```

**Look at every image before uploading it.** Quality varies by site. Anything you
drop into `assets/showcase/` yourself is left alone, so replacing a bad logo is a
matter of putting a better file there with the same name.

The uploader writes straight to each file's permanent key and inserts the
`mediaUploads` row complete. The browser path grants a staging key and promotes
it after inspection; there is no browser here and no session to grant one to.

## Production rollout

1. **Snapshot first:** `npx convex export --prod`. The repo has no data
   rollback — [`DEPLOYMENT.md`](../DEPLOYMENT.md) rolls back code only. This
   export is the only undo.
2. Create the demo creator and company admin through open signup, in a browser:
   the creator signs up as a creator, the admin signs up and names the company.
   The WorkOS webhook syncs both. (The operator invite flow works too, but
   signup is fewer steps and does not need an operator account.)
3. Save a card as the company (Checkout, test card `4242 4242 4242 4242`) and
   complete test-mode Connect onboarding as the creator. The seed refuses until
   both exist.
4. `bunx convex env set TOMOJI_SHOWCASE_SEED true --prod`, run the seed with the
   emails, then **unset the flag** so nothing can be re-run or cleared by
   accident.
5. Click through both accounts and the operator view against production.

Production is already on Stripe test keys (`STRIPE_SECRET_KEY` is `sk_test_`),
so a charge run on the day costs nothing. One payout is left deliberately
approvable for exactly that demo.
