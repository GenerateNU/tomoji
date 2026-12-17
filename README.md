# Tomoji

Tomoji is a user-generated content marketplace for DevTool and DevRel teams. Companies post
paid opportunities, technical creators claim or apply for them and make content, companies
review it, and creators are paid automatically based on how their posts perform on X.

This page is the handoff summary. Deeper technical guides live in [`docs/`](docs/) and
[`CONTRIBUTING.md`](CONTRIBUTING.md).

---

## Features implemented

The app has three kinds of accounts. Each one sees its own menu.

**Creators**

- Sign up, onboard (basic info, skills, niches, languages, portfolio) and link an X account
- Browse opportunities ranked by how well they match the creator's profile, filter and save them
- Claim a spot on an open opportunity, or apply to a gated one and accept or decline the offer
  before it expires
- Work through assignments: upload a draft video and caption, respond to change requests,
  then submit the live post link
- See their posts with daily view and engagement history
- Connect a Stripe account, track earnings and payouts, and open disputes

**Companies**

- Onboard a company profile and invite teammates
- Create campaigns, and opportunities inside them, with pay terms (fixed fee plus pay per
  1,000 views, with a cap), deadlines, slots, a product access link and review criteria
- Review applicants, send offers, and approve or request changes on submitted drafts
- Campaign and company analytics: spend, views, engagement, and per-post detail
- Save a card once; approved payouts are charged automatically
- Approve payouts early, or dispute them

**Operators (Tomoji staff)**

- Manage users and companies, and resolve disputes

**Behind the scenes (runs automatically)**

- Expired opportunities and offers close every 30 minutes
- Post metrics sync from X once a day
- Earnings are calculated every 7 days for 30 days after a post goes live; payouts are
  auto-approved after 72 hours unless disputed, then charged through Stripe
- Optional AI review of submitted videos (transcribes the video and checks it against the
  company's criteria). **Off by default** — see `AI_REVIEW_ENABLED` below.

## Differences from the Charter

What the Charter describes that works differently, or isn't built yet:

| Charter                                                  | What was built                                                                                           |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Creators publish on their own channels (X, LinkedIn, …)  | **X only.** Posts are verified and measured on X. LinkedIn and other sites appear only as profile links. |
| Pay can be product credits, cash, or both                | **Cash only** (fixed fee, pay per 1,000 views, or both, with a cap). Product credits are not supported.  |
| Review can happen before or after publication            | **Before publication only.** Creators post after the company approves the draft.                         |
| Disclosure requirements, usage rights, prohibited claims | **Not built as dedicated fields or checks.** Companies can write them into the content requirements.     |
| AI to support matching and content workflows             | **Matching is rule-based** (skills, niches, reach). AI review is built but switched off.                 |

Other notes:

- **Google sign-in** is hidden in production until Google approves the consent screen
  (needs a custom domain and a privacy policy page).
- **Tomoji fee** is set to $0; creators pay Stripe's normal processing fees.

## Things you should know

- **Money is in US dollars, stored as whole cents.** Payment rules are written down in
  [`docs/EARNINGS.md`](docs/EARNINGS.md).
- **Account data comes from WorkOS webhooks, not from sign-in.** If someone can sign in but
  "has no account", the webhook isn't reaching the backend.
- **Anyone added to the staff organization in WorkOS becomes an operator** with full admin
  access. Only invite Tomoji staff there.
- **X metrics cost money per request.** The daily sync only runs where
  `X_METRICS_SYNC_ENABLED=true`; keep it off everywhere except production.
- **Stripe runs in test mode in development.** The setup script refuses live keys locally.
- **Merging to `main` does not ship anything.** Production ships when a GitHub Release is
  published. Every pull request gets its own preview site and database. See
  [`DEPLOYMENT.md`](DEPLOYMENT.md).
- **Sign-in does not work on preview sites** yet (a WorkOS redirect limitation).

## Third-party services and keys

The full template with comments is [`.env.template`](.env.template). Copy it to
`.env.local` and fill it in. Never commit real keys.

| Service                                | What it does                          | Keys / settings                                                                                                                                             | Required?                 |
| -------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| [Convex](https://convex.dev)           | Database and backend                  | `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL` (filled in for you)                                                            | Yes                       |
| [WorkOS](https://workos.com)           | Sign-in and teams                     | `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `WORKOS_WEBHOOK_SECRET`, `WORKOS_OPERATOR_ORG_ID`, `WORKOS_COOKIE_PASSWORD`, `NEXT_PUBLIC_WORKOS_REDIRECT_URI`        | Yes                       |
| [AWS S3](https://aws.amazon.com/s3/)   | Stores uploaded videos and images     | `S3_MEDIA_BUCKET`, `S3_MEDIA_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`                                                                          | Yes                       |
| [Stripe](https://stripe.com) (Connect) | Charges companies, pays creators      | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PLATFORM_WEBHOOK_SECRET`, `SITE_URL`                                                                  | For payments              |
| [X Developer](https://developer.x.com) | Links creator accounts, reads metrics | `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_REDIRECT_URI`, `X_BEARER_TOKEN`, `X_TOKEN_ENCRYPTION_KEYS`, `X_TOKEN_ENCRYPTION_KEY_VERSION`, `X_METRICS_SYNC_ENABLED` | For X linking and metrics |
| [AssemblyAI](https://assemblyai.com)   | Transcribes submitted videos          | `ASSEMBLYAI_API_KEY`                                                                                                                                        | Only with AI review       |
| TypeSafe                               | AI review of submissions              | `TYPESAFE_API_KEY`, `AI_REVIEW_ENABLED`                                                                                                                     | Only with AI review       |
| [Vercel](https://vercel.com)           | Hosts the website                     | `CONVEX_DEPLOY_KEY`, plus the WorkOS values above (set in Vercel's dashboard)                                                                               | For hosting               |

Backend keys are copied from `.env.local` to Convex with `just convex-env`. Hosting keys and
GitHub release secrets are listed in [`DEPLOYMENT.md`](DEPLOYMENT.md#setup).

## Database

Tomoji uses **Convex**, a hosted database and backend in one (not Supabase or MongoDB). The
database structure lives in code ([`convex/schema.ts`](convex/schema.ts)), so there is no
separate database to install or configure.

**To spin up your own copy:**

1. Create a free account at [convex.dev](https://convex.dev).
2. Run `just bd` (see setup below). This creates your own deployment and builds every table
   from the code automatically.
3. Fill it with realistic demo data:

   ```bash
   bunx convex env set TOMOJI_SHOWCASE_SEED true
   just seed-showcase   # 25 companies, 21 creators, briefs, posts, payouts
   bunx convex env remove TOMOJI_SHOWCASE_SEED   # switch the seed off again
   ```

   Details: [`docs/SHOWCASE_SEED.md`](docs/SHOWCASE_SEED.md).

**To copy real data from an existing deployment** (for example, production into a new one),
use Convex's built-in export and import:

```bash
bunx convex export --prod --path backup.zip        # from the source project
bunx convex import backup.zip                      # into your own dev deployment
```

Uploaded media lives in S3, not Convex, so a data copy still points at the original bucket.
Browse data and logs anytime with `just dashboard`.

## Setup

You need [Bun](https://bun.sh), [Node 22+](https://nodejs.org) and
[Just](https://github.com/casey/just#installation). On Windows, use Git Bash.

```bash
git clone https://github.com/GenerateNU/tomoji.git
cd tomoji
just setup          # installs packages and creates .env.local
```

1. Fill in the WorkOS, S3 and (optional) Stripe and X values in `.env.local`.
2. Generate your own cookie password and paste it as `WORKOS_COOKIE_PASSWORD`:
   `bun -e 'console.log(crypto.randomUUID()+crypto.randomUUID())'`
3. Run `just bd` once to create your Convex deployment (it will stop on a missing setting;
   that's expected).
4. Run `just webhook-url` and add that URL as a webhook in WorkOS. Paste the secret it gives
   you as `WORKOS_WEBHOOK_SECRET`.
5. Run `just convex-env` to copy your settings to Convex.
6. Start the app in two terminals:

   ```bash
   just bd    # backend, leave running
   just fd    # website at http://localhost:3000
   ```

Step-by-step help and fixes for common errors: [`CONTRIBUTING.md`](CONTRIBUTING.md).

**Everyday commands**

| Command      | What it does                        |
| ------------ | ----------------------------------- |
| `just fd`    | Run the website locally             |
| `just bd`    | Run the backend and stream its logs |
| `just ci`    | Run all checks and tests            |
| `just build` | Build for production                |
| `just`       | List every command                  |

To release to production: `gh release create vX.Y.Z --generate-notes`, then approve the run
in GitHub Actions.

## More documentation

| Topic                | Where                                            |
| -------------------- | ------------------------------------------------ |
| Hosting and releases | [`DEPLOYMENT.md`](DEPLOYMENT.md)                 |
| Backend conventions  | [`docs/BACKEND.md`](docs/BACKEND.md)             |
| Frontend conventions | [`docs/FRONTEND.md`](docs/FRONTEND.md)           |
| Payment rules        | [`docs/EARNINGS.md`](docs/EARNINGS.md)           |
| Stripe setup         | [`docs/STRIPE.md`](docs/STRIPE.md)               |
| X account linking    | [`docs/X_ACCOUNTS.md`](docs/X_ACCOUNTS.md)       |
| Media uploads (S3)   | [`docs/S3.md`](docs/S3.md)                       |
| AI review            | [`docs/AI_REVIEW.md`](docs/AI_REVIEW.md)         |
| Database changes     | [`docs/MIGRATIONS.md`](docs/MIGRATIONS.md)       |
| Demo data            | [`docs/SHOWCASE_SEED.md`](docs/SHOWCASE_SEED.md) |

## Contact

The **Product Lead** is the first point of contact. The team's Slack channel is the main way
to reach us (replies within 48 hours).

| Role                   | Name           | Email                         |
| ---------------------- | -------------- | ----------------------------- |
| Primary client contact | Elijah Muraoka | elijah@soshi.io               |
| Product Lead           | Abby Stevenson | stevenson.ab@northeastern.edu |
| Technical Lead         | Afnan Tuffaha  | tuffaha.af@northeastern.edu   |
| Technical Lead         | Karim Camara   | camara.k@northeastern.edu     |
| Design Lead            | Cole Abrams    | abrams.ni@northeastern.edu    |
| Software Director      | Harsh Singh    | singh.harsh1@northeastern.edu |
| Executive Director     | Susan Kim      | kim.susa@northeastern.edu     |
