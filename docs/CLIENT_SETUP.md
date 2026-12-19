# Set up Tomoji under your own accounts

Start with the **Tomoji source ZIP** you received. You can run the app locally
from the extracted folder without access to the original GitHub repository.
For deployment, you'll put the code in a private repository your company owns.

The account owner sets up billing, recovery and access. The engineer connects
the services and runs the checks. Start with development credentials and use
separate production credentials for the live site.

> [!IMPORTANT]
> New accounts start empty. Changing keys does not move existing WorkOS users,
> Convex records, S3 uploads, linked X accounts or Stripe customers and payouts.
> If you need to keep existing data or have outstanding payments, plan the
> transfer and reconciliation before changing credentials or retiring accounts.

## 1. Create accounts and assign owners

Use company-controlled email addresses, enable multi-factor authentication and
record recovery access in the company's password manager. Give the engineer
individual access to each project. Keep secrets out of Git, tickets and chat.

| Account                                                                                | What the client needs to create or control                                        | When needed                                                       |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [GitHub](https://github.com/)                                                          | Private repository in your organization with GitHub Actions and release approvers | Hosted deployments and releases                                   |
| [Convex](https://dashboard.convex.dev/)                                                | Team and project for the database and backend                                     | Core app                                                          |
| [WorkOS](https://dashboard.workos.com/)                                                | Workspace and AuthKit application for login, organizations and email              | Core app                                                          |
| [AWS](https://aws.amazon.com/)                                                         | Account with S3 buckets and restricted IAM credentials                            | Core app and uploads                                              |
| [Vercel](https://vercel.com/)                                                          | Team, linked project and access to DNS if using a custom domain                   | Hosted website                                                    |
| [Stripe](https://dashboard.stripe.com/)                                                | Platform account with Connect enabled and a sandbox                               | Company cards and creator payments                                |
| [X Developer](https://console.x.com/)                                                  | Developer app and budget for API reads                                            | Creator linking, post verification and performance-based earnings |
| [Google Cloud](https://console.cloud.google.com/)                                      | OAuth client for WorkOS                                                           | Optional Google sign-in in production                             |
| [AssemblyAI](https://www.assemblyai.com/) and [TypeSafe](https://console.typesafe.ai/) | Transcription and Jev model access                                                | Optional automated draft review                                   |

**To run paid campaigns end to end, set up both Stripe and X.** You can test
login, teams and uploads first. The optional [demo media tool](SEED.md#media)
can use a Pixabay key to download sample clips. The running app doesn't need one.

## 2. Extract the source ZIP and set up development

1. Extract the entire ZIP into a new folder. Open a terminal in the folder
   containing `package.json`, `bun.lock` and `justfile`. Keep hidden files and
   folders, including `.env.template`, `.gitignore` and `.github/workflows/`.
   If any are missing, check the extraction or request a complete ZIP.
2. Install [Bun](https://bun.sh/), [Node.js 22+](https://nodejs.org/) and
   [Just](https://github.com/casey/just#installation). Use Git Bash on Windows.
   Run `just setup` in that folder to install packages and create your private
   `.env.local` from [the template](../.env.template).
3. Run `just bd`, sign in to Convex and select your company's team and project.
   The CLI writes the development deployment details to `.env.local`. The first
   push may stop on a missing setting. Keep the deployment and continue to
   section 3 to configure WorkOS and S3.

Keep these three addresses separate for each environment.

| Address                 | Example                                              | Where it goes                                                                      |
| ----------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Website origin          | `http://localhost:3000` or `https://app.example.com` | WorkOS redirects and email links, S3 CORS, Stripe return URL and X callback        |
| Convex deployment URL   | `https://<deployment>.convex.cloud`                  | `NEXT_PUBLIC_CONVEX_URL`, supplied by the CLI locally and by the build when hosted |
| Convex HTTP actions URL | `https://<deployment>.convex.site`                   | Base URL for WorkOS and Stripe webhooks (`NEXT_PUBLIC_CONVEX_SITE_URL` locally)    |

## 3. Get sign-in and uploads working locally

1. Follow [WorkOS steps 1–4](WORKOS.md) in **Staging**. Use the localhost URLs
   and the full development webhook URL printed by `just webhook-url`. Save all
   seven settings from [step 5](WORKOS.md#5-save-the-settings) in `.env.local`.
2. Create the [private S3 development bucket and IAM credentials](S3.md#buckets-and-deployment-configuration).
   Allow browser uploads from `http://localhost:3000`. Fill in `S3_MEDIA_BUCKET`
   and `S3_MEDIA_REGION` and add `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`
   to `.env.local` for the development bucket only.
3. Confirm `CONVEX_DEPLOYMENT` in `.env.local` identifies your development
   deployment. Run `just convex-env` to copy backend settings to the selected
   deployment. Start `just bd` and `just fd` in separate terminals.
4. Open [the local site](http://localhost:3000). Complete the
   [first operator and access checks](WORKOS.md#6-invite-the-first-operator-and-verify-access).
   During creator onboarding, use **Skip for now** if X is still unconfigured.
   Save a profile picture and confirm it survives a page reload.
   If uploading fails, check the bucket region, credentials and allowed origin.

## 4. Connect the features you plan to use

Keep these provider secrets on **Convex**. For local tests, use `.env.local` and
rerun `just convex-env` for your development deployment. Set production values
directly on the production deployment. Google credentials go into WorkOS.

### Stripe payments

Enable [Stripe Connect](https://docs.stripe.com/connect) for the client's
platform. Use a sandbox and follow the [Stripe setup and event lists](STRIPE.md#setup-on-your-dev-deployment).
Tomoji uses Standard connected accounts for creators. Register **two**
[webhook destinations](https://docs.stripe.com/connect/webhooks) under the
matching Convex HTTP actions URL. Each has a different signing secret.

| Stripe scope       | Path                       | Convex secret                    |
| ------------------ | -------------------------- | -------------------------------- |
| Connected accounts | `/stripe/webhook`          | `STRIPE_WEBHOOK_SECRET`          |
| Your account       | `/stripe/webhook/platform` | `STRIPE_PLATFORM_WEBHOOK_SECRET` |

Set `STRIPE_SECRET_KEY` and use the **website origin** for `SITE_URL`. Test
creator onboarding and saving a company card in the sandbox. Confirm both
statuses update in Tomoji. The local helper rejects live keys.

Approved payouts can charge cards automatically. Before accepting real payments,
have the business owner complete Stripe activation and approve live processing.
Recreate both destinations in live mode for the production deployment and use
the live API key and both live signing secrets together.

### X accounts and post metrics

Create a [developer app](https://docs.x.com/fundamentals/developer-apps) with
OAuth 2.0 enabled as a confidential Web App. Register the website origin plus
`/api/x/callback`. Follow [X configuration](X_ACCOUNTS.md#configuration-and-rollout)
for `X_CLIENT_ID`, `X_CLIENT_SECRET` and `X_REDIRECT_URI`. Generate a separate
[key map](X_ACCOUNTS.md#setup-and-rotation) for each environment and set
`X_TOKEN_ENCRYPTION_KEYS` and `X_TOKEN_ENCRYPTION_KEY_VERSION`. Keep the map
in the client's secret manager so stored connections remain usable.

Test **Link X** from a creator's profile. Set the app-only `X_BEARER_TOKEN` for
post lookups. Budget for paid reads before verifying a post. Leave
`X_METRICS_SYNC_ENABLED=false` until the owner approves the
[daily production sync](X_ACCOUNTS.md#post-metrics-sync-configuration).
Turning off the schedule does not disable individual lookups.

### Optional Google sign-in and AI review

- For Google, follow [Google sign-in through WorkOS](WORKOS.md#optional-google-sign-in).
  Leave `NEXT_PUBLIC_GOOGLE_SIGN_IN_ENABLED=false` until configured.
- For AI review, obtain an [AssemblyAI API key](https://www.assemblyai.com/docs/pre-recorded-audio/getting-started/transcribe-an-audio-file)
  and confirm access to `jev-1.14.0` with [TypeSafe](https://console.typesafe.ai/). Set
  `ASSEMBLYAI_API_KEY` and `TYPESAFE_API_KEY`. Keep `AI_REVIEW_ENABLED=false`
  until the [rollout checks](AI_REVIEW.md#setup-and-rollout), processing costs
  and data retention have been approved. Then set `AI_REVIEW_ENABLED=true`
  in development and test with a permitted sample video before enabling it in production.
- `VIDEO_FINGERPRINT_ENABLED` independently sends submitted videos for
  transcription, including those under manual review. Leave it off unless
  approved. It needs only AssemblyAI. Configure this flag directly on Convex.
  The local helper expects both provider keys together.

## 5. Deploy and confirm ownership

### Publish the extracted code to your own repository

The included release workflow uses GitHub Actions. Create an **empty private
repository** in your company's GitHub organization. Leave the README, license
and `.gitignore` options unchecked. The ZIP includes these files.

Install Git and [authenticate with GitHub](https://docs.github.com/en/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github).
From the same folder where you ran `just setup`, start a new Git history and
review the files staged for the first commit.

```sh
git init -b main
git add .
git status --short
```

Check that `.github/workflows/ci.yml` and `.github/workflows/deploy-production.yml`
are staged. The only environment file to commit is `.env.template`. If you see
credentials or local settings, remove them from staging before continuing.
Replace the example URL below with your new repository's URL.

```sh
git commit -m "chore: import Tomoji source"
git remote add origin https://github.com/YOUR-ORG/tomoji.git
git push -u origin main
```

Confirm that `package.json` is at the repository root and the **CI** workflow
runs in GitHub Actions. Import this repository into Vercel and choose a stable
HTTPS website address. Identify the production deployment in your Convex project
before configuring redirects and webhooks.

### Launch checklist

- [ ] Repeat [WorkOS setup](WORKOS.md) in Production and create a separate
      private production bucket. Use the final website origin for redirects
      and CORS, and the production Convex HTTP actions URL for webhooks.
- [ ] Follow [deployment setup](../DEPLOYMENT.md#setup) for Convex, Vercel
      and GitHub. Store the production Convex deploy key only in GitHub's
      protected `production` environment. Use a preview key for Vercel Preview.
      Leave `TOMOJI_SEED` unset in production. [PR previews](../DEPLOYMENT.md#known-preview-limitations)
      do not cover the full sign-in flow.
- [ ] Run `just ci`. Have the client [publish a release](../DEPLOYMENT.md#ship-to-production)
      and a designated reviewer approve the deployment.
      Merging to `main` alone does not publish the app.
- [ ] On the live URL, invite the first production operator, repeat the access
      and upload checks, and inspect webhook deliveries and Convex logs.
      Confirm each enabled integration uses the intended account and environment.
      A successful deploy only checks that the site responds.
- [ ] Confirm the client can deploy, view logs, recover access and manage billing
      independently. Record owners and renewal dates. After verifying the handoff,
      remove temporary access and rotate any shared credentials with their owners.
