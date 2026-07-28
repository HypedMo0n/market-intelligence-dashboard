# Trace architecture

## The one structural decision

Everything else follows from this: **the domain layer is pure TypeScript with no
React Native or Expo imports.**

`src/core/` contains parsing, redaction planning, confidence scoring, duplicate
detection, session matching, the state machine, the offline queue, and the review
logic. It imports nothing from the platform. A lint rule enforces the boundary
and fails the build if someone reaches for `react-native` inside it.

Three things this buys:

1. **The security-critical logic is testable without a bundler.** The rules that
   decide what leaves the device run under plain Node in ~1 second. There is no
   scenario where "the tests pass but Metro is broken" hides a redaction bug.
2. **The same code can run server-side.** A Supabase Edge Function can import the
   parsers and reach identical conclusions, so cloud processing cannot disagree
   with on-device processing.
3. **It is reviewable.** Someone auditing the privacy claims reads
   `src/core/redaction/` and `src/services/capture/pipeline.ts`, not a UI tree.

## Layers

```text
┌──────────────────────────────────────────────────────────┐
│ app/                    Expo Router screens              │
│                         Rendering and navigation only.   │
├──────────────────────────────────────────────────────────┤
│ src/ui/                 Design tokens and primitives     │
│                         Accessibility baked in.          │
├──────────────────────────────────────────────────────────┤
│ src/data/               Supabase client, repositories,   │
│                         TanStack Query definitions       │
├──────────────────────────────────────────────────────────┤
│ src/services/           Platform code: OCR, image        │
│                         manipulation, capture pipeline,  │
│                         analytics, crash scrubbing       │
├──────────────────────────────────────────────────────────┤
│ src/core/               PURE domain logic                │
│                         No RN. No Expo. No I/O.          │
└──────────────────────────────────────────────────────────┘
```

Dependencies point downward only. `src/core` depends on nothing in the app.

## Capture pipeline

The order is the security model. It lives in one function,
`src/services/capture/pipeline.ts#processLocally`, which is the only way into
processing.

```text
 1. hash the original bytes          → sha256, for exact-duplicate detection
                                       and as the database uniqueness key
 2. on-device OCR                    → Apple Vision / ML Kit
 3. plan redactions from the OCR     → src/core/redaction/planRedactions
 4. scrub the OCR TEXT               → src/core/redaction/redactOcrResult
 5. parse the SCRUBBED text          → src/core/adapters/registry
 6. apply learned corrections        → src/core/focus/rules
 7. build the redacted IMAGE         → src/services/redaction/apply
 8. guard the upload boundary        → assertSafeForUpload
```

Step 4 is the one that is easy to omit and expensive to miss. Without it, the
account number is blacked out in the image but still travels as *text* in the
extraction payload, the analytics event, and the crash breadcrumb. The
integration test `never lets redacted text reach the parser` exists specifically
to keep step 4 in place.

Step 8 runs regardless of which UI path led there, so a bug in the review screen
cannot leak an unredacted image.

## Verification states

Every extracted field carries one of five states, and the distinction between
them is the product:

| State | Meaning |
| --- | --- |
| `verified_visible` | read from the screen with high confidence |
| `user_confirmed` | the user stated this value |
| `inferred` | derived, or read weakly — always confirmed before use |
| `missing` | genuinely not on screen. **Never zero, never a placeholder.** |
| `conflicting` | two sources disagreed; both candidates are retained |

A field with no value has `normalizedValue: null` and `confidence: 0`. The
database enforces this with a check constraint, so an application bug cannot
write a "missing" field that carries a value.

## Immutability

Two things are append-only, at the database level, with triggers backing up the
grants:

- **`extracted_fields`** — what the parser read, preserved exactly.
- **`user_corrections`** — what the user said instead, as separate rows.

The timeline renders both, in order. A correction never overwrites the original
reading, because the difference between "what Trace read" and "what I meant" is
the most valuable thing in the journal.

`session_events`, `consent_records` and `audit_events` are append-only for the
same reason.

The single exception is account deletion, which must be able to remove these
rows. That path is recognised by two conditions a client cannot both satisfy: a
transaction-local flag *and* running as the table owner. `delete_my_account()` is
`SECURITY DEFINER` so it runs as the owner; an `authenticated` client can set the
flag but never satisfies the second condition.

## Conservative matching

Session matching is asymmetric on purpose. Evidence *for* a match accumulates
slowly; evidence *against* can veto outright.

- A different instrument, an incompatible platform, a previously rejected pairing
  or a capture more than three days away are hard vetoes — confidence 0.
- Any objection weighing ≥ 0.3 blocks auto-grouping regardless of accumulated
  score.
- Auto-grouping requires 0.85 confidence. Below that, the match becomes a
  question in the Inbox.
- When two sessions score within 0.15 of each other, neither is chosen.

The governing rule: **a false merge is worse than leaving two screenshots
unmatched.** An unmatched screenshot costs one tap. A false merge silently
rewrites what the user believed they did.

Every assessment returns `reasonsFor` and `reasonsAgainst`, both of which are
rendered. The user sees the reasoning, not just a verdict.

## Designed for ADHD

Trace's intended users have attention that is expensive and unreliable. That is
not a styling note; it drove concrete architecture.

**Bounded review bursts** (`src/core/focus/queue.ts`). Work is served in bursts
capped at 120 seconds and 7 items, ordered cheapest-first so momentum builds
before anything hard appears. The user is never shown a backlog of 40.

**Learned rules** (`src/core/focus/rules.ts`). When a user corrects a field,
Trace records the *pattern* — field + platform + parser family + exact raw text.
The next identical reading is corrected silently. The cost of using Trace falls
each time it is used, instead of staying constant. Rules match exactly, never
fuzzily, and retire after three contradictions.

**Skip is free.** Skipping carries no penalty, no badge, no red. Skipped items
sort last but are never dropped.

**Undo instead of confirm.** Every answer can be undone with one tap and no
dialog. The single exception is account deletion, which requires typing `DELETE`
— the one action that genuinely cannot be undone is the one an impulsive tap must
not complete.

**No badge counts on the tab bar.** A red "12" on the Inbox is a permanent
accusation. The Inbox shows its count in context, where it can be explained and
paired with an honest time estimate.

**"Nothing needs you right now."** The Inbox can reach zero and say so. A list
that never empties trains people to stop looking at it.

**No streaks, no leaderboards, no re-engagement notifications.** A missed week
must not become evidence of failure. `completionMessage` is unit-tested to
contain none of "streak", "score", "behind", "missed", "overdue" or "keep going".

## State management

| Kind | Where | Why |
| --- | --- | --- |
| Server state | TanStack Query | caching, retries, invalidation |
| Ephemeral UI state | Zustand | in-progress capture, review burst, connectivity |
| Form state | React Hook Form + Zod | validation at the edge |
| Durable state | Supabase | the only source of truth |

Zustand holds three things and nothing else. Duplicating server state there is
how two sources of truth start disagreeing.

## Offline behaviour

Selection, OCR, redaction and draft creation all work with no connection. Only
upload and cloud extraction are deferred, through `src/core/queue`.

Queue items carry an idempotency key derived from their content, ordered by
operation dependency (a correction cannot precede the screenshot it references),
with exponential backoff and a six-attempt budget. The database enforces the same
uniqueness on `(user_id, idempotency_key)`, so synchronising twice cannot create
two of anything.

## AI boundary

The multimodal model is a fallback, used only after deterministic parsing has
been tried, and it is constrained at four levels:

1. **Schema** — Zod, validated strictly. Malformed output is rejected, never
   repaired.
2. **Language** — a response containing recommendation, prediction, causation or
   psychological language is discarded wholesale. A model that produced advice
   once cannot be trusted for the rest of that response.
3. **Merge rules** — AI values enter as `inferred`, capped below the auto-accept
   threshold, and can never overwrite a user-confirmed or high-confidence
   deterministic value. Disagreement produces a `conflicting` field that retains
   both candidates.
4. **Structural** — the model may not "find" a field its platform cannot display.
   TradingView charts carry no broker size, so a size candidate from a TradingView
   screenshot means the model hallucinated and is rejected.

## Adding a platform

Implement `PlatformAdapter` and register it in
`src/core/adapters/registry.ts`. The pipeline does not change. See
[parser-adapters.md](parser-adapters.md).
