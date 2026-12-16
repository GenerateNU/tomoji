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
For company users the account menu's "Settings" (opens Account) and "Team" entries open the
settings modal (see [Company settings](#company-settings)) instead of linking; there is no
separate team page. Creators and operators keep the `/settings` link.
Notifications open in the bell popover on the desktop home page or mobile top bar.
The standalone `/notifications` page and its account-menu entry have been removed.

The company panel shows an earnings reminder while approvals are outstanding, using
the same `companyHome.earnings` summary as Home. It displays actual approval deadlines
and dispute holds rather than a fixed autopay date. Review payouts links to `/payouts`,
like Home's Review Earnings; only its server-authorized approval controls can change a
payout. Home's View Offers and offer rows link to `/applications?tab=offers`. Opening the reminder does not mark activity read. Activity follows the shared
notification-type routing, and each company row menu can mark an update read in place.
An empty company inbox shows “Nothing new”; creator notifications keep their existing
destinations and timestamp format. At viewport heights of 640px or less, the reminder,
filter and rows share the popup's scroll area so activity stays reachable in landscape.
Loaded results remain visible during refresh, and an earnings-query failure can be
retried without losing the activity list.

Each campaign page (opportunities, creators, analytics) wraps its content in `CampaignWorkspace` (`features/campaigns/components/campaign-workspace.tsx`) with its `section`; the workspace renders the campaign nav, the title row's "…" actions menu (`CampaignActions`), and the not-found and retry states. Nav items without a `path` show as "Coming soon".

The Creators page lists one row per creator, with their first opportunity and "+N more". A search box and an opportunity filter share one row; the filter changes posts and earnings to that opportunity's. Each row's "…" menu has "View profile", which opens `CreatorProfileModal` (profile from `creators.get`, with campaign-wide posts and average likes from the row), and "Copy email", which reads the email from `creators.get`.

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

### Linking to one item

Pages that show items in a modal open one from a query parameter, so notifications and shared
links land on the item rather than the list: `/opportunities?opportunity=<id>`,
`/posts?post=<id>` (from the Earnings page's top-earning tiles) and
`/applications?application=<id>` (the creator's application in any status, switched to the tab
that lists it; it reads the application, so it opens even after the opportunity closes). An item
opens over the page that lists it: `/applications?opportunity=<id>` opens an opportunity over the
Applications tab, though no notification links there any more. The page reads the
parameter from `searchParams` and passes it down; `useLinkedItem` (`hooks/use-linked-item.ts`)
opens it and drops that parameter, leaving the rest of the query string, when the modal closes. The modal loads the item by ID, so it works
when the item isn't on the loaded page, and an ID that's gone, malformed or not the viewer's shows
the modal's "unavailable" state: the queries behind these modals take the ID as a string and
report a bad one as `not_found`. Company members get the company's own list at `/applications`,
which doesn't open a linked application yet and drops the parameter; a draft to review links to
their queue at `/submissions`, which doesn't open a linked submission yet. `notificationHref`
(`features/notifications/lib/notification-display.ts`) maps each notification to its link. No
company notification links to `/assignments`, a creator page: a creator accepting an offer,
claiming a spot or answering its terms opens `/applications`, and a failed payment opens
`/payouts`. The payout alerts sent to operators (charged twice, card dispute closed, refunded;
the seed also shows them to the demo company admin) open `/payouts` too.

### Company Home

Companies with no campaigns see the first-company welcome tasks. The company-scoped
`campaigns.list` read checks one campaign across all statuses, so an existing company
with only draft or closed campaigns retains its dashboard. Admins can open company settings
on the Team tab to invite teammates, or the campaign builder; members see guidance to ask an admin.
Sidebar logos use `useCompanyLogo` and company-media access, rather than the creator
profile-picture operation.

The Performance total is the lifetime view count of the company's posts, labeled
“All time.” Its sparkline shows observations recorded during the current week, not
views gained that week.

### Signing up

`/signup` is one route with three screens: the role picker, a company's name (companies only),
then `SignUpForm`, the same for creators and companies. That form has two steps kept in client
state, so the email never goes in the URL. The first takes Google or an email, and
`signUpEmailAction` says up front when WorkOS already has an account for it. The second
collects names, a password of at least 8 characters, and its confirmation, then calls
`signUpAction`. Back returns to the email with it filled in. If `signUpAction` still refuses
the email (someone took it in between), the form goes back to the email step and shows why.

Google sign-in is offered unless `NEXT_PUBLIC_GOOGLE_SIGN_IN_ENABLED` is `false`, which
production sets while Ohani's consent screen is still in Testing. The flag
(`features/auth/lib/google-sign-in.ts`) hides the button and its divider on both the
log-in and sign-up forms, and makes `/auth/google` a 404 so a bookmark can't reach the
dead flow. It is read at build time, so changing it needs a rebuild.

### Creator profile and settings

The creator account menu opens Profile in a dialog over the current page; `/profile`
also provides a direct page entry. Profile owns the creator's editable personal
details, content preferences, and portfolio links. Save uses `creators.update` for
supported fields; Cancel discards the draft. The joined date comes from the
profile. `CreatorStatTiles` renders the three figures below it: the self-reported
follower range, and the measured post count and average likes from
`creators.myStats`. The same component serves a company reading someone else's
profile, from `creators.stats`, so both sides read the same numbers. Measured
figures show a skeleton while they load, and an em-dash where nothing has been
recorded; only the post count is ever a real zero.

Below the tiles, `CreatorViewActivity` draws 24 Monday-aligned weeks of daily
view accrual from `creators.myViewActivity`, GitHub-style. A cell is the average
new views **per post** that day, not the day's total: dividing by the posts
actually read keeps the grid about how the work performed rather than how much
of it there is, so a creator with thirty posts doesn't outshade one with three
regardless of how either is doing. The query returns the total and the post
count; the average is derived for display, and the CSV carries all three. The browser computes
the window and passes its own time zone, so days are cut on the reader's
midnights; the window ends at the start of tomorrow rather than this instant, so
the query argument holds still for the whole day. Cell shading uses
`quartileThresholds`, which splits the days that saw something into four even
steps — quarters of the maximum would flatten every ordinary day next to one
viral post. A day with no reading stays blank and reads as "No reading", which
is not the same as a day that brought no views. The grid is drawn even when
nothing has been measured, scrolls sideways below 32rem, and exports the
measured days as CSV. Country, language, niche, and
skill options reuse the shared predefined catalogs bundled with the app.
The profile editor keeps space below its fixed header while fields scroll. Date of
birth uses separate month, day, and year inputs with fixed slash separators and
text-sized widths, including placeholders. A calendar control on the left offers
native date selection and stays in sync with manual entry. Two
digits advance to the next segment; clicking or tabbing away preserves incomplete
segments without adding leading zeroes. Incomplete formats, impossible dates, future
dates, and underage dates show their error as soon as focus leaves the field (moving
between its parts doesn't count), and Save rejects them.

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

### Creator posts

`/posts` (`features/posts/`) shows the creator's recent posts, totals across them, and a
sortable table; a card or row opens the post's details in a modal that links to
`/assignments/[id]`. `?post=<id>` opens one directly, which is how the Earnings page's
top-earning tiles link here. Every analytics tab (likes, views, comments, reposts, quotes,
earnings) takes a range and charts per-day amounts; engagement history comes from the
snapshots each X refresh saves. A chart that fails to load shows a message in its place
without taking down the page. Its browser test (`e2e/posts.spec.ts`) uses stubbed
Convex reads.

### Campaign lifecycle

Campaign creation and editing collect title, description, and budget; no scheduled
start/end fields appear in forms, review steps, or tables. Card subtitles use
recorded creation/closure timestamps. Opportunity deadlines are independent of
campaign dates.

The campaign workspace keeps the normal **End campaign** confirmation. It calls
`campaigns.close` without a verification-age eligibility query, waiting period,
or warning. A recent or unknown verification time does not disable confirmation;
the dialog still handles an in-flight close and server errors. Closing preserves
accepted assignments and their ability to finish work and verify posts.

### Opportunity assignments

The company opportunity modal (`features/company-opportunities/modal/`) opens on its
Assignments tab. Its header is the title and the actions menu only, with the created date
("Nov 26, 2026", the format of every modal date) and description below. Three tabs:
Assignments, Submissions and Applications, each with a count (`N+` when capped). Copy says "assignment" and code says deliverable, because a backend
assignment is a creator's claim on the opportunity. The tab follows the
[designer sandbox](https://tomoji-sandbox.abrams-ni.workers.dev/ohani/company/campaigns/opus-5-5/opportunities?modal=opp/opus-launch-thread/assignments&data=busy).
Add assignment and the row menu's Edit assignment open `DeliverableFormModal`, a
second modal. The opportunity is hidden while it's open, not closed, so it comes back on
the same tab when the form closes. The form's heading is 24px. Errors appear once a field
has been typed in and left, or on submit. Its
description is capped at 1,000 characters to match the design; the server allows 5,000,
so an older, longer description must be shortened before it can be saved again. Closing
the form with unsaved changes asks "Discard changes?". After a save, focus goes to the
new row, or back to the control that opened the form. Review criteria stay on the form
because AI review still needs them. The sandbox's drafts, "Send to N creators", example
X posts and deleting after submissions all need backend support first.

Assignments lists Title, Date created and Submissions (sortable). Submissions counts the
creators who have submitted for the assignment (`deliverables.submissionCounts`), shows
"—" while it loads and `N+` when capped. Add assignment sits in the modal footer, on the
Assignments tab only, with its reason beside it when disabled. Submissions lists
Assignment, Creator (name and @handle), Submitted (relative, then the date) and Status,
sorted by Submitted, newest first. Applications lists Creator, Date applied (newest
first) and Status. Every column sorts; sorting covers the rows loaded so far, and all
status tags in these two tables are neutral.
Its browser test (`e2e/opportunity-assignments.spec.ts`) uses the stubbed fixture in
`e2e/fixtures/opportunity-modal-*`.

### The creator home

`/` gives creators `CreatorHome` (`features/users/components/creator-home.tsx`). Until
the profile is complete, a card shows `creators.completion` as a ring and opens the
Profile dialog straight in the editor (`startEditing`). Eight items count equally: photo,
linked X account, any one portfolio link, date of birth, country, languages, niches,
and skills. Name and email are always set, so they don't count. Banner and follower
range are left out until the editor can set them; otherwise no one could reach 100%.
The rule lives in `convex/models/profileCompletion.ts`, so every caller gets the same
percentage. At 100% the card disappears.

Below it, from `xl` up, Home has two columns (about 713px and 444px at 1512px, as in the
design); below `xl` they stack. Each card is a shared `Panel` (`components/panel.tsx`) in
its own error boundary, so one failed read shows Retry in that card only.

- **Earnings** (left, top) is the Earnings page's total for a range, its change from the
  previous one as a tag, and the same chart (`EarningsChart`), all from `payouts.summary`.
  When the creator is ahead of last week or month, a dismissible "Way to go!" banner says
  so (hidden for all time, and per range once dismissed). "View all earnings" opens
  `/earnings`.
- **Posts** (left) shows average views and likes per verified post that went live in the
  last 30 days, from `posts.summary`, and what the best post earned in that time, from
  `payouts.summary`'s top post, each against the 30 days before. Posts without counts from
  X yet are left out of the averages. The card has no "View all posts" button yet; the sidebar
  links to `/posts`.
- **Opportunities for you** (left) shows the first page of `opportunities.discover`, which
  lists the creator's best-scored matches first. Cards are a third of the row and at least
  300px, so the column shows two and part of the next; it scrolls sideways with
  previous/next buttons. Cards open the same opportunity modal as the feed.
- **Notifications** (right) shows the newest four from `notifications.list`, titles only,
  with the unread count. Rows behave as in the bell's panel (`NotificationItem`). "View all
  notifications" opens the bell's panel on its Unreads filter through
  `notificationsPanel.open`, and closing it returns focus to the button. If the page is
  scrolled past the bell, the panel still lines up with the bell but stays on screen,
  then follows the bell back as the page scrolls up.
- **Assignments** (right) lists up to five current assignments from
  `assignments.listMineSummaries`, newest first, each linking to its workspace page. The
  count says "5+" when there are more. Assignments have no due date yet, so each row's tag
  names its stage with the workspace tab's wording ("Not started", "Changes needed",
  "In review", "Approved") instead of the design's "Due in N days". "Changes needed" is
  the one the creator must act on, so its icon and tag are red.

### Company analytics

The company's global Analytics navigation opens `/analytics`. Both company admins
and members can read it; creator and operator accounts see an account-type notice.
The page follows the [company sandbox](https://tomoji-sandbox.abrams-ni.workers.dev/ohani/company/analytics?data=first)
and reads `companyAnalytics.overview`, `spendHistory`, `performanceHistory`, and
`listPosts`. Campaign Analytics and Company Analytics share their summary cards,
charts, breakdown tables, metric selectors, and post-details dialog. Company rows
break down by campaign and use each campaign's own budget; the top budget is the
sum of the selected campaigns' budgets. Missing budgets or incomplete payments
display unavailable amounts/progress instead of invented zeros.

Campaign selection scopes every tab and chart. Period defaults to **This month**;
it also offers **This week** and **All time**. Calendar boundaries are UTC and a
week starts Monday. Spend cards and breakdowns count successful transfers made
during the period, including transfers for replaced posts. Performance and Posts
use current verified posts published during that period, with their latest stored
counters. A post's Spent column uses successful transfers during the selected
period. Opening its details shows the post's full history and payment terms.
**All time** also includes retained posts and successful transfers with unavailable
dates; a calendar period cannot place those records and instead reports incomplete
totals. Undated transfers still make weekly spend unavailable.

The weekly spend chart has its own **Past 4/6/12 weeks** range, independent of the
top Period filter. Performance charts cover the chosen week/month; **All time**
totals include all retained posts, while their chart shows the latest six weeks
with earlier known readings carried forward. Searches, creator filters, sorting,
and pagination run on the server; changing the campaign or period resets the post
filters and pagination. Empty, partial, loading, unavailable, and retry states are
handled explicitly. Browser fixtures exercise these states without writing data
or calling X.

The page uses the same passive freshness label and **32-day per-post collection**
behavior as Campaign Analytics. It adds no refresh action, collection jobs,
campaign-closing restrictions, or changes to earnings calculations.

### Campaign analytics

`/campaigns/[campaignId]/analytics` opens the campaign's Spend, Performance, and
Posts tabs. This frontend follows the [designer sandbox](https://tomoji-sandbox.abrams-ni.workers.dev/ohani/company/campaigns/opus-5-5/analytics),
which supersedes the earlier Figma analytics frames. The shared campaign workspace
reads `campaigns.get` and checks the company account before rendering opportunities
or analytics. Campaign detail routes use a compact global navigation rail without
changing the saved sidebar preference. The global company Analytics item opens
`/analytics`, which covers the company across campaigns.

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
Incomplete payment reads show **—** for overview and opportunity amounts and hide
their budget progress. The Posts table also shows **—** for
unestablished spend totals and sorts those rows last in either direction. Posts
proven to have no successful transfers still show **$0**. Opening a post reads its
payments separately, so its detail may establish an amount unavailable in the list.
If that payment read is incomplete too, the detail hides payment-cap progress and
shows unavailable amounts. A partial metric-history read alone does not hide known
spend. Weekly spend with omitted or undated transfers shows **Spend history
unavailable**, not a zero total or **No spend yet**.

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
after scheduled collection. Each post collects for 32 elapsed days from its first
verification, even when its campaign is closed. The overview supplies
`trackingStopped` for persisted ineligibility and `trackingEndsAt` for the latest
eligible post deadline. The client uses its ticking clock to switch the label to
a fixed UTC date once all those windows have ended, for example **Updated last at
January 12th 2026**. This is the saved Analytics observation date, not the campaign's
closing date. A truncated overview cannot establish that every post has stopped
tracking. Missing observations retain their unavailable/empty state instead of
inventing a date. Pausing or closing a campaign does not shorten a post's window;
older posts can finish collection while the campaign remains open. Projections
remain absent from the current sandbox design.

Post details show the time remaining in that post's own 32-day collection window,
or **Tracking ended** after collection stops. Unknown original verification times
remain unavailable rather than starting a new countdown. This does not change
the separate 30-day earnings calculation window.

Posts have server-backed search, creator filtering, sorting, and pagination. Search
is trimmed and lowercased before validation. More than 200 normalized characters
shows an inline error and skips the query, keeping the field editable; correcting
the search resumes results from the first page. Opening
a row fetches its current detail separately. Saved submission media uses the existing
private media reader. View post on X and copy actions use the real post URL/ID.
**View assignment details** opens read-only submission history in the sandbox's
two-column layout: saved caption/video and review status, beside the creator's note
and recorded review feedback. It uses company-authorized `submissions.get` and
`submissions.list` reads, initially selecting the exact submission linked to the post.
Earlier rounds load on demand; absolute round numbers appear only once the complete
history is known. Notes use their stored submission/review timestamps. Review author
types are labeled accurately rather than assuming the current viewer wrote the feedback.
Private videos and profile photos use the existing authorized media readers.
Company admins can open the existing evidence/dispute flow with the assignment and post already
selected. Other members can read details but cannot open a dispute. Every operation
still enforces its own server permissions.

Empty, loading, error/retry, missing-history, partial, and no-match states have
separate UI treatments. Desktop/mobile browser tests use isolated live-shaped
Convex fixtures, including permissions and pagination. These screenshots verify UI
behavior, not live X or Stripe delivery. Backend tests cover actual aggregation,
ownership, historical-payment retention, and metric ingestion.

### Company settings

`features/settings/` holds the settings modal that company users open from the account
menu: Account (photo, name, read-only sign-in email, password, delete account) under "You";
Company profile, Team, and a disabled "Payment" entry marked "Soon" under the company's name.
`AppShell` tracks one overlay at a time (`profile`, or `settings` with a tab), so each menu
entry opens the modal on its own tab; tabs are `account | company | team`. On narrow screens the
modal is full screen and the section list becomes a scrolling row. Company profile shows a
banner and logo tile; admins get round "+" buttons (with "Upload banner" / "Upload logo"
tooltips, and "Change ..." once an image exists) that upload as soon as a file is picked.

- **Drafts and saving.** Text fields (name, website, description) keep their drafts in the
  open dialog, so they survive tab switches. A Cancel / Save changes bar appears only while a
  panel is dirty, and Enter submits. Closing with unsaved changes asks "Discard changes?".
  Images upload as soon as they are picked, and closing is blocked while anything saves.
- **Who can do what.** Everyone edits their own name and photo and password, and can delete
  their own account (a company's only admin cannot). Only admins edit the company profile,
  invite, resend, revoke, change roles, or remove people; members see those fields read-only
  and never load pending invitations. These checks only shape the UI; the backend enforces
  them (see [Managing a company's team](BACKEND.md#managing-a-companys-team)).
- **Team table.** Members (`companyUsers.list`) and pending invitations (`invites.listMine`)
  load 100 at a time with Load more, and are sorted by name on the client, so sorting covers
  only the rows loaded. Roles show as badges (Admin in the primary tone, Member neutral). An
  invitation folds its state into the role badge: "Member · Pending", or "Member · Expired" in
  the destructive tone past its expiry, with "Invited 3d ago" under the address. The row's "…"
  menu offers Change role and Remove from team for members, Resend invitation and Revoke
  invitation for invitations, with the destructive action below a divider. Changing a role
  opens "Change member role"; if the person has left, the dialog says "This person isn't on
  your team anymore." Removing a member
  and revoking an invitation ask for confirmation, as does deleting your account, and all three
  confirm with the solid red `destructive` Button variant. Invitations are typed into one field
  with an inline role select.
- **Delete is blocked** for a company's last admin and while another change to your access is
  in progress. Invite results tell people already in the workspace apart from addresses that
  already have an account; neither is put back in the invite field.
- **Deleting an account** signs the user out straight away. The account is already gone on
  the server, so the dialog stays pending rather than reading anything further.

### Company Pay out

`/payouts` (sidebar "Pay out") is where company users review creators' weekly
earnings and pay them; everything lives in `features/payouts/`. Unpaid lists payouts
waiting for approval (`payouts.listForCompany` with `tab: "pending"`), Past payments
lists approved ones with when the money reached the creator, and Held payments lists
those an open dispute holds: waiting on a disputed assignment, or approved but stopped
before the charge. Each held row shows a Dispute open chip whose info icon (a hover
tooltip) says the payment is withheld; they return when the dispute closes.

Pay and Pay all confirm on Release payment? and approve (`payouts.approveMany`, up to
50 at once). It shows a processing state; paying one creator ends on its receipt, and
Pay all closes with a "N payments released, $X in total." toast. The row menu's View
earnings opens Weekly Earnings, read-only. Rows don't open anything themselves.

A declined card raises a banner (an expired card has its own), every stuck payment shows its reason in Past payments
(`lib/payout-issues.ts`), and its receipt says what happens next; after a declined
card an admin can Try again (`payments.retry`). The open tab is kept in `?tab=` (`past` or `held`; Unpaid has none), so a refresh
or a shared link reopens it. Column headers sort the rows loaded so
far (`lib/payout-sort.ts`), as Applications does. The totals count to new values with
`AnimatedNumber` (`components/animated-number.tsx`, ported from the hi-fi library:
450ms ease-in-out, none with reduced motion). Loading states show only past 400ms
(`DelayedLoading`), so quick loads don't flash.

Admins can dispute a week's earnings from the row menu: after a divider and in red, Open
dispute opens Open a dispute?, which asks what's wrong (the backend requires a
description) and for optional evidence files (`EvidenceField` with
`appearance="button"`, which previews each file as a removable tile; uploaded as
`dispute-evidence` and attached). It shows the processing state, opens a dispute on the
assignment (reason `other`), which holds its payments, confirms "Dispute opened for …"
for a moment, switches to Held payments, and shows the Disputes page's "was
successfully submitted" toast, whose View opens the dispute. On Held payments the row
menu's View dispute opens that dispute's modal (`DisputeDetailModal` with
`viewer="company"`, which shows the creator; creators see the company). Evidence opens
in a full-screen viewer (`MediaGallery`): images fit the height, PDFs show in a frame,
arrows and arrow keys step through every file with a counter, and the modal behind
hides while it's open; uploaded previews in Open a dispute? open the same viewer.

Private images and PDFs are shown by `MediaTile` (`components/media-tile.tsx`), which
fetches the bytes as soon as it renders, shows a thumbnail, and offers a retry if the
read fails; it opens `MediaGallery` (`components/media-gallery.tsx`). Both are shared:
dispute evidence, the files chosen before opening a dispute, and the example files a
company attaches to a deliverable (`AssignmentExamples`, shown on `/assignments/[id]`)
all use them, so no surface asks the reader to click before it shows anything.

Videos follow the same rule. `VideoThumbnail`
(`features/assignments/components/video-thumbnail.tsx`) draws a still frame for rows
that open the video elsewhere, using a `#t=0.1` fragment so the browser paints from
the metadata it loads anyway and no poster has to be stored. It waits for `useInView`
(`hooks/use-in-view.ts`) before fetching, because each tile costs a signed-URL request
and a file-header read; a list would otherwise do that for every row at once. It
appears on the creator's home cards and `/posts` table, the company submissions queue,
the analytics Posts tab, and the Earnings page's top posts. `SubmittedVideo` is the
full player and loads as soon as it renders.

Creator faces go through `CreatorAvatar` (`components/creator-avatar.tsx`), which reads
the picture with `useProfilePicture` and falls back to initials. It exists because the
hook can't be called inside a `.map()`, so every table that lists creators would
otherwise grow its own wrapper — and several of them simply dropped the picture. The
views that feed those tables carry the id: `profilePictureMediaId` on company
application rows, analytics post rows and campaign-creator rows, `creatorPictureId` on
submission-queue rows and dispute views.

The company Disputes page (`/disputes`, `CompanyDisputes`) has Active and Past tabs
with counts (`disputes.counts`) and a table of Creator, Title, Date created, and
Status; every header sorts the rows loaded so far, and a row opens
`DisputeDetailModal` with `viewer="company"`. Statuses come from the dispute's
`actionNeeded`: an open dispute reads "Under review" until an Ohani admin claims it,
then "Action needed" for the company whoever opened it, and the modal's Action needed
box lists the creator's and reviewer's emails (mailto links with copy buttons) to email
together. Creators see the same modal with `viewer="creator"`; theirs reads "Action
needed" only when the company opened the dispute, with a line saying the company will
email them and the reviewer. Resolved disputes read Approved (highlighted for
companies), Denied, or Closed. A line under the title says who opened it: the company, or the creator by name. Reviewer shows the claiming admin's email with a copy
button, or a dash until one claims it. Companies and creators can't resolve a dispute.
With no files the modal says "No evidence attached." Admins create a dispute from Create dispute
(`CompanyCreateDisputeModal`): search a creator (`assignments.searchForCompany`),
pick the assignment only when they have more than one, then a title, a description,
and optional evidence (`EvidenceField` with `required={false}`, so no required mark).
It shows the processing state, confirms "Dispute opened for …", then the "was
successfully submitted" toast whose View opens it. Members see the button disabled.

Companies don't connect a Stripe account. An admin saves a card on Stripe's Checkout
page (`stripeCustomers.setupPaymentMethod`, returning to `/payouts`); a webhook stores
it, so the page shows "Saving your card" until `stripeCustomers.me` reports it. Pay out
is where a company adds its first card: publishing or resuming an opportunity needs it,
and those flows show `PAYMENT_CARD_REQUIRED`, which points here. The page never shows
card details: with a usable card there is no card banner; without one, or once it
expires, the banner asks for one (Add card or Replace card) and Pay is disabled; the
server refuses with `payment_method_required` either way. A declined card is replaced
from its receipt (Use a different card); until then Pay and Pay all stay disabled, since
the same card would only decline again, and they say why on hover. Members see payouts
and the banner but no Pay or card controls.

### Company payment settings

Company account menus open Payment inside the settings dialog. The panel shares Pay out’s `usePaymentCard` hook, which reads
`stripeCustomers.me` using the first of the current UTC month to check card expiry.
Admins can add or replace the company card through `stripeCustomers.setupPaymentMethod`.
Members see the status but cannot change it. The card matches the creator settings card’s
layout and shows the brand, last four digits, expiry, and saved or expired badge. Full card
details are collected by Stripe Checkout.

Checkout returns to the original page with `modal=settings/payment`, preserving existing
filters. The shell restores the Payment panel. `stripe=return` means the user returned,
not that a card was saved: the subscription reflects confirmation from the Stripe webhook.
A canceled session leaves the saved card unchanged. Companies add a card to Tomoji’s
Stripe customer rather than connect a Stripe account. The controls say Add card or
Replace card. Restoring a cached page with Back clears the Checkout pending state.
Browser fixtures verify these states without performing a Stripe transaction.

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

Two home widgets — signups over time and companies by activity — read
`operators.signups` and `operators.companiesByActivity`. `lib/analytics.ts` picks the
twelve-week window the chart asks for, held in state so the argument doesn't move as
the page sits open, and names every third week so the axis stays readable at phone
width. Both reads stop at a cap; when one does, the widget says its figures are a
lower bound rather than showing them as exact.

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
import { useQuery } from "convex-helpers/react/cache/hooks";

const opportunity = useQuery(api.opportunities.get, { opportunityId });
```

When we call `useQuery`, Convex establishes a real-time subscription over a WebSocket. Any changes to the underlying data automatically update subscribed components. This means we don't need to manually refetch data, invalidate caches, or implement polling to keep the UI up to date.

All reads (`useQuery`, `useQueries`, `usePaginatedQuery`) come from `convex-helpers/react/cache/hooks`, never `convex/react`; ESLint enforces this. `ConvexClientProvider` wraps the app in a `ConvexQueryCacheProvider`, which keeps a query subscribed for 5 minutes (`expiration`) after its last component unmounts, so navigating back shows data immediately and that data is live, not stale. The cost is server re-runs when the data changes, plus memory. At most 200 idle queries are kept (`maxIdleEntries`); when full, a newly released query is dropped immediately rather than evicting the oldest, so keep the cap well above what a heavy page subscribes to.

One exception: a read inside an `ErrorBoundary` whose retry button remounts it. The cache keeps a failed query subscribed, so the remount gets the same error back and the query never runs again. Read those with `convex/react` and an `eslint-disable-next-line no-restricted-imports` comment that says why. This only works if nothing else reads the same query and args through the cache, because the Convex client shares one subscription per query and args.

### Working with queries

| Question                                                                   | Guidance                                                                                                                                                                                      |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does calling the same query multiple times create duplicate subscriptions? | No. Convex identifies queries using their function path and arguments, so components requesting the same data share a subscription.                                                           |
| Should every query have a custom hook?                                     | Not necessarily. If a hook only forwards arguments to `useQuery`, it doesn't provide much additional value.                                                                                   |
| When should we create custom hooks?                                        | Custom hooks are useful when they encapsulate actual logic, such as pagination defaults, mutation error handling, or converting filter state into query arguments.                            |
| How do we handle pagination?                                               | Use `usePaginatedQuery`. Our backend list queries use cursor-based pagination, and cursors are tied to the filters that generated them. Whenever filters change, we need to reset pagination. |

Queries that page through convex-helpers streams (`stream(...).paginate()`, such as
`opportunities.discover`) need `customPagination: true`. It reruns each loaded page
pinned to its end cursor. Without it, when rows move between pages, as a rescore after
a profile edit does, pages overlap or skip rows. Plain `paginate()` queries don't need it.
On remount, only the first page is restored from the cache; pages loaded with `loadMore`
are fetched again as the user scrolls.

For example, we could create a custom hook to standardize pagination behavior across opportunity feeds:

```ts
// features/opportunities/hooks/use-opportunity-feed.ts
import { usePaginatedQuery } from "convex-helpers/react/cache/hooks";

export function useOpportunityFeed() {
  return usePaginatedQuery(
    api.opportunities.discover,
    {},
    { initialNumItems: 20, customPagination: true },
  );
}
```

## Writing Data

We use `useMutation` for operations that modify application data.

The exceptions are signing in and signing out, which use server actions defined in `app/auth/actions.ts`. The forms call them through `useAuthForm` (`features/auth/hooks/`), which checks the same field rules (`features/auth/lib/rules.ts`) in the browser before submitting. After a sign-in succeeds, the hook reloads AuthKit's client state before navigating, so Convex sees the new session, then navigates to `next` — the page the user was sent to log in from, validated by `safeNext` and carried through the verify-email step and Google sign-in — or home (`/`, signed-in only). Password-reset links always land home.

When a session expires on an open page, `ConvexAuthProvider` (`features/auth/components/`) handles the failed token refresh. Telling a dead session from a passing failure takes a server round trip: AuthKit's `refreshAccessTokenAction` reports a rate limit and a session WorkOS has finished with as the same error string, so the message alone can never sign anyone out. The provider retries through the `retryRefresh` action in `app/auth/session.ts`, which calls `refreshSession` directly and reads `isTransient` off the `TokenRefreshError` the SDK throws. Only a terminal verdict ends the session, with a full page load to `/login` and the current page as `next`; a retry that succeeds just carries on. If the refresh never got an answer (offline, or a server error), it keeps the user signed in and retries when the browser comes back online and every 30 seconds. If the refresh fails three times in a row while the browser is online, the page reloads instead: after a deploy, Next.js changes server action IDs, so an open tab's refresh keeps failing until it loads the new code. `useSessionStatus` (`active`, `reconnecting` or `ended`) lets the shell say which is happening instead of showing a sign-in button. Unsaved form input is lost on that redirect.

The email-verification form keeps its code in local controlled state through the
verification action and AuthKit session refresh. The code and submit button are
disabled while busy. Failed attempts preserve the code for correction; the code
is cleared when the verification email changes and discarded when the form unmounts.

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

| Situation                    | Expected behavior                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Data is loading              | Show a skeleton that resembles the content being loaded to minimize layout shifts.                                                 |
| Data fails to load           | Display a useful error message and provide a way to retry.                                                                         |
| No data is available         | Explain the empty state and suggest an appropriate next step, such as "Create your first campaign."                                |
| A form is submitting         | Disable the submit button and display a loading indicator to prevent duplicate submissions.                                        |
| An action succeeds           | Confirm the result through a toast (bottom right corner, no close button, dismisses itself), inline message, or visible UI update. |
| Input is invalid             | Validate input as users interact with the form and prevent invalid submissions.                                                    |
| An action takes a while      | Show progress or indicate which step is currently running.                                                                         |
| A user is typing into search | Debounce input to avoid triggering unnecessary queries.                                                                            |
| An action is destructive     | Ask for confirmation and clearly explain what will happen.                                                                         |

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
