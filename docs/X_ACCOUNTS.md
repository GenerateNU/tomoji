# X account linking

Backend contract for [issue #79](https://github.com/GenerateNU/tomoji/issues/79).
X links to a creator profile. WorkOS still handles Tomoji sign-in.

## Storage and API

- `xAccounts`: verified account metadata, unique per creator and X user ID.
  The mutation enforces uniqueness through indexed checks and writes, not the indexes alone.
- `xAccountCredentials`: encrypted access/refresh token pair, IV, key version,
  granted scopes, access-token expiry, and credential version. Kept separate from profiles.
- `api.xAccounts.me({})`: allowlisted metadata for the active creator, or `null` if unlinked.
- `upsertXAccount`: internal model helper accepting a verified account and encrypted
  credentials. Writes both atomically and increments the credential version on reconnect.

Store X IDs as strings. Derive access-token expiry from the provider's `expires_in`;
do not invent a refresh-token expiration. Legacy `creators.xId` is not a verified
connection and is not imported. `creators.update` no longer accepts `xId`; profile
reads derive it from `xAccounts`. Check every deployment for legacy values before
removing the optional schema field.

| Operation                                       | Caller              | Result                                         |
| ----------------------------------------------- | ------------------- | ---------------------------------------------- |
| `xAccounts.start({})`                           | Active creator      | `authorizationUrl`, conservative `expiresAt`   |
| `xAccounts.complete({ state, code?, denied? })` | Same active creator | Safe connected-account metadata                |
| `xAccounts.me({})`                              | Active creator      | Safe metadata, or `null`                       |
| `xAccounts.remove({})`                          | Active creator      | `revocation: complete \| failed \| not_needed` |

Completion accepts only callback state/code (or denial), never user IDs, X profile
claims, or tokens. All token-bearing database operations are internal.

## Token encryption

AES-256-GCM encrypts both tokens together with a fresh 12-byte IV and 128-bit
authentication tag. Creator ID and key version are authenticated additional data.
Keys live in backend-only Convex deployment secrets, separate from database exports.
Someone with access to both can still decrypt credentials. Never expose tokens or
keys in logs, URLs, or public responses.

Call `encryptXTokens` in an action before persistence: mutations cannot use
cryptographic randomness. `upsertXAccount` accepts only an `encryptedTokens` envelope.
Use `decryptXTokens` only for authorized server-side provider calls. Invalid keys,
configuration, or ciphertext fail closed with redacted errors.

### Setup and rotation

Generate a key map containing a random 32-byte, standard Base64-encoded key:

```bash
bun -e 'console.log(JSON.stringify({v1: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64")}))'
```

Save the secret output as `X_TOKEN_ENCRYPTION_KEYS` in `.env.local`, set
`X_TOKEN_ENCRYPTION_KEY_VERSION=v1`, then run `just convex-env` for personal dev.
The script requires both settings together. Blank settings are skipped so unrelated
features can deploy, but storing credentials requires valid encryption configuration.
CI does not provision keys. Use separate production keys and explicit deployment approval.

To rotate, add a new key to the map and select its version for new writes. Reads
use each credential's stored version. Keep old keys until those credentials are
re-encrypted or removed. Rotation and plaintext-data conversion are not automated;
check existing data before deployment and approve any conversion or reconnection rollout.

## OAuth flow

The frontend calls `start` and opens its authorization URL. X redirects to
`GET /api/x/callback`. This Next.js handler reads the existing WorkOS session and
immediately calls `complete` using that session's access token. The callback is
separate from `/auth/callback` and cannot create a Tomoji session.

State is cryptographically random and stored only as a SHA-256 hash. The independent
PKCE verifier stays in a server-only `xLinkAttempts` row, never a cookie or browser
response. Pending callbacks expire after 10 minutes. Claiming removes the stored
verifier and starts a separate 60-second processing window for exchange and persistence.
Scheduled cleanup respects that window and deletes abandoned attempts without a table scan.
Only the same active creator can claim or complete an attempt. A new start or disconnect
invalidates older/in-flight attempts, and completion rechecks ownership and processing expiry.

The completion action encrypts both tokens before its internal persistence mutation.
Disconnect returns only encrypted credentials internally and decrypts them in the
action for revocation. Missing keys or invalid ciphertext cannot block local disconnect.

A failed reconnect leaves the old account/credentials untouched. Authorization
codes are exchanged once, with no automatic retry. X documents a 30-second code
lifetime, so the callback must not wait for another frontend step. Network failure
during exchange or persistence can be ambiguous: check `me` before starting a fresh
flow rather than replaying the callback. An unpersisted grant may still exist on X.

The callback redirects to `/?x_link=connected|failed|denied|sign_in_required|already_linked`, with
`Cache-Control: no-store` and `Referrer-Policy: no-referrer`. No provider payload,
code, state, or token appears in that redirect. Signed-out callbacks require a new
linking attempt after signing in. Connection controls use `me` as the source of truth;
the redirect flag only explains the callback outcome.
`already_linked` identifies only the specific account-ownership conflict, without
exposing the other creator's identity. Other errors stay generic.

### Connecting from Profile

Profile's **Link X** / **Reconnect X** control opens authorization in a separate tab
so unsaved profile edits remain in place. The tab is opened by the click before the
asynchronous start call, with its opener removed. If the browser blocks it, no link
attempt is started. The UI disables duplicate starts and reads the current `me`
result before a new attempt, which invalidates any older attempt on the server.

The profile subscribes to `me` and offers **Check connection** after authorization.
Only verified connected metadata confirms success. A reconnect must return changed
account identity or `updatedAt`, so an existing connection cannot falsely confirm
a new attempt. Callback denial, failure, account conflicts, and expiry remain
recoverable without discarding the profile draft; an interrupted tab is not proof
of failure. Account reads and start requests have a 30-second UI timeout; late
answers cannot navigate the tab or replace the current UI. A start still running
on Convex remains locked for that client and creator until the original request
settles, including across closing and reopening Profile. Editing and checking the
current connection remain available. No callback code is replayed automatically.
`Check connection` reads current client query state; it does not force a network
refresh. Browser isolation can keep the returned authorization tab inaccessible,
so callback-specific messages are best effort and the tab may remain open. The
reactive account read and manual check provide the fallback.

X connections save independently of the profile's Save and Cancel controls.
Disconnect is not exposed in Profile. Browser
tests use isolated OAuth and account fixtures; they do not authorize a live X app.

Disconnect invalidates attempts and deletes local account/credential rows first,
then attempts revocation of both tokens with bounded requests. Even when X is down
or configuration is missing, the local disconnect succeeds. `revocation: failed`
means upstream access could remain authorized. Ask the user to revoke Tomoji in
[X connected apps](https://x.com/settings/connected_apps) if they need confirmation.
No background service or automatic revocation retry is introduced.

Use OAuth 2.0 authorization-code flow with `S256` PKCE. X's
[authentication mapping](https://docs.x.com/fundamentals/authentication/guides/v2-authentication-mapping)
lists `tweet.read` and `users.read` for user lookup. Request `offline.access` too
to obtain a refresh token, but no write scopes. For a confidential web client,
token exchange/refresh/revocation use HTTP Basic client authentication and
form-encoded bodies. Identify the account through `GET https://api.x.com/2/users/me`,
not a client-supplied username or ID. See X's
[OAuth guide](https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token)
and [account lookup](https://docs.x.com/x-api/users/get-my-user).

## Configuration and rollout

Configure a confidential **Web App** in the X Developer Console with OAuth 2.0
enabled and the exact callback URL registered. Set backend-only `X_CLIENT_ID`,
`X_CLIENT_SECRET`, and `X_REDIRECT_URI` on each target Convex deployment. Never use
`NEXT_PUBLIC_` for these credentials. Dev uses `http://localhost:3000/api/x/callback`.
Production uses `https://<production-domain>/api/x/callback`. Preview origins need
their own registered callback or a stable configured preview origin. Do not derive
callback URLs from client input or request headers.

For personal dev, fill the three entries in `.env.local` and run `just convex-env`.
That command copies a complete X configuration when credentials are supplied and
rejects a partial configuration before writing any variables. Leaving both X
credentials blank skips X setup. Typed deployment env fields are optional so
unrelated backend features can deploy without an X app, but linking fails closed
unless all three settings are present. Pulling/merging code and CI do not provision
an X app or configure deployment secrets. CI uses synthetic responses and credentials.

This implementation adds one attempt table and changes the editable profile API,
but does not run a migration, configure credentials, or enable X as a sign-in provider.
Live linking must be verified with a real X app before release. Linking includes no
posting, analytics, token-refresh service, or ingestion; post metrics are covered below.

## Post metrics sync configuration

Post metrics come from X's public post lookup, which accepts the app-only bearer
token, so the sync never decrypts creator credentials. Every read is billed against
the team's X credits.

The daily analytics sync (`xMetrics.sync`, cron `sync X post metrics` at 00:00 UTC) calls
the lookup; earnings will request their own boundary readings. The X field names below
were checked against the live X API on Nov 22, 2026: the sync's batch lookup returned
`impression_count`, `like_count`, `reply_count`, `retweet_count`, and `quote_count`. The
caption check's single-post lookup spells reposts `repost_count` instead, so both
spellings are read. That check used a post from 2006, which reports
`impression_count: 0` because it predates impression tracking. The first time the sync
runs in a test environment, look at one recent post's numbers before enabling it for
real. To check by hand, make one lookup for a post you own (about $0.005):

```bash
curl -s -H "Authorization: Bearer $X_BEARER_TOKEN" "https://api.x.com/2/tweets?ids=<post_id>&tweet.fields=public_metrics"
```

| Setting                  | Meaning                                                       |
| ------------------------ | ------------------------------------------------------------- |
| `X_BEARER_TOKEN`         | App bearer token from the X Developer Console. Backend-only.  |
| `X_METRICS_SYNC_ENABLED` | Exactly `true` enables the sync. Anything else leaves it off. |

`readXMetricsConfig` in `convex/lib/xApi.ts` reads both. With the flag off it reports
the sync disabled without checking the token. With the flag on and no token it fails
closed as `misconfigured`. Keep the flag off on personal deployments. `just convex-env`
copies each setting that is filled in and rejects `X_METRICS_SYNC_ENABLED=true` without a
token, but it never clears a deployment value. To turn an enabled deployment off, run
`bunx convex env set X_METRICS_SYNC_ENABLED false`.

Earnings last 30 days (`EARNING_WINDOW_MS`) from a post's first verification, not
its publication. The stored earnings agreement determines the actual window; cancellation
or confirmed removal can shorten it. Earnings are calculated every seven days, with a
final partial period ending exactly at day 30. Collectors must use the agreement's
verification baseline and period/cutoff timestamps, and retain delayed evidence needed
to settle earlier earnings. See [Earnings rules](EARNINGS.md) for the calculation and
evidence contract.

Analytics collects each current verified active post for 32 elapsed days from its
original `firstVerifiedAt`, including the exact boundary: the 30-day earnings period
plus a two-day collection margin. The daily collector runs at 00:00 UTC and selects
posts by that indexed window. Campaign status does not shorten or extend collection;
older posts stop updating even in open campaigns, while posts verified after closure
receive their own full window. Campaigns have no scheduled dates or closure waiting
period. Reverification and replacement retain the original clock. Legacy posts with
unknown original verification timing do not collect or acquire an invented window;
their stored totals remain visible and their history does not block campaign closure.

`posts.listEarning` (internal) pages through eligible posts once, without duplicate
provider lookups. Daily and scheduled reads check each post's eligibility and window,
independently of campaign closure. If a run fails, the previous stored observations
remain unchanged.

While Analytics is collecting, metric writes append a separate `postMetricSnapshots` observation containing only
the counters actually returned. A combined X lookup writes one snapshot for all five
available counters; a views-only reading does not fabricate engagement. Observations
retain their real source time and are idempotent by post/source key. Company Analytics
uses this history going forward; older views can still come from earnings evidence,
but historical engagement is not backfilled from current totals. History reads exclude
observations after each post's known collection cutoff, including financial evidence
and baseline readings. Unknown original verification timing preserves existing
Analytics snapshots without importing ambiguous financial views.

The daily sync keeps `posts` current while Analytics is collecting, and every views
save is also recorded as an earnings snapshot (`updatePostViews` → `postViewSnapshots`).
After a post's collection window ends, regular provider reads stop and existing
earnings evidence remains available for settlement. A count lower than an earlier
one in the earnings window holds that post's variable earnings for reconciliation.
The ingestion boundary rechecks eligibility; a response arriving after that post's
window expires cannot refresh Analytics totals. Campaign closure during an X request
does not discard an otherwise eligible response.

Earnings also need readings near the start and end of each window, so a post's first
verification schedules extra reads through the same helper, but only while
`X_METRICS_SYNC_ENABLED` is `"true"`:

| Read                          | When                          | Function                                            |
| ----------------------------- | ----------------------------- | --------------------------------------------------- |
| Views at verification         | Immediately                   | `xMetrics.collect`                                  |
| Views before the final cutoff | 4 and 2 minutes before day 30 | `xMetrics.collectForCutoff` (the second is a retry) |

Settlement takes the final period's views from the latest reading in the 5 minutes before
the cutoff; without one, the remaining earnings stay pending for admin review. The retry
is skipped when the first read already landed in that window, and neither runs after the
cutoff. Re-verification keeps the original clock, so it schedules nothing new.
Replaced posts are held for review, and earnings reads aren't rescheduled for the new
post: verifying a replacement schedules one `xMetrics.collect` read of the new link for
the reviewer, and the daily sync follows it as usual. Weekly boundaries and early
cutoffs (cancellation or removal) use the last daily reading before them. How settlement
picks readings is defined in [Earnings rules](EARNINGS.md).
The analytics sync skips posts on cancelled assignments and posts with a recorded removal
(`removedAt`), since X no longer has them; posts with an open dispute stay in. Payouts decide eligibility separately: a cancellation stops accrual at its cutoff,
and any readings earnings need around that cutoff come from the earnings flow, not this
sync.

Each run reads one page of 100 posts from `posts.listEarning`, looks them up in one X
request, and stores views and engagement through `xMetrics.saveCounts`, skipping posts
replaced since they were listed. It then schedules the next page with the same `now`
until every page is done. Posts X leaves out keep their stored counts and are logged by
reason, and their absence is tracked (see [Detecting a removed post](#detecting-a-removed-post)).
A page X can't answer, or whose counts can't be saved, is logged and skipped so
it can't block later pages. A rate limit is logged and stops the run, since it applies to
every page. Nothing is retried, since each read is billed; the next day's run reads the
posts that remain eligible again. With
`X_METRICS_SYNC_ENABLED` off, the cron does nothing and calls nothing.

Company Analytics has no manual refresh operation. Its header displays the saved
observation time as relative text while posts remain within their collection windows,
then as a fixed date once all known eligible windows have ended. The overview supplies
the latest eligible post deadline and the client compares it with its ticking clock;
a truncated post set cannot establish that all collection has stopped. A closed
campaign can still display relative freshness while its posts collect. Opening the
page or allowing its relative-time label to age makes no X request. The daily collector
and Convex subscriptions keep the metrics current during each post's window.

### Detecting a removed post

Recording a removal stops a creator's earnings, so one absence is never enough.
Each daily run records which posts X returned and which it did not:

| What X said                          | Effect on the post                                                |
| ------------------------------------ | ----------------------------------------------------------------- |
| Counts came back                     | Clears the absence count                                          |
| `resource-not-found`                 | Counts one absence; three in a row records a removal              |
| `not-authorized-for-resource`        | Clears the absence count — the post exists, we just can't read it |
| Left out with no reason, or a bad id | Neither counts nor clears: no information either way              |

At most one absence is counted per post per day. The daily sync reads each post once,
but the two pre-cutoff reads hit the same post minutes apart, so a read within 20 hours
of the last counted one is ignored. Three absences therefore always mean three days.

The third consecutive absence calls `earningSources.recordRemoval` with `removedAt`
set to the **first** absence, not the third, so accrual ends when the post actually
went away. `removalSourceKey` is the constant `x-metrics-sync:not_found`, which keeps
re-recording the same removal idempotent. Removals are recorded one post at a time, so
one whose submission or assignment has since changed cannot roll back the rest of the
page, and a failure is logged rather than stopping the sync.

Because the count and the removal are separate mutations, a read can find the post
between them. `recordRemoval` takes `requireAbsenceSinceAt` and checks the evidence is
still there before writing, so that read cancels the removal rather than losing to it.

A post whose creator's account goes private or is suspended is never treated as removed:
its views simply stop growing, and the earnings it already accrued are unaffected. That
is a different situation and needs a different response.

Once `removedAt` is set the post drops out of `posts.listEarning`, so it is never looked
up again and stops costing credits.

`getXPostMetrics` looks up at most 100 post IDs per call through `GET /2/tweets` with
`tweet.fields=public_metrics`. Each post's counts come back in two parts, stored
separately:

| Part         | X fields                                                                      | Stored by                | Used for  |
| ------------ | ----------------------------------------------------------------------------- | ------------------------ | --------- |
| `views`      | `impression_count`                                                            | `posts.updateViews`      | Payouts   |
| `engagement` | `like_count`, `reply_count`, `repost_count` or `retweet_count`, `quote_count` | `posts.updateEngagement` | Analytics |

`posts.updateViews` also records `viewsUpdatedAt`. Engagement maps to `likes`,
`comments`, `reposts`, and `quotes`. Reposts come from `repost_count` (single-post
lookup) or, when that is missing or unusable, `retweet_count` (batch lookup). Quote
posts are their own count and are never added to `reposts`. An unusable engagement count is left out on its own, keeping its
stored value, so it can never hold back the views or the other counts.

A creator's caption check (`posts.checkMyCaption`) asks for `public_metrics` in the same
X request at no extra cost. When the match verifies the post, it stores the views and
engagement, so analytics has counts from the moment of verification. Unusable counts are
left out and never block verification. Like every views save, this reading is also
recorded as an earnings snapshot (`postViewSnapshots`), so it serves as the reading at
verification, and the immediate `xMetrics.collect` read that verification schedules is
skipped. When the caption check had no usable views, that read still runs.

One unusable post never fails the batch. Each such post is listed in `missing` with a
reason:

| Reason           | Meaning                                                                       |
| ---------------- | ----------------------------------------------------------------------------- |
| `invalid_id`     | Not X's id format (1–19 digits, no leading zero), so it was never sent.       |
| `not_found`      | X reports the post doesn't exist, usually because it was deleted.             |
| `not_authorized` | X reports the post is protected or otherwise not visible to the app.          |
| `not_returned`   | X left the post out without a reason we recognize; it may come back next run. |
| `malformed`      | X returned the post, but its views were missing or not a whole number.        |

Error types X doesn't document are logged with the post ID and the type, so a change in
X's error format shows up in the logs instead of silently becoming `not_returned`.

An empty, oversized (over 100), or duplicated id list is a caller bug and fails as
`invalid_state`. A response containing a post that wasn't requested, or the same post
twice, can't be trusted for any post and fails as `upstream_failure`. HTTP 429 fails as
`upstream_failure` with reason `x_rate_limited`, plus `retryAt` (Unix ms) when X's
`x-rate-limit-reset` header gives one; every other failure is a redacted
`upstream_failure`. `xOAuth.ts` shares the same request helpers from `xApi.ts`.

## Later X API consumers

This ticket does not add periodic refresh. Future consumers should share an
on-demand helper with a bounded refresh lease and version-checked writes, so stale
results cannot overwrite reconnects or restore removed connections. Persist any
replacement refresh token together with the new access token.

Access-token expiry does not disconnect the account. Definitive refresh-token
rejection requires reconnection and removal of unusable credentials. Network errors,
rate limits, and outages are temporary failures. If exchange succeeds but persistence
fails, reconcile that ambiguous outcome rather than blindly retrying.
