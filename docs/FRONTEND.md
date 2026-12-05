# Frontend

This document outlines how we organize and develop the Next.js frontend for Tomoji. For setup instructions and commands, see `CONTRIBUTING.md`. Backend conventions are covered in [Backend](BACKEND.md).

## Folders

```text
src/
  app/                       Next.js routes and layouts
    layout.tsx               fonts and providers
    signup/, login/, etc     sign-in pages, no sidebar
    (protected)/
      layout.tsx             sidebar shell (features/navigation)
      page.tsx               home (/) — where sign-in lands
      error.tsx              error boundary for signed-in pages
      <route>/               pages requiring sign-in
    auth/                    auth server actions, WorkOS callback, Google sign-in routes
  features/<domain>/         domain-specific functionality
    components/
    hooks/
    lib/
  components/                shared, reusable components
    ui/                      shadcn-generated components
  hooks/                     hooks shared across features
  lib/                       plain functions - no React, usable anywhere
e2e/                         Playwright browser tests
  fixtures/                  per-spec entry points and stubbed backend responses
```

### The signed-in shell

`(protected)/layout.tsx` renders `AppShell` (`features/navigation/components/app-shell.tsx`), which
wraps every signed-in page in the sidebar and supplies the page's `<main>`. Pages don't add their own.
Nav items come from `components/app-sidebar.tsx` by account type (creator, company, operator); an item
with an `href` is a link and an item without one is shown disabled as "coming soon", so give a nav item
its `href` when its page ships. Below `md` the sidebar becomes a top bar with a navigation drawer; the
sidebar sits in its own error boundary so a failed account read doesn't take the page down with it.
Notifications open in the bell popover on the desktop home page or mobile top bar.
The standalone `/notifications` page and its account-menu entry have been removed.

### Where should new files go?

When adding a new file, use these guidelines to decide where it belongs:

| Question                                                                                   | Location                           |
| ------------------------------------------------------------------------------------------ | ---------------------------------- |
| Is it a Next.js-specific file like `page.tsx`, `layout.tsx`, or `route.ts`?                | `app/`                             |
| Is it related to a specific Tomoji feature, such as opportunities, campaigns, or creators? | `features/<domain>/`               |
| Is it shared or general-purpose code?                                                      | `components/`, `hooks/`, or `lib/` |
| Is it a browser test?                                                                      | `e2e/`                             |

### Tests

Frontend behaviour is covered by Playwright browser tests in `e2e/`, run with
`just test-e2e`. They exercise rendered pages in a real browser. `e2e/` stays
at the top level because Playwright is configured against it directly, and CI
does not run it.

## Routes

Our routes should describe the resource being accessed rather than the role of the person accessing it, so keep URLs independent of user roles. For example, `/opportunities` serves as the discovery feed for creators and the company's opportunity list for company users. The page determines which component to render based on the current user.

### Creator profile and settings

The creator account menu opens Profile in a dialog over the current page; `/profile`
also provides a direct page entry. Profile owns the creator's editable personal
details, content preferences, and portfolio links. Save uses `creators.update` for
supported fields; Cancel discards the draft. The joined date, follower/post/like
statistics, and content type currently use hardcoded frontend demo data
to match the design. Content-type edits stay in the open profile session and
reset when it is reopened or refreshed; they are never sent to Convex. A save
that only changes preview data does not call a backend mutation. Country, language,
niche, and skill options reuse the shared predefined catalogs bundled with the app.
The profile editor keeps space below its fixed header while fields scroll. Date of
birth uses separate month, day, and year inputs with fixed slash separators and
text-sized widths, including placeholders. A calendar control on the left offers
native date selection and stays in sync with manual entry. Two
digits advance to the next segment; clicking or tabbing away preserves incomplete
segments without adding leading zeroes. Save rejects incomplete formats, impossible
dates, future dates, and underage dates.

`/settings` separates Payment and General. General displays the account email and
uses the existing WorkOS server actions to request a password-reset email or sign
out. The reset confirmation appears only after the request succeeds. Payment starts
or resumes Stripe onboarding and displays the creator's connection status. See
[Stripe payouts](STRIPE.md) for configuration and return-flow details.
In the Profile editor, Change photo validates
and previews an image locally; Save uploads it through the existing S3 media flow.
Cancel before Save discards the selected image without uploading. Photo completion
and profile-field updates are separate operations: if only the photo saves, the error
explains that result, and retry does not upload it again. Link X opens authorization
in a separate tab to preserve the current draft and reads verified connection state
from `xAccounts.me`. X linking is independent of the Profile Save/Cancel controls.

Browser tests use isolated Convex and authentication fixtures. Their screenshots
verify layout and interaction states, not live Stripe, WorkOS email, X authorization,
or S3 behavior.

### Campaign lifecycle

Campaign creation and editing collect title, description, and budget; no scheduled
start/end fields appear in forms, review steps, or tables. Card subtitles use
recorded creation/closure timestamps. Opportunity deadlines are independent of
campaign dates.

The campaign card's **End campaign** confirmation reads `campaigns.closeEligibility`.
It disables confirmation while eligibility is loading, when verification history is
unknown, or until 32 elapsed days after the latest first verification. The dialog
shows the earliest date/time with the local timezone, updates while open, and handles
a newer verification racing with confirmation using the server's returned deadline.
The backend enforces the same rule independently of the UI.

### Campaign analytics

`/campaigns/[campaignId]/analytics` opens the campaign's Spend, Performance, and
Posts tabs. This frontend follows the [designer sandbox](https://tomoji-sandbox.abrams-ni.workers.dev/ohani/company/campaigns/opus-5-5/analytics),
which supersedes the earlier Figma analytics frames. The shared campaign workspace
reads `campaigns.get` and checks the company account before rendering opportunities
or analytics. Campaign detail routes use a compact global navigation rail without
changing the saved sidebar preference. The global company Analytics item remains
disabled; this page covers one campaign.

The campaign content surface carries the page shadow beside the secondary navigation.
Analytics uses the sandbox's bundled Host Grotesk font (including portaled dialogs),
with its SIL Open Font License in `public/fonts/host-grotesk/`. Other routes retain
the app's Google Fonts build.

Analytics now reads `campaignAnalytics.overview`, `spendHistory`,
`performanceHistory`, `listPosts`, and `getPost`. Summary cards and opportunity
breakdowns come from the campaign overview, independently of the current posts
page. The UI retains the sandbox's three cards, performance chart, post
columns, and detail dialog; no sample selector or simulated refresh runs in the
application. Sample data is kept only for isolated tests.

Spent is the gross amount of successful transfers, including payments for replaced
posts. Each opportunity's **Budget used** bar divides its successful payments by
the shared campaign budget. Performance uses current verified active posts, retaining
their last stored counters after regular collection ends. Missing counters and
unavailable payment-component splits display as unavailable, not zero. Partial
results are labeled rather than silently treated as complete campaign totals.

Amounts are currency minor units. Spend range selection covers the past 4, 6, or
12 UTC weeks; summary cards cover the campaign's full retained payment history.
Performance shows cumulative totals by day, carrying each known counter forward
until another observation replaces it. Finished collection windows remain flat.
The chart heading shows the current recorded total, not a sum of its daily points.
A post chart shows cumulative readings at their actual observation times. Unknown
history stays unavailable; regressing view readings leave a gap until the prior
observed level is recovered, without changing the saved provider or earnings evidence.
Metric freshness is based on persisted observations, not when a user opens the page.
The label ages automatically: **Updated just now** for the first 10 minutes,
then completed 10-minute steps until an hour, whole hours until 24 hours,
days until 7 days, weeks until 30 days, months until 365 days, and years after that.
Months use 30 days and years use 365 days, matching the app's relative-time convention.
The timestamp is plain text with no refresh button or reload icon. Viewing Analytics
does not call X. Convex subscriptions update the saved totals, timestamp, and charts
after scheduled collection. Once the campaign closes, the
label becomes a fixed UTC date, for example **Updated last at January 12th 2026**.
This is the last recorded Analytics observation, not the campaign's closing date.
The overview supplies the persisted `trackingStopped` and `trackingEndsAt` values;
the subscription switches the display when the campaign closes. Missing
observations retain their unavailable/empty state instead of inventing a date.
Scheduled Analytics collection stops when the campaign closes; pausing a
campaign does not stop collection. Projections remain absent from the current
sandbox design.

Post details show **Tracking until campaign ends** for an ongoing campaign, or
**Tracking ended** after collection stops. This does not change the separate 30-day earnings calculation window.

Posts have server-backed search, creator filtering, sorting, and pagination. Opening
a row fetches its current detail separately. Saved submission media uses the existing
private media reader. View post on X and copy actions use the real post URL/ID.
Assignment details use the company-authorized assignment/brief reads; company admins
can open the existing evidence/dispute flow with the assignment and post already
selected. Other members can read details but cannot open a dispute. Every operation
still enforces its own server permissions.

Empty, loading, error/retry, missing-history, partial, and no-match states have
separate UI treatments. Desktop/mobile browser tests use isolated live-shaped
Convex fixtures, including permissions and pagination. These screenshots verify UI
behavior, not live X or Stripe delivery. Backend tests cover actual aggregation,
ownership, historical-payment retention, and metric ingestion.

### The operator dashboard

Tomoji staff get their own nav (`operatorNavItems`) over four routes: `/` (platform
counts, the open dispute queue, and two trend widgets), `/users`,
`/companies`, and `/disputes`. `/` and `/disputes` are shared routes that pick their
component from `users.me`; `/users` and `/companies` are operator-only and say so
through `RequireAccount`.

Everything operator-specific lives in `features/operator/`. Rows open a modal rather
than a detail route, `useTablePage` slices fixed-size pages out of a Convex paginated
query, and `directory-chrome.tsx` holds the header, search box, skeleton rows, and
pager the three directories share.

Two home widgets — signups over time and companies by activity — read their figures
from `lib/analytics-data.ts` rather than the database, because neither has a backing
query yet: signup history needs a time-bucketed read, and ranking companies needs a
per-company rollup. Swap each constant for its query once those exist.

## Component Design

We want components to be reusable, consistent, and easy to maintain. These conventions should help us avoid unnecessary duplication while keeping the frontend flexible as designs evolve.

| Principle                                 | Guidelines                                                                                                                                                                                                                                         |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prefer variants over duplicate components | If two components have the same functionality and mainly differ in styling, use a `variant` prop instead of maintaining separate implementations.                                                                                                  |
| Pass IDs instead of entire objects        | Rather than passing data through several component layers, child components can call `useQuery` directly. Convex shares subscriptions for identical queries, so multiple components requesting the same data don't create duplicate subscriptions. |
| Prefer SVGs for icons                     | Prefer SVG images for scalability and better performance. They offer crisp quality on all screen sizes and are more flexible for styling (e.g., changing colors).                                                                                  |
| Build responsive layouts                  | Use flexbox, grid, and relative widths rather than relying on fixed pixel dimensions. This will allow us to make components responsive across different screen sizes.                                                                              |
| Let parent components manage spacing      | Reusable components generally shouldn't define their own outer margins. Their parent components have a better understanding of the surrounding layout and can handle spacing accordingly.                                                          |

## Reading Data

We use Convex directly within our components to retrieve data.

For example:

```tsx
import { api } from "@convex/_generated/api";

const opportunity = useQuery(api.opportunities.get, { opportunityId });
```

When we call `useQuery`, Convex establishes a real-time subscription over a WebSocket. Any changes to the underlying data automatically update subscribed components. This means we don't need to manually refetch data, invalidate caches, or implement polling to keep the UI up to date.

### Working with queries

| Question                                                                   | Guidance                                                                                                                                                                                      |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does calling the same query multiple times create duplicate subscriptions? | No. Convex identifies queries using their function path and arguments, so components requesting the same data share a subscription.                                                           |
| Should every query have a custom hook?                                     | Not necessarily. If a hook only forwards arguments to `useQuery`, it doesn't provide much additional value.                                                                                   |
| When should we create custom hooks?                                        | Custom hooks are useful when they encapsulate actual logic, such as pagination defaults, mutation error handling, or converting filter state into query arguments.                            |
| How do we handle pagination?                                               | Use `usePaginatedQuery`. Our backend list queries use cursor-based pagination, and cursors are tied to the filters that generated them. Whenever filters change, we need to reset pagination. |

Queries that page through convex-helpers streams (`stream(...).paginate()`, such as
`opportunities.discover`) need `usePaginatedQuery` from `convex-helpers/react`. It
reruns each loaded page pinned to its end cursor. The `convex/react` hook doesn't, so
when rows move between pages, as a rescore after a profile edit does, pages overlap
or skip rows.

For example, we could create a custom hook to standardize pagination behavior across opportunity feeds:

```ts
// features/opportunities/hooks/use-opportunity-feed.ts
import { usePaginatedQuery } from "convex-helpers/react";

export function useOpportunityFeed() {
  return usePaginatedQuery(api.opportunities.discover, {}, { initialNumItems: 20 });
}
```

## Writing Data

We use `useMutation` for operations that modify application data.

The exceptions are signing in and signing out, which use server actions defined in `app/auth/actions.ts`. The forms call them through `useAuthForm` (`features/auth/hooks/`), which checks the same field rules (`features/auth/lib/rules.ts`) in the browser before submitting. After a sign-in succeeds, the hook reloads AuthKit's client state before navigating, so Convex sees the new session, then navigates to `next` — the page the user was sent to log in from, validated by `safeNext` and carried through the verify-email step and Google sign-in — or home (`/`, signed-in only). Password-reset links always land home.

### Error handling

Convex mutations can reject with a `ConvexError` containing a `code` and `reason`.

We shouldn't expose these raw errors directly to users. Instead, `lib/errors.ts` converts error codes into user-friendly messages, while the detailed reason remains available for logging and testing.

```ts
try {
  await updateProfile({ username });
} catch (error) {
  setError(errorMessage(error));
}
```

The default messages are deliberately vague, because most codes cover many situations. `conflict` is thrown for "already applied", "already assigned", "already belongs to a company", and more. When you know which one you're expecting, pass your own copy:

```ts
setError(errorMessage(error, { conflict: "That username is taken." }));
```

Use `errorCode(error)` when a failure needs more than a message — putting the error on a specific field, or sending the user somewhere else.

Sign-in errors come from WorkOS, not Convex, so `features/auth/lib/auth-errors.ts` plays the same role for them: it maps each WorkOS error to a field message, a form message, or the email-verification step.

## User Experience

We should account for all the states a user might encounter when interacting with the application.

The main goal is to make sure users understand what's happening, whether their action succeeded, and what they should do next.

| Situation                    | Expected behavior                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------- |
| Data is loading              | Show a skeleton that resembles the content being loaded to minimize layout shifts.                  |
| Data fails to load           | Display a useful error message and provide a way to retry.                                          |
| No data is available         | Explain the empty state and suggest an appropriate next step, such as "Create your first campaign." |
| A form is submitting         | Disable the submit button and display a loading indicator to prevent duplicate submissions.         |
| An action succeeds           | Confirm the result through a toast, inline message, or visible UI update.                           |
| Input is invalid             | Validate input as users interact with the form and prevent invalid submissions.                     |
| An action takes a while      | Show progress or indicate which step is currently running.                                          |
| A user is typing into search | Debounce input to avoid triggering unnecessary queries.                                             |
| An action is destructive     | Ask for confirmation and clearly explain what will happen.                                          |

### Where should these states be handled?

Next.js provides built-in files for some loading and error states, but they don't necessarily cover everything in our application.

| State        | Where to handle it                                                                          |
| ------------ | ------------------------------------------------------------------------------------------- |
| Loading      | Within the component, since `useQuery` initially returns `undefined` while data is loading. |
| Empty        | Within the component, once a query returns no results.                                      |
| Denied       | Within the component, based on a `forbidden` or `not_found` error.                          |
| Error        | Use `error.tsx` for rendering errors and handle failed mutations with `try`/`catch`.        |
| Missing page | Use `not-found.tsx` with `notFound()`.                                                      |

One important distinction is that `loading.tsx` handles route-level loading, but doesn't automatically account for client-side Convex queries. Since a page may render before its query resolves, we still need to implement the appropriate loading states within components.

Similarly, `forbidden.tsx` and `unauthorized.tsx` respond to server-side authorization handling. Because our permission errors come from client-side Convex requests, we need to handle those errors ourselves.

### Permission checks

We should avoid showing users actions they don't have permission to perform, but hiding a button is not a replacement for backend authorization.

**The backend is responsible for enforcing permissions.** Frontend checks are there to improve the user experience and prevent users from attempting actions that would ultimately fail.

## Naming and Types

To keep the codebase consistent, we follow a few naming conventions:

| Element         | Convention                                                            | Example                                                     |
| --------------- | --------------------------------------------------------------------- | ----------------------------------------------------------- |
| Files           | kebab-case, including component files                                 | `opportunity-card.tsx`                                      |
| Components      | PascalCase                                                            | `OpportunityCard`                                           |
| Hooks           | Prefix with `use`                                                     | `useOpportunityFeed`                                        |
| Route folders   | lowercase                                                             | `app/(protected)/opportunities/`                            |
| Component names | Describe what the component represents, not where it's currently used | `creator-feed.tsx` instead of `opportunities-page-list.tsx` |

### Types

Frontend types should come directly from our backend definitions whenever possible.

For Convex documents and IDs, use the generated types from `@convex/_generated/dataModel`:

```ts
Doc<"opportunities">;
Id<"opportunities">;
```

For more specific data structures, we can infer types from existing validators:

```ts
Infer<typeof creatorOpportunity>;
```

We should avoid manually recreating backend types on the frontend because those definitions can easily become outdated as the schema changes. Using generated and inferred types helps keep the frontend aligned with the backend without requiring us to maintain duplicate definitions.
