# Set up WorkOS for Tomoji

Use this guide to configure sign-in, password resets, company invitations and staff
access for a new [client installation](CLIENT_SETUP.md). You need access to the
[WorkOS Dashboard](https://dashboard.workos.com/), the website URL and the
matching Convex deployment. You can configure the URLs before the site is live.

Start in **Staging** for local development. Repeat the setup in **Production** for
the live site. [WorkOS environments](https://workos.com/docs/authkit/environments)
have separate credentials, users, organizations and webhooks. Production requires
billing information and an HTTPS site.

## 1. Configure the application

1. Create or select the WorkOS workspace and project. Confirm the environment
   before copying any values. Under **Applications**, open the application for Tomoji
   and save its client ID (`client_…`) as `WORKOS_CLIENT_ID`.
2. Get the [server API key](https://workos.com/docs/reference/api-authentication)
   for that same application and environment. Staging includes a key. In
   Production, generate one and save it immediately in the secret manager
   as `WORKOS_API_KEY`. WorkOS only shows the production key once. Tomoji uses it
   to manage users, organizations, memberships and invitations.
3. Enable [email and password](https://workos.com/docs/authkit/email-password) and
   allow public signup so creators and companies can register. Keep WorkOS email
   delivery enabled for verification codes, invitations and password resets.
   Tomoji provides its own login and signup forms and uses hosted AuthKit to
   accept invitations.
4. Keep the default WorkOS API domain. The [Convex authentication configuration](../convex/auth.config.ts)
   validates tokens issued by `api.workos.com`.

## 2. Register the website URLs

Under **Applications → your application → [Redirects](https://workos.com/docs/authkit/nextjs)**,
register the values for **one column**. Replace `https://app.example.com` with the
actual production origin. Make the callback the default redirect URI.

| WorkOS setting      | Staging with local website             | Production example                       |
| ------------------- | -------------------------------------- | ---------------------------------------- |
| Redirect URI        | `http://localhost:3000/auth/callback`  | `https://app.example.com/auth/callback`  |
| Initiate login URI  | `http://localhost:3000/login`          | `https://app.example.com/login`          |
| Sign-out URI        | `http://localhost:3000`                | `https://app.example.com`                |
| User invitation URL | `http://localhost:3000/auth/invite`    | `https://app.example.com/auth/invite`    |
| Password reset URL  | `http://localhost:3000/reset-password` | `https://app.example.com/reset-password` |

Enter the [email link URLs](https://workos.com/docs/authkit/custom-emails) without
query parameters. WorkOS adds the token. The invite route passes it to hosted
AuthKit so the recipient can set a password. The reset link opens the new-password
form. Users request that link at `/forgot-password` and enter email verification
codes at `/verify-email`. The `/login` page displays Tomoji's own form.
Keep the dedicated email routes above so the token reaches the right handler.

## 3. Set up company roles and the staff organization

1. Check the [environment roles](https://workos.com/docs/rbac/quick-start). Create
   any missing roles with the exact slugs `member` and `admin`. Make `member` the
   default. Tomoji recognizes only these two slugs. It creates a customer
   organization and assigns its first admin during company signup.
2. In **Organizations**, create a separate, empty [organization](https://workos.com/docs/authkit/users-organizations)
   for trusted staff, for example **Tomoji Staff**. Save its organization ID
   (`org_…`) as `WORKOS_OPERATOR_ORG_ID`. Set this on Convex **before inviting staff**.

> [!WARNING]
> Every active member of this organization gets full operator access, even with
> the `member` role. Keep membership invitation-only. Never use a customer
> organization or enable automatic domain-based joining here. There is no
> `operator` role to create in WorkOS.

## 4. Connect WorkOS to Convex

Create a [webhook endpoint](https://workos.com/docs/events/data-syncing/webhooks)
in the same WorkOS environment. For development, run `just webhook-url` after
`just bd` has linked your deployment. It prints the complete URL. For production,
use the production deployment's HTTP actions URL followed by `/workos/webhook`.

```text
https://<deployment>.convex.site/workos/webhook
```

Subscribe to all ten events handled by [convex/auth.ts](../convex/auth.ts).

| What Tomoji syncs            | Events                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- |
| Accounts                     | `user.created`, `user.updated`, `user.deleted`                                                          |
| Company and staff membership | `organization_membership.created`, `organization_membership.updated`, `organization_membership.deleted` |
| Pending invitations          | `invitation.created`, `invitation.accepted`, `invitation.revoked`, `invitation.resent`                  |

Copy that endpoint's signing secret into `WORKOS_WEBHOOK_SECRET`. Each endpoint
has its own secret. Set it before creating users. Sign-in alone does not populate
Tomoji's account records.

## 5. Save the settings

For local development, put all seven values in the untracked `.env.local`. Once
[S3 is configured](S3.md#buckets-and-deployment-configuration), run `just convex-env`
against your development deployment, then start `just bd` and `just fd` in separate
terminals. For production, set each value directly in the destinations below
before [deploying](../DEPLOYMENT.md#setup).

| Variable                             | Next.js on Vercel | Convex | Value                                        |
| ------------------------------------ | ----------------- | ------ | -------------------------------------------- |
| `WORKOS_CLIENT_ID`                   | Yes               | Yes    | Application client ID                        |
| `WORKOS_API_KEY`                     | Yes               | Yes    | Server API key for the same environment      |
| `WORKOS_WEBHOOK_SECRET`              | No                | Yes    | Signing secret from step 4                   |
| `WORKOS_OPERATOR_ORG_ID`             | No                | Yes    | Staff organization ID from step 3            |
| `WORKOS_COOKIE_PASSWORD`             | Yes               | No     | Generate locally with `openssl rand -hex 32` |
| `NEXT_PUBLIC_WORKOS_REDIRECT_URI`    | Yes               | No     | Exact Redirect URI from step 2               |
| `NEXT_PUBLIC_GOOGLE_SIGN_IN_ENABLED` | Yes               | No     | Set to `false` until Google is ready         |

Generate a separate cookie password for each environment and developer. Keep
it stable across releases so existing sessions remain readable. Only the two
`NEXT_PUBLIC_` settings are public. Rebuild the website after changing either.

## 6. Invite the first operator and verify access

Wait until both the website and Convex functions are running. Use different
inboxes you control for staff, creator, company admin and invited teammate.

- [ ] Send an [organization invitation](https://workos.com/docs/authkit/invitations)
      from the WorkOS Dashboard to a new staff address for **Tomoji Staff**.
      Use the application's user invitations, separate from dashboard team access.
      Accept the emailed invitation in a signed-out browser. Confirm the account
      can open **Users** (`/users`) and **Companies** (`/companies`).
- [ ] Sign up as a creator at `/signup`, complete verification and sign out.
      Request a password reset and log in with the new password. Confirm the
      creator cannot access either staff page.
- [ ] Sign up as a company. As its admin, invite a teammate through Tomoji.
      Accept the invitation in a separate browser session. Confirm the teammate
      joins the intended company and has no operator access.
- [ ] Check successful deliveries in WorkOS and the corresponding `users`,
      `companies` and `companyUsers` records in Convex. Check Convex logs for
      handler errors even if WorkOS reports successful delivery.

## Optional Google sign-in

Use [WorkOS's Google OAuth instructions](https://workos.com/docs/integrations/google-oauth).
Staging can use WorkOS test credentials. For production, use a
Google Cloud project, configure the consent screen and intended audience, and
create a **Web application** OAuth client. Register the exact Google callback
displayed by WorkOS for that environment. Google sends the user to WorkOS,
which then returns them to Tomoji's `/auth/callback`.

Store the Google client ID and secret in WorkOS. Once the intended users can
authorize the app, set `NEXT_PUBLIC_GOOGLE_SIGN_IN_ENABLED=true`, redeploy and
test sign-in with an account from that audience. An empty or missing flag also
shows the button.

## If a check fails

| Symptom                                                                     | Check                                                                                                                                                                                              |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Redirect rejected or sign-out goes to the wrong site                        | Compare the website origin, callback path and Vercel build settings with step 2 in the same WorkOS environment.                                                                                    |
| Invite opens login without a password prompt, or reset opens the wrong page | Check the two email URLs in step 2 and request a fresh link.                                                                                                                                       |
| Login succeeds but the account is missing                                   | Check the `.convex.site` URL, event subscriptions, signing secret and Convex logs. Verify with a fresh test signup after fixing delivery. Investigate missed events separately for existing users. |
| Staff cannot access operator pages                                          | Check the active membership, the exact staff organization ID on Convex and delivery of the membership event.                                                                                       |
| `unknown_company_role`                                                      | Check the membership's role slug against `admin` and `member`, including any organization-specific overrides.                                                                                      |
