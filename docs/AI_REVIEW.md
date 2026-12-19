# AI submission review

When `AI_REVIEW_ENABLED=true`, a media-backed AI submission queues a durable Convex
workflow in its creation transaction. The browser returns immediately and subscribes
to `submissions.get` or `submissions.list` for the `aiReview` summary.

The pipeline uses the completed, creator-owned immutable S3 video, AssemblyAI
Universal-2 (English, no paid add-ons), then pinned `jev-1.14.0`. Signed video URLs
are created internally for the provider, expire after one hour, and are never stored.
The worker rechecks the attempt, pending submission, active assignment, and media
ownership before provider work. Client-supplied draft URLs are never transcribed.

Transcription is a separate workflow that review consumes; see
[Shared transcripts](#shared-transcripts).

`submissions.create` accepts a completed video `mediaId`, a nonblank `caption`,
or both. Videos must belong to the creator and the same assignment. The optional
caption is separate from the required draft description. Existing video-only
rows remain valid.

Companies can set up to 20 explicit `{ id, description }` review criteria through
deliverable create/update. AI-enabled opportunities require criteria on every
deliverable when created, enabled, published, resumed, or edited; manual-review
opportunities may clear them with `[]`. Existing assignment locking applies.
Creators receive normalized criteria alongside the deliverable text, with `[]`
when none are stored.

## Shared transcripts

A video is transcribed once, by whichever consumer asks first, and the result is
stored in `mediaTranscripts` keyed by `mediaId`. Review no longer transcribes its
own copy: it calls `ensureTranscript`, waits for that row, and adopts the result.
When `VIDEO_FINGERPRINT_ENABLED=true`, `submissions.create` also starts one for
every submitted video, including briefs that never reach AI review, so a published
post can later be matched against the file that was approved.

The row records only what the provider observed — transcript text, word timings,
and duration. Review limits are applied by each consumer when it reads the row, so
a video too long for automatic review is still transcribed and still usable as a
fingerprint. Either consumer alone is enough to make a video eligible: transcription
runs when `AI_REVIEW_ENABLED` or `VIDEO_FINGERPRINT_ENABLED` is `true`.

The row carries its own dispatch reservation, provider job ID, ten-minute deadline,
and scheduled release, so one transcription is billed per video no matter how many
submissions or review attempts reference it.

## Inputs and decisions

The attempt snapshots the confirmed criteria, opportunity brief, and submitted
caption. Jev evaluates the caption and the video transcript when available. It
honors the source specified by each criterion and treats source text as evidence.
A caption-only draft skips transcription.

After publication, an operator can run `posts.checkCaption({ postId })` to compare
the approved caption with the linked X post. The comparison uses Unicode NFC,
consistent line endings, and trimmed outer whitespace. When X identifies an
appended media link in its URL metadata, the check omits that link. For
creator-authored links, it uses X’s expanded destinations when available.
Case, punctuation, and internal spacing remain significant. The check returns
`match`, `mismatch`, or `no_caption` and leaves verification with a reviewer.
It uses the existing app-only `X_BEARER_TOKEN`. The authenticated lookup still
needs a live test.

Convex applies the policy in `convex/lib/ai/reviewPolicy.ts`:

| Evidence                                                                 | Outcome                                     |
| ------------------------------------------------------------------------ | ------------------------------------------- |
| Every criterion is `met` with selected probability >= 0.80               | Approve                                     |
| At least one `not_met` >= 0.80                                           | Request changes, naming only those failures |
| Other results, no usable evidence, invalid response, or provider failure | Leave pending for company review            |

A selected `met` or `not_met` below the cutoff is recorded as `low_probability`;
`uncertain` means the classifier actually selected that option. Neither fallback
changes the submission out of pending. The cutoff uses the selected option's
probability, not Jev's separate `confidence` statistic.

The selected-probability cutoff is 0.80. A confident failure is sufficient to
request changes even when another criterion is uncertain. This is an operating
policy, not measured accuracy. Company and AI
reviews share the decision/notification operation. Evidence, decision, and creator
notification commit together. Duplicate or stale completion cannot notify twice.
Company review is blocked while an enabled workflow is processing; fallback and
disabled automation permit company review. Existing operator override
behavior is unchanged.

## Published X post check

After approval, creators can save the published link. Tomoji compares the linked
account and normalized caption through the X API. A matching caption-only post
with no attached or referenced content verifies automatically. A lookup failure
leaves the link saved and can be retried. Set `X_BEARER_TOKEN` on Convex to enable
the lookup for connected accounts.

The single-post lookup also asks for `edit_history_post_ids` and expands
`attachments.media_keys`. An edited post is read a second time at the chain's last
id, so a creator who pasted a pre-edit link is still checked against what is live.
An unreadable chain never redirects the check.

### Video drafts

When the draft has a video and `VIDEO_FINGERPRINT_ENABLED=true`, a caption match
starts a `postVerifications` attempt instead of verifying. The attempt waits for
the approved file's transcript, then:

| Evidence                                                  | Outcome                                     |
| --------------------------------------------------------- | ------------------------------------------- |
| Published duration more than 2s from the approved file    | `durationMismatch`, no transcription bought |
| Word overlap >= 0.85                                      | `match` — the post verifies                 |
| Word overlap <= 0.60                                      | `transcriptMismatch`                        |
| Between those                                             | `uncertain` — a person decides              |
| Transcription failure, timeout, or no approved transcript | the post waits for a person                 |

Overlap is `2 x LCS / (words(a) + words(b))` over lowercased, punctuation-stripped
words, so order matters and a reshuffled script does not pass. X re-encodes every
upload, so the two transcripts never match exactly; the bands absorb that. They are
operating policy in `convex/lib/ai/transcriptMatch.ts`, not measured accuracy —
**calibrate them on real posts before relying on the mismatch band**, since a wrong
mismatch tells a creator their genuine post is not theirs.

Verification costs one extra AssemblyAI transcription per checked post: the
published video is read from the cheapest MP4 rendition X lists, and only from
X's own media host. The duration check runs first so an obviously different video
is rejected without buying it. A published video is transcribed once, in the same
`mediaTranscripts` table and through the same billing reservation as uploads.

The post carries `videoCheck` (`checking`, `match`, `mismatch`, `manualReview`)
alongside `captionCheck`, so the creator's dialog can tell "the caption matched,
we are comparing the video" apart from "a reviewer will finish this". With the flag
off, a video draft behaves exactly as before: the caption match is recorded and the
post waits for a person.

`posts.verify` is that fallback queue's action. Operators and the owning
company's users may both call it; a creator is refused, since confirming their
own post would be confirming their own payout. The action reads the live post
to take `postedAt` and the day-zero counts from X, so nobody types a publish
time. It needs `X_BEARER_TOKEN` and fails with `misconfigured` without it.
`posts.unverify` is the undo and is open to the same callers.

## Recovery and limits

The workflow component permits five concurrent steps, not five concurrent provider
jobs. It retains completed steps across interruptions. Transcription POSTs are not
automatically retried: a dispatch reservation prevents another billed submission if
a response or database acknowledgement is lost. Ambiguous outcomes go to a person.

Polling runs at ten-second intervals, with at most 60 polls and three transient
poll failures. Review polls the shared transcript row on the same interval, so it
can notice a finished transcript up to ten seconds late. Jev gets at most three
calls and reuses the stored transcript. Retries
honor provider backoff. Each HTTP request has a 15-second timeout; the attempt has a
ten-minute deadline. A separate scheduled deadline and workflow completion callback
release stopped workers to manual review. Disabling automation also stops further
provider calls and automatic decisions. Already submitted provider jobs are not canceled.

Videos over five minutes fall back based on AssemblyAI's returned duration, applied
by review when it reads the shared row rather than by transcription. This
check happens **after transcription**: it does not cap the initial transcription bill
or replace the existing 250 MiB upload limit. No truncated transcript is approved as
a complete video review. A strict duration check before transcription requires trusted
media inspection and is not implemented here.

If `requestMayHaveSucceeded` is true, the attempt goes to manual review: both
AssemblyAI and Jev POSTs may already have incurred a charge. Timeouts use
`request_timeout`; GET timeouts and explicit 429 rejections can retry, while
ambiguous POSTs cannot. Malformed JSON remains non-retryable. Transcripts exceeding
8192 words fail with `review_input_too_large` rather than a malformed-response error.

## Setup and rollout

See [client setup](CLIENT_SETUP.md#optional-google-sign-in-and-ai-review) for
provider accounts. For development, set server-only `ASSEMBLYAI_API_KEY` and
`TYPESAFE_API_KEY` together in `.env.local`. Run `just convex-env` to copy
both keys and `AI_REVIEW_ENABLED` to the selected development deployment.
For production, set the values directly on Convex. Keep both features off
until you have confirmed the costs and handling of submitted media.

- `AI_REVIEW_ENABLED` defaults to `false`. Automated review uses both providers.
- `VIDEO_FINGERPRINT_ENABLED` also defaults to `false`. Enabling it transcribes
  every submitted video, including on manual-review briefs. For fingerprinting
  alone, set this flag and `ASSEMBLYAI_API_KEY` directly on Convex. The local
  helper requires both provider keys together and does not copy this flag.

Before enabling automated review, confirm the following with the release owner.

- Check that the [stored criteria](../convex/schemas/deliverables.schema.ts)
  match the current brief format. Resolve the outstanding schema alignment
  note for #177/#178.
- Approve the decision threshold and the duration and cost limits above.
- Agree on transcript retention, including provider and workflow journals.
  There is no automatic deletion. Keep raw evidence internal and out of logs.
- Verify S3 access and both provider keys on the intended deployment.

There is no automatic historical backfill or replay of existing attempts. Existing
drafts containing removed fields from before #192 still follow that change’s
development reseed guidance.

## Verification

`bun run ci` checks types, lint, formatting, and tests. Provider contract tests mock
`fetch`; model tests exercise decisions, lifecycle guards, and notifications directly.
`convex/tests/aiReview.test.ts` drives the real workflow component with mocked S3
signing and provider responses under the existing Node action test project. It runs
without credentials, network calls, uploads, or provider charges.

A local provider check used a 17-second sponsored demo with product-name and
sponsorship criteria. The original prompt selected `met` for both, but the
sponsorship probability was 0.87, below the original 0.90 cutoff. Clarifying
whole-transcript evidence and spoken spelling variants made the sample pass on
three checks, including one with brief context. Missing/different sponsors,
negation, quoted disclosures, prompt injection, and a count requirement were
rejected; a visual-only requirement stayed manual. These are small diagnostic
controls, not a calibrated accuracy benchmark. No Convex deployment or live S3
workflow was exercised by this check.

API contracts: [AssemblyAI](https://www.assemblyai.com/docs/pre-recorded-audio/api-reference/transcripts/submit),
[Jev](https://docs.typesafe.ai/primitives/choice),
[Convex workflows](https://docs.convex.dev/agents/workflows).
